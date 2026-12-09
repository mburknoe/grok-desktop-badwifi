//! How often the background URL watchers run (F-048). They poll at their normal
//! rate while the chat pane can be seen, and every `IDLE` while it is hidden or
//! the window is minimized. `wake` (focus, show) ends a wait at once.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};

pub const IDLE: Duration = Duration::from_secs(10);

static CHAT_SHOWN: AtomicBool = AtomicBool::new(true);
/// Bumped by `wake`. A waiter ends early when it changes.
static WAKE: Mutex<u64> = Mutex::new(0);
static BELL: Condvar = Condvar::new();

/// The chat slot was shown or hidden (Chat view or not).
pub fn note_chat_visible(visible: bool) {
    CHAT_SHOWN.store(visible, Ordering::Relaxed);
    if visible {
        wake();
    }
}

/// Cut the current wait short. Focus and show call this.
pub fn wake() {
    let mut generation = WAKE.lock().unwrap_or_else(|p| p.into_inner());
    *generation = generation.wrapping_add(1);
    drop(generation);
    BELL.notify_all();
}

/// Whether the chat pane is on screen and the window is not minimized or hidden.
pub fn active(app: &AppHandle) -> bool {
    if !CHAT_SHOWN.load(Ordering::Relaxed) {
        return false;
    }
    match app.get_window(crate::layout::WINDOW) {
        Some(window) => window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false),
        None => true,
    }
}

/// How long to wait before the next check.
pub fn interval(active: bool, base: Duration) -> Duration {
    if active {
        base
    } else {
        IDLE.max(base)
    }
}

/// Sleep for the interval, or until `wake`. Each watcher waits on its own, so one
/// wake ends every wait that is in progress.
pub fn wait(app: &AppHandle, base: Duration) {
    let limit = interval(active(app), base);
    let guard = WAKE.lock().unwrap_or_else(|p| p.into_inner());
    let start = *guard;
    let _ = BELL.wait_timeout_while(guard, limit, |now| *now == start);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_stretches_the_interval_but_never_shortens_it() {
        let base = Duration::from_millis(1500);
        assert_eq!(interval(true, base), base);
        assert_eq!(interval(false, base), IDLE);
        assert_eq!(interval(false, Duration::from_secs(30)), Duration::from_secs(30));
    }
}
