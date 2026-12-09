//! Chat pane layout flags. The grok.com webview has no IPC. Rust evaluates a
//! fixed function call (`__gdSetChatLayout`) with a JSON object we build.
//! The UI webview is the only caller, via `chat_apply_layout`.

use std::sync::Mutex;
use tauri::{AppHandle, Manager};

const STORE: &str = "chat-layout.json";
const MIN_PX: u32 = 480;
const MAX_PX: u32 = 4000;
const INITIAL: &str = "__GD_INITIAL__";
const WATCH: &str = "/*__GD_WATCH__*/";

/// Splice the shared observer helper (`chat_watch.js`) into a chat-pane script.
pub(crate) fn with_watch(script: &str) -> String {
    script.replace(WATCH, include_str!("chat_watch.js"))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatLayout {
    pub full_width: bool,
    pub hide_sidebar: bool,
    pub max_width: Option<u32>,
}

pub const DEFAULT: ChatLayout = ChatLayout {
    full_width: true,
    hide_sidebar: true,
    max_width: None,
};

static CURRENT: Mutex<ChatLayout> = Mutex::new(DEFAULT);

fn lock() -> std::sync::MutexGuard<'static, ChatLayout> {
    CURRENT.lock().unwrap_or_else(|p| p.into_inner())
}

/// Keep a finite pixel cap inside 480–4000. Anything else means "fill the pane".
pub fn normalize(full_width: bool, hide_sidebar: bool, max_width: Option<f64>) -> ChatLayout {
    let max_width = max_width.and_then(|n| {
        if !n.is_finite() {
            return None;
        }
        let n = n.round();
        if n < MIN_PX as f64 || n > MAX_PX as f64 {
            return None;
        }
        Some(n as u32)
    });
    ChatLayout { full_width, hide_sidebar, max_width }
}

pub fn parse_stored(body: &str) -> ChatLayout {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Raw {
        #[serde(default = "default_on")]
        full_width: bool,
        #[serde(default = "default_on")]
        hide_sidebar: bool,
        #[serde(default)]
        max_width: Option<f64>,
    }
    fn default_on() -> bool {
        true
    }
    match serde_json::from_str::<Raw>(body) {
        Ok(raw) => normalize(raw.full_width, raw.hide_sidebar, raw.max_width),
        Err(_) => DEFAULT,
    }
}

pub fn current() -> ChatLayout {
    *lock()
}

fn script_for(layout: &ChatLayout) -> String {
    let json = serde_json::to_string(layout).unwrap_or_else(|_| serde_json::to_string(&DEFAULT).unwrap());
    with_watch(include_str!("chat_layout.js")).replace(INITIAL, &json)
}

pub fn init_script() -> String {
    script_for(&current())
}

/// A call of the function the init script installed. The argument is our JSON, not caller source.
pub fn apply_call(layout: &ChatLayout) -> String {
    let json = serde_json::to_string(layout).unwrap_or_else(|_| "{}".to_string());
    format!(
        "(function(){{try{{if(window.top!==window)return;}}catch(e){{return;}}if(typeof window.__gdSetChatLayout===\"function\")window.__gdSetChatLayout({json});}})();"
    )
}

fn store_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.join(STORE))
}

pub fn load_persisted(app: &AppHandle) {
    let Some(path) = store_path(app) else {
        return;
    };
    let Ok(body) = std::fs::read_to_string(path) else {
        return;
    };
    *lock() = parse_stored(&body);
}

fn persist(app: &AppHandle, layout: &ChatLayout) {
    let Some(path) = store_path(app) else {
        return;
    };
    let Some(dir) = path.parent() else {
        return;
    };
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let Ok(body) = serde_json::to_string(layout) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

pub fn apply(app: &AppHandle, full_width: bool, hide_sidebar: bool, max_width: Option<f64>) -> Result<(), String> {
    let layout = normalize(full_width, hide_sidebar, max_width);
    *lock() = layout;
    persist(app, &layout);
    Ok(())
}

pub fn apply_current(webview: &tauri::Webview) {
    let _ = webview.eval(apply_call(&current()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_both_on_with_no_cap() {
        let d = std::hint::black_box(DEFAULT);
        assert!(d.full_width);
        assert!(d.hide_sidebar);
        assert_eq!(d.max_width, None);
    }

    #[test]
    fn normalize_keeps_an_in_range_cap_and_drops_the_rest() {
        assert_eq!(normalize(true, true, Some(960.4)).max_width, Some(960));
        assert_eq!(normalize(true, true, Some(480.0)).max_width, Some(480));
        assert_eq!(normalize(true, true, Some(4000.0)).max_width, Some(4000));
        assert_eq!(normalize(false, false, Some(479.0)).max_width, None);
        assert_eq!(normalize(false, false, Some(4001.0)).max_width, None);
        assert_eq!(normalize(true, false, Some(f64::NAN)).max_width, None);
        assert_eq!(normalize(true, false, None).max_width, None);
        let off = normalize(false, false, None);
        assert!(!off.full_width && !off.hide_sidebar);
    }

    #[test]
    fn parse_stored_fails_safe_to_defaults() {
        assert_eq!(parse_stored("not json"), DEFAULT);
        assert_eq!(parse_stored("{}"), DEFAULT);
        let parsed = parse_stored(r#"{"fullWidth":false,"hideSidebar":true,"maxWidth":1200}"#);
        assert_eq!(
            parsed,
            ChatLayout { full_width: false, hide_sidebar: true, max_width: Some(1200) }
        );
        assert_eq!(parse_stored(r#"{"fullWidth":false,"maxWidth":10}"#).max_width, None);
    }

    #[test]
    fn apply_call_is_json_not_script_source() {
        let js = apply_call(&ChatLayout {
            full_width: false,
            hide_sidebar: true,
            max_width: Some(960),
        });
        assert!(js.contains(r#"{"fullWidth":false,"hideSidebar":true,"maxWidth":960}"#));
        assert!(js.contains("__gdSetChatLayout"));
        assert!(!js.contains("__TAURI"));
        assert!(!js.contains("invoke"));
        assert!(!js.contains("<script"));
    }

    #[test]
    fn init_script_hooks_variables_and_embeds_flags() {
        let js = script_for(&ChatLayout {
            full_width: true,
            hide_sidebar: false,
            max_width: Some(960),
        });
        assert!(!js.contains(INITIAL));
        assert!(js.contains(r#""fullWidth":true"#));
        assert!(js.contains(r#""hideSidebar":false"#));
        assert!(js.contains(r#""maxWidth":960"#));
        assert!(js.contains("--content-max-width"));
        assert!(js.contains("--grok-page-max-width"));
        assert!(js.contains("--grok-table-max-width"));
        assert!(js.contains("MutationObserver"));
        assert!(js.contains("data-sidebar-item-label"));
        assert!(js.contains("visibility: hidden"));
        assert!(js.contains("width: 280px"));
        assert!(js.contains("height: 100vh"));
        assert!(!js.contains("display: none"));
        assert!(!js.contains("display:none"));
        assert!(!js.contains("width: 0"));
        assert!(!js.contains("--x-width: 0"));
        assert!(!js.contains("__TAURI"));
        assert!(!js.contains("invoke("));
    }
}
