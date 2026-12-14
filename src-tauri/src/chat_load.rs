//! Chat pane load state (F-021). On a bad network the grok.com pane must not be a
//! blank white block. Rust watches the top-level page load of the `chat` webview
//! and tells the `ui` webview one of: loading, ready, slow, failed. The UI hides
//! the pane and shows its own "Can't reach grok.com" state for slow and failed.
//!
//! Only the main frame counts: WebKitGTK `load-failed` and WebView2
//! `NavigationCompleted` are both main-frame signals. A navigation we block
//! ourselves (policy) or cancel is not a failure. Nothing from the page is read.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::layout::{CHAT, UI};

/// A load with no finish after this long is reported as slow. It can still finish.
const STALL: Duration = Duration::from_secs(20);
pub const EVENT: &str = "gd-chat-load";

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Loading,
    Ready,
    Slow,
    Failed,
}

struct Track {
    state: State,
    /// The current load already failed. A later Finished for it must not say ready.
    failed: bool,
    generation: u64,
}

static TRACK: Mutex<Track> = Mutex::new(Track { state: State::Loading, failed: false, generation: 0 });

fn lock() -> std::sync::MutexGuard<'static, Track> {
    TRACK.lock().unwrap_or_else(|p| p.into_inner())
}

fn emit(app: &AppHandle, state: State) {
    if let Some(ui) = app.get_webview(UI) {
        let _ = ui.emit(EVENT, state);
    }
}

/// Apply a transition and return the state to announce, if it changed.
fn step(track: &mut Track, event: Event) -> Option<State> {
    let before = track.state;
    match event {
        Event::Started => {
            track.generation = track.generation.wrapping_add(1);
            track.failed = false;
            // A sign-in hop or reload while the pane is up keeps it up. Only a load
            // that follows a problem goes back to "loading" (the retry spinner).
            if track.state != State::Ready {
                track.state = State::Loading;
            }
        }
        Event::Finished => {
            if !track.failed {
                track.state = State::Ready;
            }
        }
        Event::Failed(gen) => {
            if gen == track.generation {
                track.failed = true;
                track.state = State::Failed;
            }
        }
        Event::Stalled(gen) => {
            if gen == track.generation && track.state == State::Loading && !track.failed {
                track.state = State::Slow;
            }
        }
    }
    (track.state != before).then_some(track.state)
}

#[derive(Clone, Copy, Debug)]
enum Event {
    Started,
    Finished,
    /// A failure for this load generation, confirmed after `CONFIRM`.
    Failed(u64),
    Stalled(u64),
}

/// F-033: a load failure is only shown if no newer load started meanwhile. grok.com
/// often replaces a navigation with another (redirects, sign-in hops), and the
/// first one then reports a failure that the user never sees as one.
const CONFIRM: Duration = Duration::from_millis(2500);

fn handle(app: &AppHandle, event: Event) {
    let (changed, gen) = {
        let mut track = lock();
        let changed = step(&mut track, event);
        (changed, track.generation)
    };
    if std::env::var_os("GD_DEBUG_LOAD").is_some() {
        eprintln!("[load] {event:?} -> {changed:?}");
    }
    if let Some(state) = changed {
        emit(app, state);
    }
    if matches!(event, Event::Started) {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(STALL);
            handle(&app, Event::Stalled(gen));
        });
    }
}

/// The first grok.com load begins when the webview is created, possibly before
/// `attach` runs. Count it from there so the stall timer is armed.
pub fn begin(app: &AppHandle) {
    started(app);
}

pub fn started(app: &AppHandle) {
    handle(app, Event::Started);
}

pub fn finished(app: &AppHandle) {
    FINISHED.fetch_add(1, Ordering::Relaxed);
    handle(app, Event::Finished);
}

pub fn failed(app: &AppHandle) {
    let gen = lock().generation;
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(CONFIRM);
        handle(&app, Event::Failed(gen));
    });
}

pub fn current() -> State {
    lock().state
}

