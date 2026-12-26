//! Window layout seam. One main window with two webviews:
//!   - `ui`:   local Svelte app (sidebar, usage bar, chrome) filling the window
//!   - `chat`: https://grok.com as a top-level page, positioned over the UI's chat slot
//!
//! Decision (F-001): keep the same-window child webview. On gpu1 (niri, fractional
//! scale) the sidebar and the grok.com pane sit side by side, so a separate Chat
//! `WebviewWindow` is not required. This module is still the only Rust place that
//! would change if that fallback becomes necessary.
//!
//! WebKitGTK drops a size request made during its own allocation, and it keeps a
//! stale size request while a child is hidden. Bounds are therefore applied as one
//! rectangle, ignored while the chat pane is hidden, and applied once more after
//! the geometry has been stable for a short beat.

use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, LogicalPosition, LogicalSize, Manager, Position, Rect, Size, Url, WebviewUrl,
    WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

use crate::chat_layout;
use crate::chat_load;
use crate::chat_theme;
use crate::nav::{self, Decision};
use crate::org;

pub const WINDOW: &str = "main";
pub const UI: &str = "ui";
pub const CHAT: &str = "chat";
pub const CHAT_URL: &str = "https://grok.com/";
const DEFAULT_SIDEBAR: f64 = 260.0;
/// Height of the optional title-bar usage pill, a strip above the chat slot.
const TITLE_STRIP: f64 = 36.0;
/// Long enough to outlast the sidebar width transition (120ms) once updates stop.
const SETTLE: Duration = Duration::from_millis(160);

#[derive(Clone, Copy, Debug, PartialEq)]
struct Bounds {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

struct Slot {
    bounds: Option<Bounds>,
    visible: bool,
    generation: u64,
    follow_up_armed: bool,
}

static SLOT: Mutex<Slot> = Mutex::new(Slot {
    bounds: None,
    visible: true,
    generation: 0,
    follow_up_armed: false,
});

fn lock() -> std::sync::MutexGuard<'static, Slot> {
    SLOT.lock().unwrap_or_else(|p| p.into_inner())
}

fn data_dir(app: &AppHandle) -> tauri::Result<std::path::PathBuf> {
    // Dedicated store: isolated from the system browser. Linux shares one store
    // across our webviews; Windows requires the same dir for webviews in one window.
    // One directory is what makes a grok.com sign-in survive an app restart.
    let dir = app.path().app_local_data_dir()?.join("webview");
    Ok(ensure_webview_dir(dir))
}

/// Create the dedicated webview store. A read-only profile directory that has no
/// webview/ yet must not abort startup (#190): fall back to a writable
/// temporary store and log a warning. Existing profile files are left untouched.
fn ensure_webview_dir(dir: std::path::PathBuf) -> std::path::PathBuf {
    match std::fs::create_dir_all(&dir) {
        Ok(()) => dir,
        Err(err) => {
            let fallback = std::env::temp_dir()
                .join(format!("grok-desktop-webview-{}", std::process::id()));
            eprintln!(
                "[webview] cannot create {} ({err}); using temporary store {}",
                dir.display(),
                fallback.display()
            );
            if let Err(e) = std::fs::create_dir_all(&fallback) {
                eprintln!("[webview] cannot create temporary store {} ({e})", fallback.display());
            }
            fallback
        }
    }
}

fn open_external(app: &AppHandle, url: &Url) {
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
}

