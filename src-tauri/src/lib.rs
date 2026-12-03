mod chat_layout;
mod commands;
mod layout;
mod nav;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::chat_set_bounds,
            commands::chat_set_visible,
            commands::chat_apply_layout
        ])
        .setup(|app| {
            layout::build(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Grok Desktop");
}
