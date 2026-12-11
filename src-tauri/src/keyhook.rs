//! Key delivery while the grok.com webview is focused.
//!
//! Linux: GTK key-press-event on the chat webview only. The handler runs before
//! WebKit's default handler, so Propagation::Stop keeps the chord in the app.
//! Windows: AcceleratorKeyPressed on the chat controller only. SetHandled stops
//! the page from also seeing the chord.
//!
//! The hook sends the canonical chord and nothing else. The UI webview receives
//! it as the `gd-shortcut` event. The chat webview has no command permissions.
//! Plain typing, Enter, and Ctrl+C/V/X/A/Z are not in the capture set.

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};

use tauri::{AppHandle, Emitter, Manager};

use crate::shortcuts::{accept_capture, canonicalize, chord_from_parts};

static APP: Mutex<Option<AppHandle>> = Mutex::new(None);
static CAPTURE: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));
#[cfg_attr(windows, allow(dead_code))]
static HELD: Mutex<u16> = Mutex::new(0);

fn lock_set() -> std::sync::MutexGuard<'static, HashSet<String>> {
    CAPTURE.lock().unwrap_or_else(|err| err.into_inner())
}

fn native_wants(chord: &str) -> bool {
    let Some(chord) = canonicalize(chord) else {
        return false;
    };
    if !accept_capture(&chord) {
        return false;
    }
    lock_set().contains(&chord)
}

#[cfg_attr(windows, allow(dead_code))]
fn note_press(code: u16) -> bool {
    let mut held = HELD.lock().unwrap_or_else(|err| err.into_inner());
    if *held == code {
        return true;
    }
    *held = code;
    false
}

/// A chord such as Esc moves focus to the UI webview before the key comes up,
/// so the chat webview never sees that release. Without this the next press
/// would count as auto-repeat and be swallowed (F-066).
#[cfg_attr(windows, allow(dead_code))]
fn note_focus_lost() {
    *HELD.lock().unwrap_or_else(|err| err.into_inner()) = 0;
}

#[cfg_attr(windows, allow(dead_code))]
fn note_release(code: u16) {
    let mut held = HELD.lock().unwrap_or_else(|err| err.into_inner());
    if *held == code {
        *held = 0;
    }
}

fn emit_chord(chord: &str) {
    let Some(app) = APP.lock().unwrap_or_else(|err| err.into_inner()).clone() else {
        return;
    };
    if let Some(ui) = app.get_webview("ui") {
        let _ = ui.emit("gd-shortcut", chord.to_string());
    }
}

