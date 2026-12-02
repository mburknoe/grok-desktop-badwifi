//! Window layout seam. One main window with two webviews:
//!   - `ui`:   local Svelte app (sidebar, usage bar, chrome) filling the window
//!   - `chat`: https://grok.com as a top-level page, positioned over the UI's chat slot
//! Fallback if Linux child webviews prove flaky: a separate `chat` WebviewWindow;
//! only this module and src/lib/layout.ts should need to change.

use std::path::PathBuf;
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

use crate::nav::{self, Decision};

pub const WINDOW: &str = "main";
pub const UI: &str = "ui";
pub const CHAT: &str = "chat";
const CHAT_URL: &str = "https://grok.com/";
const DEFAULT_SIDEBAR: f64 = 260.0;
const USAGE_BAR: f64 = 28.0;

fn data_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    // Dedicated store: isolated from the system browser. Linux shares one store
    // across our webviews; Windows requires the same dir for webviews in one window.
    let dir = app.path().app_local_data_dir()?.join("webview");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn open_external(app: &AppHandle, url: &Url) {
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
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
    let chat = WebviewBuilder::new(CHAT, WebviewUrl::External(CHAT_URL.parse().unwrap()))
        .data_directory(dir)
        // WebKitGTK also reports sub-frame loads (Stripe, captcha, ...) here with no frame
        // info, so we must NOT auto-open the browser from this hook (it spawned a browser
        // per iframe). Off-list navigations are simply blocked; user-initiated external
        // links (target=_blank / window.open) go through on_new_window below.
        .on_navigation(move |url| matches!(nav::decide(url), Decision::Allow))
        .on_new_window(move |url, _features| {
            match nav::decide(&url) {
                // Sign-in popups: load in the chat pane itself rather than a second window.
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
    window.add_child(
        chat,
        LogicalPosition::new(DEFAULT_SIDEBAR, 0.0),
        LogicalSize::new((size.width - DEFAULT_SIDEBAR).max(1.0), (size.height - USAGE_BAR).max(1.0)),
    )?;

    // Keep the UI webview filling the window; the chat webview is placed by the UI via chat_set_bounds.
    let ui_app = app.clone();
    window.on_window_event(move |ev| {
        if let WindowEvent::Resized(px) = ev {
            if let (Some(w), Some(ui)) = (ui_app.get_window(WINDOW), ui_app.get_webview(UI)) {
                if let Ok(sf) = w.scale_factor() {
                    let _ = ui.set_size(px.to_logical::<f64>(sf));
                }
            }
        }
    });
    Ok(())
}

pub fn set_chat_bounds(app: &AppHandle, x: f64, y: f64, w: f64, h: f64) -> tauri::Result<()> {
    if let Some(chat) = app.get_webview(CHAT) {
        chat.set_position(LogicalPosition::new(x, y))?;
        chat.set_size(LogicalSize::new(w, h))?;
    }
    Ok(())
}

pub fn set_chat_visible(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    if let Some(chat) = app.get_webview(CHAT) {
        if visible {
            chat.show()?;
        } else {
            chat.hide()?;
        }
    }
    Ok(())
}