/// Clamp a slot rectangle to the window so the chat pane cannot cover the sidebar
/// or extend outside the client area. Pure so it can be tested without a window.
fn clamp_slot(b: Bounds, window_w: f64, window_h: f64) -> Bounds {
    if !b.x.is_finite() || !b.y.is_finite() || !b.w.is_finite() || !b.h.is_finite() {
        return Bounds { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
    }
    let ww = window_w.max(1.0);
    let wh = window_h.max(1.0);
    let x = b.x.clamp(0.0, ww - 1.0);
    let y = b.y.clamp(0.0, wh - 1.0);
    Bounds {
        x,
        y,
        w: b.w.max(1.0).min(ww - x),
        h: b.h.max(1.0).min(wh - y),
    }
}

fn window_logical_size(app: &AppHandle) -> Option<(f64, f64)> {
    let window = app.get_window(WINDOW)?;
    let sf = window.scale_factor().ok()?;
    let px = window.inner_size().ok()?;
    let size = px.to_logical::<f64>(sf);
    Some((size.width, size.height))
}

fn apply_chat(app: &AppHandle, b: Bounds) -> tauri::Result<()> {
    let b = match window_logical_size(app) {
        Some((w, h)) => clamp_slot(b, w, h),
        None => Bounds { w: b.w.max(1.0), h: b.h.max(1.0), ..b },
    };
    if let Some(chat) = app.get_webview(CHAT) {
        // One rectangle: a separate position-then-size pair lets the old width
        // sit at the new x and cover the sidebar for a frame.
        chat.set_bounds(Rect {
            position: Position::Logical(LogicalPosition::new(b.x, b.y)),
            size: Size::Logical(LogicalSize::new(b.w, b.h)),
        })?;
    }
    Ok(())
}

fn refit_ui(app: &AppHandle) {
    let Some(window) = app.get_window(WINDOW) else { return };
    let Some(ui) = app.get_webview(UI) else { return };
    let Ok(sf) = window.scale_factor() else { return };
    let Ok(px) = window.inner_size() else { return };
    let _ = ui.set_size(px.to_logical::<f64>(sf));
}

/// Re-apply after GTK has finished the allocation that would drop a size request.
fn schedule_follow_up(app: &AppHandle) {
    {
        let mut slot = lock();
        slot.generation = slot.generation.wrapping_add(1);
        if slot.follow_up_armed {
            return;
        }
        slot.follow_up_armed = true;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        let gen = lock().generation;
        std::thread::sleep(SETTLE);
        let (visible, bounds, gen_now) = {
            let slot = lock();
            (slot.visible, slot.bounds, slot.generation)
        };
        if gen_now != gen {
            continue;
        }
        refit_ui(&app);
        if visible {
            if let Some(b) = bounds {
                let _ = apply_chat(&app, b);
            }
        }
        let mut slot = lock();
        if slot.generation != gen {
            continue;
        }
        slot.follow_up_armed = false;
        break;
    });
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let dir = data_dir(app)?;
    let window = WindowBuilder::new(app, WINDOW)
        .title("Grok Desktop")
        .inner_size(1200.0, 800.0)
        .min_inner_size(640.0, 420.0)
        .build()?;
    let size = window.inner_size()?.to_logical::<f64>(window.scale_factor()?);

    let ui_url = WebviewUrl::App("index.html".into());
    window.add_child(
        WebviewBuilder::new(UI, ui_url).data_directory(dir.clone()),
        LogicalPosition::new(0.0, 0.0),
        size,
    )?;

    let win_app = app.clone();
    let page_app = app.clone();
    let title_app = app.clone();
    let nav_app = app.clone();
    let load_app = app.clone();
    // Snapshot the last saved flags so the first paint matches Settings. The UI
    // webview pushes localStorage (the store of record) once it has loaded.
    chat_layout::load_persisted(app);
    chat_theme::load_persisted(app);
    let mut chat = WebviewBuilder::new(CHAT, WebviewUrl::External(CHAT_URL.parse().unwrap()))
        .data_directory(dir);
    // F-021: paint the theme canvas until grok.com does, so a slow network is not white.
    if let Some(color) = chat_load::initial_background() {
        chat = chat.background_color(color);
    }
    let chat = chat
        .initialization_script(chat_layout::init_script())
        .initialization_script(chat_theme::init_script())
        .on_page_load(move |webview, payload| {
            // Re-apply after a full navigation (sign-in hops replace the document).
            // The init script already ran; this covers a toggle made since launch.
            if payload.event() == PageLoadEvent::Finished {
                chat_load::finished(&load_app);
                chat_layout::apply_current(&webview);
                chat_theme::apply_current(&webview);
                org::on_chat_url(&page_app, payload.url());
            }
        })
        .on_document_title_changed(move |webview, title| {
            if let Ok(url) = webview.url() {
                org::on_chat_title(&title_app, &url, &title);
            }
        })
        // WebKitGTK also reports sub-frame loads (Stripe, captcha, ...) here with no frame
        // info, so we must NOT auto-open the browser from this hook (it spawned a browser
        // per iframe). Off-list navigations are simply blocked; user-initiated external
        // links (target=_blank / window.open) go through on_new_window below.
        .on_navigation(move |url| {
            let d = nav::decide(url);
            // Set GD_DEBUG_NAV=1 to see why a login hop never completes. Logs the
            // host only: login redirect URLs carry tokens in the query string.
            if d != Decision::Allow && std::env::var_os("GD_DEBUG_NAV").is_some() {
                eprintln!("[nav] denied ({d:?}) scheme={} host={:?}", url.scheme(), url.host_str());
            }
            if d == Decision::Allow {
                org::on_chat_url(&nav_app, url);
            }
            d == Decision::Allow
        })
        .on_new_window(move |url, _features| {
            // about:blank is the first event for many popups. Navigating the chat
            // pane there would wipe grok.com before the real URL arrives.
            if url.scheme() == "about" {
                return NewWindowResponse::Deny;
            }
            match nav::decide_popup(&url) {
                // Sign-in popups share the chat pane's store. Load them in that pane
                // rather than a second window (no IPC; same allowlist as decide_popup).
                Decision::Allow => {
                    if let Some(wv) = win_app.get_webview(CHAT) {
                        let _ = wv.navigate(url);
                    }
                }
                Decision::External => open_external(&win_app, &url),
                Decision::Block => {}
            }
            NewWindowResponse::Deny
        });

    let initial = Bounds {
        x: DEFAULT_SIDEBAR,
        y: TITLE_STRIP,
        w: (size.width - DEFAULT_SIDEBAR).max(1.0),
        h: (size.height - TITLE_STRIP).max(1.0),
    };
    {
        let mut slot = lock();
        slot.visible = true;
        slot.bounds = Some(initial);
    }
    window.add_child(
        chat,
        LogicalPosition::new(initial.x, initial.y),
        LogicalSize::new(initial.w, initial.h),
    )?;

    // Keep the UI webview filling the window. Chat bounds come from the UI.
    // The follow-up covers the case where GTK drops this size request because
    // it arrived during the configure allocation. Fractional scale (gpu1 is 1.5)
    // takes the ScaleFactorChanged path.
    let ui_app = app.clone();
    window.on_window_event(move |ev| {
        let resize = matches!(
            ev,
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        );
        if resize {
            refit_ui(&ui_app);
            schedule_follow_up(&ui_app);
        }
    });
    crate::keyhook::attach(app);
    chat_load::begin(app);
    chat_load::attach(app);
    org::start_watcher(app.clone());
    Ok(())
}