#[cfg_attr(windows, allow(dead_code))]
pub fn key_from_gdk(keyval: u32) -> Option<String> {
    let named = match keyval {
        0xff1b => "Escape",
        0xff09 | 0xfe20 => "Tab",
        0xff0d | 0xff8d => "Enter",
        0x020 => "Space",
        0xff51 => "ArrowLeft",
        0xff52 => "ArrowUp",
        0xff53 => "ArrowRight",
        0xff54 => "ArrowDown",
        0xff55 => "PageUp",
        0xff56 => "PageDown",
        0xff50 => "Home",
        0xff57 => "End",
        0xff08 => "Backspace",
        0xffff => "Delete",
        0x02c | 0x03c => ",",
        0x02e | 0x03e | 0xffae => ".",
        0x02f | 0x03f | 0xffaf => "/",
        0x03d | 0x02b | 0xffab => "=",
        0x02d | 0x05f | 0xffad => "-",
        0x03b | 0x03a => ";",
        0xffb0 => "0",
        _ => "",
    };
    if !named.is_empty() {
        return Some(named.to_string());
    }
    if (0xffbe..=0xffc9).contains(&keyval) {
        return Some(format!("F{}", keyval - 0xffbe + 1));
    }
    if (0x30..=0x39).contains(&keyval) || (0x41..=0x5a).contains(&keyval) || (0x61..=0x7a).contains(&keyval) {
        return Some(char::from_u32(keyval)?.to_string());
    }
    None
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn key_from_vk(vk: u32) -> Option<String> {
    let named = match vk {
        0x1b => "Escape",
        0x09 => "Tab",
        0x0d => "Enter",
        0x20 => "Space",
        0x25 => "ArrowLeft",
        0x26 => "ArrowUp",
        0x27 => "ArrowRight",
        0x28 => "ArrowDown",
        0x21 => "PageUp",
        0x22 => "PageDown",
        0x24 => "Home",
        0x23 => "End",
        0x08 => "Backspace",
        0x2e => "Delete",
        0xbc => ",",
        0xbe | 0x6e => ".",
        0xbf | 0x6f => "/",
        0xbb | 0x6b => "=",
        0xbd | 0x6d => "-",
        0xba => ";",
        0x60 => "0",
        _ => "",
    };
    if !named.is_empty() {
        return Some(named.to_string());
    }
    if (0x70..=0x7b).contains(&vk) {
        return Some(format!("F{}", vk - 0x70 + 1));
    }
    if (0x30..=0x39).contains(&vk) {
        return Some(char::from_u32(vk)?.to_string());
    }
    if (0x41..=0x5a).contains(&vk) {
        return Some(char::from_u32(vk + 32)?.to_string());
    }
    None
}

fn consider(chord: Option<String>, repeat: bool) -> bool {
    let Some(chord) = chord else {
        return false;
    };
    if !native_wants(&chord) {
        return false;
    }
    if !repeat {
        emit_chord(&chord);
    }
    true
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn attach_platform(webview: &tauri::Webview) {
    let _ = webview.with_webview(|platform| {
        use gtk::prelude::WidgetExt;
        let view = platform.inner();
        view.connect_key_press_event(|_, event| {
            if event.is_modifier() {
                return gtk::glib::Propagation::Proceed;
            }
            let repeat = note_press(event.hardware_keycode());
            let key = key_from_gdk(*event.keyval());
            let chord = key.as_deref().and_then(|name| {
                let state = event.state();
                chord_from_parts(
                    state.contains(gdk::ModifierType::CONTROL_MASK),
                    state.contains(gdk::ModifierType::MOD1_MASK),
                    state.contains(gdk::ModifierType::SHIFT_MASK),
                    state.contains(gdk::ModifierType::META_MASK) || state.contains(gdk::ModifierType::SUPER_MASK),
                    name,
                )
            });
            if consider(chord, repeat) {
                gtk::glib::Propagation::Stop
            } else {
                gtk::glib::Propagation::Proceed
            }
        });
        view.connect_key_release_event(|_, event| {
            note_release(event.hardware_keycode());
            gtk::glib::Propagation::Proceed
        });
        view.connect_focus_out_event(|_, _| {
            note_focus_lost();
            gtk::glib::Propagation::Proceed
        });
    });
}

#[cfg(windows)]
fn attach_platform(webview: &tauri::Webview) {
    let _ = webview.with_webview(|platform| {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_KEY_EVENT_KIND;
        use webview2_com::AcceleratorKeyPressedEventHandler;
        let controller = platform.controller();
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND(0);
            if unsafe { args.KeyEventKind(&mut kind) }.is_err() {
                return Ok(());
            }
            // KEY_DOWN = 0, SYSTEM_KEY_DOWN = 2. Releases are ignored.
            if kind.0 != 0 && kind.0 != 2 {
                return Ok(());
            }
            let mut lparam: i32 = 0;
            let mut vk: u32 = 0;
            if unsafe { args.KeyEventLParam(&mut lparam) }.is_err() || unsafe { args.VirtualKey(&mut vk) }.is_err() {
                return Ok(());
            }
            let repeat = (lparam as u32) & 0x4000_0000 != 0;
            let key = key_from_vk(vk);
            let chord = key.as_deref().and_then(|name| {
                chord_from_parts(vk_down(0x11), vk_down(0x12), vk_down(0x10), vk_down(0x5b) || vk_down(0x5c), name)
            });
            if consider(chord, repeat) {
                let _ = unsafe { args.SetHandled(true) };
            }
            Ok(())
        }));
        let mut token: i64 = 0;
        unsafe {
            if controller.add_AcceleratorKeyPressed(&handler, &mut token).is_ok() {
                // The controller holds its own reference. Forget ours so the handler stays up.
                std::mem::forget(handler);
            }
        }
    });
}

