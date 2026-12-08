// Prevents additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = grok_desktop_lib::mcp_shim() {
        std::process::exit(code);
    }
    grok_desktop_lib::run()
}