const FOCUS_COMPOSER: &str = include_str!("focus_composer.js");

fn focus_script(keep: bool) -> String {
    format!("{}({keep});", FOCUS_COMPOSER.trim_end())
}

/// Focus the chat webview, then the lowest visible prompt. No page text comes back.
/// `keep` is a retry: it runs in the page only and never moves focus between webviews.
pub fn focus_chat_composer(app: &AppHandle, keep: bool) -> Result<(), String> {
    let Some(chat) = app.get_webview(CHAT) else {
        return Ok(());
    };
    if !keep {
        let _ = chat.set_focus();
    }
    let _ = chat.eval(&focus_script(keep));
    Ok(())
}

pub fn set_chat_bounds(app: &AppHandle, x: f64, y: f64, w: f64, h: f64) -> tauri::Result<()> {
    let next = Bounds { x, y, w, h };
    if !next.x.is_finite() || !next.y.is_finite() || !next.w.is_finite() || !next.h.is_finite() {
        return Ok(());
    }
    {
        let mut slot = lock();
        // Settings (and the slot disposer) hide the pane. A late bounds push from
        // the unmounting slot must not replace the last good rectangle, and must
        // not size a hidden WebKit child (it would keep that size when shown).
        if !slot.visible {
            return Ok(());
        }
        slot.bounds = Some(next);
    }
    apply_chat(app, next)?;
    schedule_follow_up(app);
    Ok(())
}

