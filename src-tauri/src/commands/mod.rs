//! Tauri commands. Callable only from the local `ui` webview (see capabilities/ui.json).

pub mod updates;

use crate::layout;
use tauri_plugin_opener::OpenerExt;

/// The project page opened from About. A fixed address; the UI passes no URL.
pub const REPO_URL: &str = "https://github.com/mburknoe/grok-desktop-badwifi";

#[tauri::command]
pub fn app_open_repo(app: tauri::AppHandle) -> Result<(), String> {
    app.opener().open_url(REPO_URL, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn chat_set_bounds(app: tauri::AppHandle, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    layout::set_chat_bounds(&app, x, y, width, height).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn chat_set_visible(app: tauri::AppHandle, visible: bool) -> Result<(), String> {
    layout::set_chat_visible(&app, visible).map_err(|e| e.to_string())
}

/// Flip full-width / hide-sidebar on the chat page. The chat webview cannot call this.
#[tauri::command]
pub fn chat_apply_layout(
    app: tauri::AppHandle,
    full_width: bool,
    hide_sidebar: bool,
    max_width: Option<f64>,
) -> Result<(), String> {
    crate::chat_layout::apply(&app, full_width, hide_sidebar, max_width)?;
    // Eval lives next to the chat webview. A miss is retried on the next load.
    layout::eval_chat_layout(&app);
    Ok(())
}

/// Recolor the chat page to the app theme. The chat webview cannot call this.
#[tauri::command]
pub fn chat_apply_theme(app: tauri::AppHandle, theme: crate::chat_theme::ChatTheme) -> Result<(), String> {
    crate::chat_theme::apply(&app, theme)?;
    crate::chat_load::paint_background(&app);
    layout::eval_chat_theme(&app);
    Ok(())
}

/// Move focus to the grok.com prompt. The script is constant and returns no page text.
#[tauri::command]
pub fn chat_focus_composer(app: tauri::AppHandle, keep: Option<bool>) -> Result<(), String> {
    layout::focus_chat_composer(&app, keep.unwrap_or(false))
}

/// Turn the grok.com page theme on or off (F-022). Off returns the stock look live.
#[tauri::command]
pub fn chat_set_theme_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri::Manager;
    let chat = app.get_webview(layout::CHAT);
    crate::chat_theme::set_enabled(&app, chat.as_ref(), enabled);
    Ok(())
}

/// Reload grok.com after the pane could not load it (F-021). No arguments: the
/// target is the pane's own allowlisted URL or https://grok.com/.
#[tauri::command]
pub fn chat_reload(app: tauri::AppHandle) -> Result<(), String> {
    crate::chat_load::reload(&app)
}

/// The chat pane's load state: loading, ready, slow or failed.
#[tauri::command]
pub fn chat_load_state() -> crate::chat_load::State {
    crate::chat_load::current()
}

/// Find text in the grok.com pane (window.find). Returns whether it matched.
#[tauri::command]
pub async fn chat_find(app: tauri::AppHandle, text: String, backwards: bool, restart: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || crate::chat_tools::find(&app, &text, backwards, restart))
        .await
        .map_err(|e| e.to_string())
}

/// Clear the find selection in the grok.com pane.
#[tauri::command]
pub fn chat_find_clear(app: tauri::AppHandle) {
    crate::chat_tools::find_clear(&app);
}

/// Zoom the grok.com pane. Returns the factor applied (clamped to 50%..200%).
#[tauri::command]
pub fn chat_set_zoom(app: tauri::AppHandle, factor: f64) -> Result<f64, String> {
    crate::chat_tools::set_zoom(&app, factor)
}

/// Copy the last answer ("answer") or code block ("code") on the grok.com page to
/// the clipboard. Returns the characters copied; 0 when there is none. The page
/// text never reaches the `ui` webview.
#[tauri::command]
pub async fn chat_copy_last(app: tauri::AppHandle, kind: String) -> Result<usize, String> {
    let kind = crate::chat_tools::CopyKind::parse(&kind).ok_or_else(|| "unknown kind".to_string())?;
    tauri::async_runtime::spawn_blocking(move || crate::chat_tools::copy_last(&app, kind))
        .await
        .map_err(|e| e.to_string())?
}
