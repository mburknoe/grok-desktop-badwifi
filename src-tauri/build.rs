// App commands are listed explicitly so capabilities can grant them per webview label.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "chat_set_bounds",
                "chat_set_visible",
                "terminal_open",
                "terminal_write",
                "terminal_close",
                "terminal_store_load",
                "terminal_store_save",
                "terminal_default_cwd",
                "chat_apply_layout",
                "chat_focus_composer",
                "org_store_load",
                "org_store_save",
                "chat_open_url",
                "shortcuts_load",
                "shortcuts_save",
                "shortcuts_set_capture",
                "shortcuts_focus_ui",
                "account_usage",
                "update_status",
                "update_set_enabled",
                "update_install_when_convenient",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