#[cfg(windows)]
fn vk_down(vk: i32) -> bool {
    unsafe { GetKeyState(vk) < 0 }
}

#[cfg(windows)]
#[link(name = "user32")]
extern "system" {
    fn GetKeyState(n_virt_key: i32) -> i16;
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd",
    windows
)))]
fn attach_platform(_webview: &tauri::Webview) {}

pub fn attach(app: &AppHandle) {
    {
        let mut slot = APP.lock().unwrap_or_else(|err| err.into_inner());
        *slot = Some(app.clone());
    }
    let Some(chat) = app.get_webview("chat") else {
        return;
    };
    attach_platform(&chat);
}

#[tauri::command]
pub fn shortcuts_focus_ui(app: AppHandle) -> Result<(), String> {
    if let Some(ui) = app.get_webview("ui") {
        let _ = ui.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn shortcuts_set_capture(chords: Vec<String>) -> Result<(), String> {
    let mut next = HashSet::new();
    for chord in chords.into_iter().take(64) {
        if accept_capture(&chord) {
            if let Some(canonical) = canonicalize(&chord) {
                next.insert(canonical);
            }
        }
    }
    *lock_set() = next;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gdk_and_vk_names_match_the_registry() {
        assert_eq!(key_from_gdk(0xff1b).as_deref(), Some("Escape"));
        assert_eq!(key_from_gdk(0xff56).as_deref(), Some("PageDown"));
        assert_eq!(key_from_gdk(0x02c).as_deref(), Some(","));
        assert_eq!(key_from_gdk(0x62).as_deref(), Some("b"));
        assert_eq!(key_from_vk(0x1b).as_deref(), Some("Escape"));
        assert_eq!(key_from_vk(0x42).as_deref(), Some("b"));
        assert_eq!(key_from_vk(0xbc).as_deref(), Some(","));
        assert_eq!(key_from_gdk(0x03a).as_deref(), Some(";"));
        assert_eq!(key_from_gdk(0x03f).as_deref(), Some("/"));
        // Ctrl+Shift+. arrives as ">".
        assert_eq!(key_from_gdk(0x03e).as_deref(), Some("."));
        assert_eq!(key_from_gdk(0x02b).as_deref(), Some("="));
        assert_eq!(key_from_vk(0xbd).as_deref(), Some("-"));
        assert_eq!(key_from_vk(0xba).as_deref(), Some(";"));
        assert_eq!(chord_from_parts(true, false, true, false, &key_from_gdk(0x03a).unwrap()).as_deref(), Some("Ctrl+Shift+;"));
        assert_eq!(key_from_vk(0x22).as_deref(), Some("PageDown"));
        assert_eq!(
            chord_from_parts(true, false, true, false, &key_from_vk(0x42).unwrap()).as_deref(),
            Some("Ctrl+Shift+B")
        );
    }

    #[test]
    fn a_release_lost_to_a_focus_change_does_not_swallow_the_next_press() {
        assert!(!note_press(9));
        assert!(note_press(9), "held keys auto-repeat");
        note_focus_lost();
        assert!(!note_press(9));
        note_release(9);
    }

    #[test]
    fn capture_drops_enter_and_reserved_chords() {
        shortcuts_set_capture(vec![
            "Escape".into(),
            "Enter".into(),
            "Ctrl+C".into(),
            "Ctrl+B".into(),
            "Ctrl+N".into(),
            "nope".into(),
        ])
        .unwrap();
        assert!(native_wants("Escape"));
        assert!(native_wants("ctrl+n"));
        assert!(native_wants("Ctrl+B"));
        assert!(!native_wants("Enter"));
        assert!(!native_wants("Ctrl+C"));
        assert!(!native_wants("ArrowDown"));
    }
}