pub fn eval_chat_layout(app: &AppHandle) {
    if let Some(chat) = app.get_webview(CHAT) {
        chat_layout::apply_current(&chat);
    }
}

pub fn eval_chat_theme(app: &AppHandle) {
    if let Some(chat) = app.get_webview(CHAT) {
        chat_theme::apply_current(&chat);
    }
}

pub fn set_chat_visible(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    let bounds = {
        let mut slot = lock();
        slot.visible = visible;
        slot.bounds
    };
    crate::pace::note_chat_visible(visible);
    if let Some(chat) = app.get_webview(CHAT) {
        if visible {
            chat.show()?;
            if let Some(b) = bounds {
                apply_chat(app, b)?;
            }
            // Settings changes the theme while this webview is hidden, where the
            // eval can be lost. Replay the latest one now that it is shown.
            chat_theme::apply_current(&chat);
            // The composer lives in the child webview. Focus it when the slot is shown
            // so keystrokes are not stuck on the chrome webview.
            let _ = chat.set_focus();
        } else {
            chat.hide()?;
            if let Some(ui) = app.get_webview(UI) {
                let _ = ui.set_focus();
            }
        }
    }
    if visible {
        schedule_follow_up(app);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn focus_script_calls_the_function_with_the_retry_flag() {
        assert!(focus_script(false).ends_with("})(false);"));
        assert!(focus_script(true).ends_with("})(true);"));
    }

    #[test]
    fn clamp_keeps_chat_inside_the_window() {
        let b = clamp_slot(Bounds { x: 260.0, y: 0.0, w: 2000.0, h: 900.0 }, 1200.0, 800.0);
        assert_eq!(b, Bounds { x: 260.0, y: 0.0, w: 940.0, h: 800.0 });
    }

    #[test]
    fn clamp_rejects_a_negative_origin_that_would_cover_the_sidebar() {
        let b = clamp_slot(Bounds { x: -40.0, y: -10.0, w: 500.0, h: 400.0 }, 1200.0, 800.0);
        assert_eq!(b.x, 0.0);
        assert_eq!(b.y, 0.0);
        assert!(b.w <= 1200.0 && b.h <= 800.0);
    }

    #[test]
    fn clamp_non_finite_is_a_one_pixel_slot() {
        let b = clamp_slot(
            Bounds { x: f64::NAN, y: 0.0, w: 10.0, h: 10.0 },
            800.0,
            600.0,
        );
        assert_eq!(b, Bounds { x: 0.0, y: 0.0, w: 1.0, h: 1.0 });
    }

    #[cfg(unix)]
    #[test]
    fn read_only_profile_without_webview_falls_back_to_temp() {
        use std::os::unix::fs::PermissionsExt;
        let base = std::env::temp_dir().join(format!("gd-190-ro-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("organization.json"), "{}").unwrap();
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o555)).unwrap();
        let got = ensure_webview_dir(base.join("webview"));
        std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_ne!(got, base.join("webview"));
        assert!(got.starts_with(std::env::temp_dir()));
        assert!(got.is_dir());
        assert!(!base.join("webview").exists());
        assert_eq!(std::fs::read_to_string(base.join("organization.json")).unwrap(), "{}");
        let _ = std::fs::remove_dir_all(&got);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn writable_profile_uses_its_own_webview_dir() {
        let base = std::env::temp_dir().join(format!("gd-190-rw-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let want = base.join("webview");
        assert_eq!(ensure_webview_dir(want.clone()), want);
        assert!(want.is_dir());
        // Already present: reused as is.
        assert_eq!(ensure_webview_dir(want.clone()), want);
        let _ = std::fs::remove_dir_all(&base);
    }
}
