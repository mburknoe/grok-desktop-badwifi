//! OS notifications for Terminal sessions (F-058). The UI decides when; this
//! shows them and, on a click, raises the window and names the session.

use std::collections::VecDeque;
use std::sync::Mutex;

use tauri::plugin::{Plugin, TauriPlugin};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_notification::NotificationExt;

use crate::layout::{UI, WINDOW};

/// The notification plugin without what it puts into pages. Its init script
/// replaces `window.Notification` in every webview, which would reach into the
/// grok.com pane. Only the Rust side is used, so its JS commands stay out too.
struct Quiet<R: Runtime>(TauriPlugin<R>);

impl<R: Runtime> Plugin<R> for Quiet<R> {
    fn name(&self) -> &'static str {
        self.0.name()
    }

    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }
}

pub fn plugin<R: Runtime>() -> impl Plugin<R> {
    Quiet(tauri_plugin_notification::init())
}

/// Shown notifications that can still be clicked: (notification id, session id).
const KEPT: usize = 64;

#[derive(Default)]
struct Shown {
    next: i32,
    list: VecDeque<(i32, String)>,
}

impl Shown {
    fn add(&mut self, session: String) -> i32 {
        self.next = self.next.wrapping_add(1);
        self.list.push_back((self.next, session));
        if self.list.len() > KEPT {
            self.list.pop_front();
        }
        self.next
    }

    fn session(&self, id: i32) -> Option<String> {
        self.list.iter().find(|(shown, _)| *shown == id).map(|(_, session)| session.clone())
    }
}

static SHOWN: Mutex<Shown> = Mutex::new(Shown { next: 0, list: VecDeque::new() });

fn shown() -> std::sync::MutexGuard<'static, Shown> {
    SHOWN.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Register before the first notification: only then are clicks reported.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.notification().on_action(move |action| {
        if action.action_id() != "tap" {
            return;
        }
        let Some(id) = action.notification().map(|notification| notification.id()) else {
            return;
        };
        let Some(session) = shown().session(id) else {
            return;
        };
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            if let Some(window) = app.get_window(WINDOW) {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit_to(UI, "notify-open", session);
        });
    });
}

/// One line, no control characters, no markup, bounded.
fn clean(text: &str, cap: usize) -> String {
    text.chars()
        .map(|c| match c {
            // Linux notification servers read markup in the body.
            '<' => '‹',
            '>' => '›',
            '&' => '＆',
            c if c.is_control() => ' ',
            c => c,
        })
        .take(cap)
        .collect::<String>()
        .trim()
        .to_string()
}

/// True while the user is on this window. Asked here because the page cannot
/// tell: it has no focus while the grok.com pane does.
#[tauri::command]
pub fn notify_window_active(app: AppHandle) -> bool {
    app.get_window(WINDOW).is_some_and(|window| {
        window.is_focused().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
    })
}

#[tauri::command]
pub fn notify_os(app: AppHandle, session: String, title: String, body: String) -> Result<(), String> {
    let id = shown().add(session);
    app.notification()
        .builder()
        .id(id)
        .title(clean(&title, 80))
        .body(clean(&body, 240))
        .show()
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_is_one_bounded_line_without_markup() {
        assert_eq!(clean("a\nb\t<b>&", 80), "a b ‹b›＆");
        assert_eq!(clean(&"x".repeat(300), 240).chars().count(), 240);
    }

    #[test]
    fn a_click_finds_its_session_and_old_ones_are_forgotten() {
        let mut shown = Shown::default();
        let first = shown.add("one".into());
        assert_eq!(shown.session(first).as_deref(), Some("one"));
        for n in 0..KEPT {
            shown.add(format!("s{n}"));
        }
        assert_eq!(shown.session(first), None);
    }
}
