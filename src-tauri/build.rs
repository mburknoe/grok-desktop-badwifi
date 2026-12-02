// App commands are listed explicitly so capabilities can grant them per webview label.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["chat_set_bounds", "chat_set_visible"]),
        ),
    )
    .expect("failed to run tauri-build");
}
