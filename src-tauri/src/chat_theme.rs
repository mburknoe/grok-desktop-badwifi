//! Chat pane theme (F-017). Same one-way path as `chat_layout`: an init script,
//! then Rust evaluates `__gdSetChatTheme` with JSON we build from validated colors.
//! The UI webview is the only caller, via `chat_apply_theme`.

use std::sync::Mutex;
use tauri::{AppHandle, Manager};

use crate::ext::valid_color;

const STORE: &str = "chat-theme.json";
const INITIAL: &str = "__GD_THEME__";
const INITIAL_OFF: &str = "__GD_THEME_OFF__";
/// Present when the user turned the page theme off (F-022).
const OFF_STORE: &str = "chat-theme-off";

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub struct Colors {
    canvas: String,
    pane: String,
    elevated: String,
    ink: String,
    ink_secondary: String,
    ink_tertiary: String,
    border: String,
    border_strong: String,
    accent: String,
    danger: String,
    success: String,
    warn: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scheme {
    Dark,
    Light,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ChatTheme {
    scheme: Scheme,
    colors: Colors,
}

/// `None` until the UI has sent a theme: grok.com stays stock.
static CURRENT: Mutex<Option<ChatTheme>> = Mutex::new(None);
static ENABLED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

fn enabled() -> bool {
    ENABLED.load(std::sync::atomic::Ordering::Relaxed)
}

fn lock() -> std::sync::MutexGuard<'static, Option<ChatTheme>> {
    CURRENT.lock().unwrap_or_else(|p| p.into_inner())
}

fn checked(theme: ChatTheme) -> Option<ChatTheme> {
    let c = &theme.colors;
    let all = [
        &c.canvas, &c.pane, &c.elevated, &c.ink, &c.ink_secondary, &c.ink_tertiary,
        &c.border, &c.border_strong, &c.accent, &c.danger, &c.success, &c.warn,
    ];
    all.iter().all(|value| valid_color(value)).then_some(theme)
}

fn parse_stored(body: &str) -> Option<ChatTheme> {
    serde_json::from_str(body).ok().and_then(checked)
}

fn json_for(theme: Option<&ChatTheme>) -> String {
    serde_json::to_string(&theme).unwrap_or_else(|_| "null".to_string())
}

fn script_for(theme: Option<&ChatTheme>, on: bool) -> String {
    crate::chat_layout::with_watch(include_str!("chat_theme.js"))
        .replace(INITIAL_OFF, if on { "false" } else { "true" })
        .replace(INITIAL, &json_for(theme))
}

pub fn init_script() -> String {
    script_for(lock().as_ref(), enabled())
}

const OFF_CALL: &str = "(function(){try{if(window.top!==window)return;}catch(e){return;}if(typeof window.__gdSetChatTheme===\"function\")window.__gdSetChatTheme(\"off\");})();";

fn apply_call(theme: &ChatTheme) -> String {
    let json = json_for(Some(theme));
    format!(
        "(function(){{try{{if(window.top!==window)return;}}catch(e){{return;}}if(typeof window.__gdSetChatTheme===\"function\")window.__gdSetChatTheme({json});}})();"
    )
}

fn store_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    Some(app.path().app_config_dir().ok()?.join(STORE))
}

fn off_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    Some(app.path().app_config_dir().ok()?.join(OFF_STORE))
}

/// Turn the page theme on or off (F-022), persist it, and update the live page.
pub fn set_enabled(app: &AppHandle, webview: Option<&tauri::Webview>, on: bool) {
    let was = ENABLED.swap(on, std::sync::atomic::Ordering::Relaxed);
    if let Some(path) = off_path(app) {
        if on {
            let _ = std::fs::remove_file(&path);
        } else if let Some(dir) = path.parent() {
            if std::fs::create_dir_all(dir).is_ok() {
                let _ = std::fs::write(&path, b"off\n");
            }
        }
    }
    if was == on {
        return;
    }
    if let Some(webview) = webview {
        if on {
            apply_current(webview);
        } else {
            let _ = webview.eval(OFF_CALL);
        }
    }
}

pub fn load_persisted(app: &AppHandle) {
    if off_path(app).is_some_and(|p| p.exists()) {
        ENABLED.store(false, std::sync::atomic::Ordering::Relaxed);
    }
    let Some(body) = store_path(app).and_then(|p| std::fs::read_to_string(p).ok()) else {
        return;
    };
    *lock() = parse_stored(&body);
}

fn persist(app: &AppHandle, theme: &ChatTheme) {
    let Some(path) = store_path(app) else { return };
    let Some(dir) = path.parent() else { return };
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, json_for(Some(theme))).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

pub fn apply(app: &AppHandle, theme: ChatTheme) -> Result<(), String> {
    let theme = checked(theme).ok_or("rejected color")?;
    persist(app, &theme);
    *lock() = Some(theme);
    Ok(())
}

/// The saved canvas color, for the chat webview background (F-021).
pub fn canvas() -> Option<String> {
    lock().as_ref().map(|theme| theme.colors.canvas.clone())
}

pub fn apply_current(webview: &tauri::Webview) {
    if !enabled() {
        return;
    }
    let theme = lock().clone();
    if let Some(theme) = theme {
        let _ = webview.eval(apply_call(&theme));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(ink: &str) -> String {
        format!(
            r##"{{"scheme":"light","colors":{{"canvas":"#f9f8f7","pane":"#fefefc","elevated":"#fefefc","ink":"{ink}","ink-secondary":"rgba(44, 44, 43, 0.65)","ink-tertiary":"rgba(44, 44, 43, 0.47)","border":"#e6e5e3","border-strong":"#b9b8b3","accent":"#1084fe","danger":"#e0132b","success":"#00985a","warn":"#d97f00"}}}}"##
        )
    }

    #[test]
    fn accepts_token_colors_and_rejects_anything_else() {
        assert!(parse_stored(&body("#2c2c2b")).is_some());
        assert!(parse_stored(&body("red;}body{display:none")).is_none());
        assert!(parse_stored(&body("url(x)")).is_none());
        assert!(parse_stored("{}").is_none());
        assert!(parse_stored("not json").is_none());
    }

    #[test]
    fn scripts_embed_json_and_have_no_bridge() {
        let theme = parse_stored(&body("#2c2c2b")).unwrap();
        let init = script_for(Some(&theme), true);
        assert!(!init.contains(INITIAL));
        assert!(init.contains(r##""ink":"#2c2c2b""##));
        assert!(init.contains("MutationObserver"));
        assert!(script_for(None, true).contains("clean(null)"));
        assert!(script_for(Some(&theme), false).contains("var OFF = true === true"));
        assert!(init.contains("var OFF = false === true"));
        assert!(!init.contains(INITIAL_OFF));
        assert!(OFF_CALL.contains("__gdSetChatTheme(\"off\")"));
        let call = apply_call(&theme);
        assert!(call.contains("__gdSetChatTheme({\"scheme\":\"light\""));
        for js in [init, call] {
            assert!(!js.contains("__TAURI"));
            assert!(!js.contains("invoke("));
            assert!(!js.contains("fetch("));
        }
    }
}
