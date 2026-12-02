//! Tauri commands. Callable only from the local `ui` webview (see capabilities/ui.json).

use crate::layout;

#[tauri::command]
pub fn chat_set_bounds(app: tauri::AppHandle, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    layout::set_chat_bounds(&app, x, y, width, height).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn chat_set_visible(app: tauri::AppHandle, visible: bool) -> Result<(), String> {
    layout::set_chat_visible(&app, visible).map_err(|e| e.to_string())
}