/// Parse a token color into RGBA for the webview background. Accepts `#rgb`,
/// `#rrggbb`, `#rrggbbaa`, `rgb(r, g, b)` and `rgba(r, g, b, a)`. Anything else is
/// `None` and the webview keeps its default.
pub fn parse_color(value: &str) -> Option<(u8, u8, u8, u8)> {
    let v = value.trim();
    if let Some(hex) = v.strip_prefix('#') {
        let byte = |s: &str| u8::from_str_radix(s, 16).ok();
        let nib = |c: char| c.to_digit(16).map(|d| (d * 17) as u8);
        let chars: Vec<char> = hex.chars().collect();
        return match chars.len() {
            3 => Some((nib(chars[0])?, nib(chars[1])?, nib(chars[2])?, 255)),
            6 => Some((byte(&hex[0..2])?, byte(&hex[2..4])?, byte(&hex[4..6])?, 255)),
            8 => Some((byte(&hex[0..2])?, byte(&hex[2..4])?, byte(&hex[4..6])?, byte(&hex[6..8])?)),
            _ => None,
        };
    }
    let lower = v.to_ascii_lowercase();
    let inner = lower
        .strip_prefix("rgba(")
        .or_else(|| lower.strip_prefix("rgb("))?
        .strip_suffix(')')?;
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    if parts.len() != 3 && parts.len() != 4 {
        return None;
    }
    let chan = |s: &str| s.parse::<f64>().ok().filter(|n| (0.0..=255.0).contains(n)).map(|n| n.round() as u8);
    let alpha = match parts.get(3) {
        Some(a) => {
            let a = a.parse::<f64>().ok().filter(|n| (0.0..=1.0).contains(n))?;
            (a * 255.0).round() as u8
        }
        None => 255,
    };
    Some((chan(parts[0])?, chan(parts[1])?, chan(parts[2])?, alpha))
}

/// Paint the chat webview with the theme's canvas so loading never flashes white.
pub fn paint_background(app: &AppHandle) {
    let Some(chat) = app.get_webview(CHAT) else { return };
    if let Some((r, g, b, _)) = crate::chat_theme::canvas().as_deref().and_then(parse_color) {
        // Opaque: a translucent webview background shows the window through it.
        let _ = chat.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
    }
}

pub fn initial_background() -> Option<tauri::window::Color> {
    let (r, g, b, _) = crate::chat_theme::canvas().as_deref().and_then(parse_color)?;
    Some(tauri::window::Color(r, g, b, 255))
}

/// Reload grok.com after a failure. The page URL is fixed; nothing comes from the UI.
pub fn reload(app: &AppHandle) -> Result<(), String> {
    let chat = app.get_webview(CHAT).ok_or("chat pane is not open")?;
    let target = match chat.url() {
        Ok(url) if crate::nav::decide(&url) == crate::nav::Decision::Allow && url.scheme() == "https" => url,
        _ => crate::layout::CHAT_URL.parse().map_err(|_| "bad chat url".to_string())?,
    };
    // Show "connecting" right away and arm the stall timer, even if WebKit never
    // reports a start for this navigation.
    handle(app, Event::Started);
    chat.navigate(target).map_err(|e| e.to_string())
}

/// Page loads finished so far. A healthy reload stays "ready" and announces
/// nothing, so this is how to tell that it is over (F-070).
static FINISHED: AtomicU64 = AtomicU64::new(0);

/// `reload`, then block until that load finishes or `limit` passes.
pub fn reload_and_wait(app: &AppHandle, limit: Duration) -> Result<(), String> {
    let before = FINISHED.load(Ordering::Relaxed);
    reload(app)?;
    let start = Instant::now();
    while FINISHED.load(Ordering::Relaxed) == before && start.elapsed() < limit {
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
pub fn attach(app: &AppHandle) {
    let Some(chat) = app.get_webview(CHAT) else { return };
    let app = app.clone();
    let _ = chat.with_webview(move |platform| {
        use webkit2gtk::WebViewExt;
        let view = platform.inner();
        // Tauri's page-load "started" is WebKit's "committed": it never comes for a
        // load that cannot connect. Count the real start here.
        let start_app = app.clone();
        view.connect_load_changed(move |_, event| {
            if event == webkit2gtk::LoadEvent::Started {
                started(&start_app);
            }
        });
        let failed_app = app.clone();
        view.connect_load_failed(move |_, _event, _uri, error| {
            if is_real_failure(error) {
                failed(&failed_app);
                // Handled: skip WebKit's own error page (it would start another load).
                return true;
            }
            false
        });
        let tls_app = app.clone();
        view.connect_load_failed_with_tls_errors(move |_, _uri, _cert, _errors| {
            failed(&tls_app);
            true
        });
    });
}

#[cfg(target_os = "linux")]
fn is_real_failure(error: &gtk::glib::Error) -> bool {
    use webkit2gtk::{NetworkError, PolicyError};
    if error.matches(NetworkError::Cancelled) {
        return false;
    }
    // Our own on_navigation deny, a download, or a plugin hand-off.
    if error.kind::<PolicyError>().is_some() {
        return false;
    }
    true
}

#[cfg(windows)]
pub fn attach(app: &AppHandle) {
    let Some(chat) = app.get_webview(CHAT) else { return };
    let app = app.clone();
    let _ = chat.with_webview(move |platform| {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_ERROR_STATUS;
        use webview2_com::{NavigationCompletedEventHandler, NavigationStartingEventHandler};
        let Ok(core) = (unsafe { platform.controller().CoreWebView2() }) else { return };
        let start_app = app.clone();
        let starting = NavigationStartingEventHandler::create(Box::new(move |_sender, _args| {
            started(&start_app);
            Ok(())
        }));
        let mut start_token: i64 = 0;
        unsafe {
            if core.add_NavigationStarting(&starting, &mut start_token).is_ok() {
                std::mem::forget(starting);
            }
        }
        let handler = NavigationCompletedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut ok = windows::core::BOOL(1);
            if unsafe { args.IsSuccess(&mut ok) }.is_err() || ok.as_bool() {
                return Ok(());
            }
            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS(0);
            let _ = unsafe { args.WebErrorStatus(&mut status) };
            // 14 = OPERATION_CANCELED (our own deny or a superseded navigation).
            // 0 = UNKNOWN: WebView2 reports it for aborted or replaced loads and for
            // HTTP error pages, which grok.com shows itself (F-033).
            if status.0 != 14 && status.0 != 0 {
                failed(&app);
            }
            Ok(())
        }));
        let mut token: i64 = 0;
        unsafe {
            if core.add_NavigationCompleted(&handler, &mut token).is_ok() {
                std::mem::forget(handler);
            }
        }
    });
}

