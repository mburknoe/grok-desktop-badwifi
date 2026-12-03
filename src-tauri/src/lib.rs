mod chat_layout;
mod commands;
mod layout;
mod nav;
mod terminal;

use tauri::RunEvent;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(terminal::Supervisor::default())
        .invoke_handler(tauri::generate_handler![
            commands::chat_set_bounds,
            commands::chat_set_visible,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_close,
            terminal::terminal_store_load,
            terminal::terminal_store_save,
            terminal::terminal_default_cwd,
            commands::chat_apply_layout,
        ])
        .setup(|app| {
            layout::build(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Grok Desktop")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                terminal::shutdown(app);
            }
        });
}