#[cfg(not(any(target_os = "linux", windows)))]
pub fn attach(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh() -> Track {
        Track { state: State::Loading, failed: false, generation: 0 }
    }

    #[test]
    fn a_normal_load_goes_ready_once() {
        let mut t = fresh();
        assert_eq!(step(&mut t, Event::Started), None);
        assert_eq!(step(&mut t, Event::Finished), Some(State::Ready));
        // A later sign-in hop keeps the pane up.
        assert_eq!(step(&mut t, Event::Started), None);
        assert_eq!(step(&mut t, Event::Finished), None);
    }

    #[test]
    fn a_failure_beats_the_finish_that_follows_it() {
        let mut t = fresh();
        step(&mut t, Event::Started);
        let gen = t.generation;
        assert_eq!(step(&mut t, Event::Failed(gen)), Some(State::Failed));
        assert_eq!(step(&mut t, Event::Finished), None);
        assert_eq!(t.state, State::Failed);
        // Retry: a new load that finishes clears it.
        assert_eq!(step(&mut t, Event::Started), Some(State::Loading));
        assert_eq!(step(&mut t, Event::Finished), Some(State::Ready));
    }

    #[test]
    fn stall_only_counts_for_the_current_unfinished_load() {
        let mut t = fresh();
        step(&mut t, Event::Started);
        let old = t.generation;
        step(&mut t, Event::Started);
        assert_eq!(step(&mut t, Event::Stalled(old)), None);
        let now = t.generation;
        assert_eq!(step(&mut t, Event::Stalled(now)), Some(State::Slow));
        assert_eq!(step(&mut t, Event::Finished), Some(State::Ready));
        let gen = t.generation;
        assert_eq!(step(&mut t, Event::Stalled(gen)), None);
    }

    #[test]
    fn a_failure_for_a_replaced_load_is_ignored() {
        let mut t = fresh();
        step(&mut t, Event::Started);
        let old = t.generation;
        step(&mut t, Event::Started);
        assert_eq!(step(&mut t, Event::Failed(old)), None);
        assert_eq!(step(&mut t, Event::Finished), Some(State::Ready));
    }

    #[test]
    fn failure_after_ready_is_reported() {
        let mut t = fresh();
        step(&mut t, Event::Started);
        step(&mut t, Event::Finished);
        step(&mut t, Event::Started);
        let gen = t.generation;
        assert_eq!(step(&mut t, Event::Failed(gen)), Some(State::Failed));
    }

    #[test]
    fn parses_token_colors() {
        assert_eq!(parse_color("#1E1D1D"), Some((0x1e, 0x1d, 0x1d, 255)));
        assert_eq!(parse_color("#fff"), Some((255, 255, 255, 255)));
        assert_eq!(parse_color("#11223380"), Some((0x11, 0x22, 0x33, 0x80)));
        assert_eq!(parse_color("rgb(10, 20, 30)"), Some((10, 20, 30, 255)));
        assert_eq!(parse_color("rgba(230,229,227,0.5)"), Some((230, 229, 227, 128)));
        assert_eq!(parse_color("red"), None);
        assert_eq!(parse_color("#12"), None);
        assert_eq!(parse_color("rgb(300, 0, 0)"), None);
        assert_eq!(parse_color("rgb(1,2)"), None);
    }
}
