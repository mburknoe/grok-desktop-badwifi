mod agents;
mod chat_layout;
mod chat_load;
mod chat_switch;
mod chat_tools;
mod chat_theme;
mod cli;
mod commands;
mod ext;
mod file_index;
mod git_branch;
mod handoff;
mod history;
mod hub;
mod keyhook;
mod layout;
mod nav;
mod notify;
mod org;
mod pace;
mod review;
mod schedule;
mod shortcuts;
mod terminal;
mod usage;
mod agent_usage;

use std::io::Write;
use tauri::{Manager, RunEvent};

/// The config and assets built into the binary. Its version is the one the app
/// reports, including the one CI stamps with `tauri build --config`.
fn context() -> tauri::Context {
    tauri::generate_context!()
}

/// `--version` / `--help` (#182): prints the answer and returns the exit code, so
/// no window opens and nothing in the profile is read or written.
pub fn cli_info() -> Option<i32> {
    let flag = cli::flag(std::env::args_os().nth(1))?;
    let version = context().package_info().version.to_string();
    // A closed pipe (`--help | head -1`) is not worth a panic.
    let _ = writeln!(std::io::stdout(), "{}", cli::text(flag, &version));
    Some(0)
}

/// `--mcp-shim <endpoint>`: relay MCP on stdio to the running app (F-042).
/// Returns the exit code when the arguments asked for that, so no window opens.
pub fn mcp_shim() -> Option<i32> {
    let mut args = std::env::args().skip(1);
    if args.next()? != "--mcp-shim" {
        return None;
    }
    let target = args.next().unwrap_or_default();
    exit_with_parent();
    let token = std::env::var(hub::http::TOKEN_ENV).unwrap_or_default();
    let input = std::io::stdin().lock();
    Some(i32::from(hub::http::shim(&target, &token, input, std::io::stdout()).is_err()))
}

/// The shim lives only as long as the agent that started it. Its stdin closes
/// when the agent dies, but a shim stuck on a read would stay behind, so it also
/// leaves when its parent changes.
fn exit_with_parent() {
    #[cfg(unix)]
    {
        let parent = unsafe { libc::getppid() };
        let _ = std::thread::Builder::new().name("shim-parent".into()).spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            if unsafe { libc::getppid() } != parent {
                std::process::exit(0);
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(notify::plugin())
        .invoke_handler(tauri::generate_handler![
            commands::chat_set_bounds,
            commands::chat_set_visible,
            hub::commands::session_create,
            hub::commands::session_open,
            hub::commands::session_prompt,
            hub::commands::session_set_config,
            hub::commands::session_cwd,
            hub::commands::session_cancel,
            hub::commands::session_close,
            hub::commands::session_delete,
            hub::commands::permission_answer,
            hub::commands::hub_subscribe,
            hub::commands::chain_stop,
            hub::commands::chain_continue,
            hub::commands::chain_stop_all,
            hub::commands::messaging_state,
            hub::commands::messaging_set,
            hub::commands::messaging_answer,
            hub::commands::messaging_revoke,
            hub::commands::terminal_store_load,
            terminal::terminal_store_save,
            terminal::terminal_default_cwd,
            terminal::terminal_cli_found,
            terminal::terminal_cli_path_get,
            terminal::terminal_cli_path_set,
            agents::agents_list,
            agents::agents_set_default,
            agents::agents_set_enabled,
            agents::agents_set_path,
            agents::agents_approve,
            agents::agents_open_folder,
            agents::agents_open_docs,
            git_branch::git_branch,
            file_index::file_index,
            review::review_read,
            review::review_write,
            review::review_git_restore,
            commands::app_open_repo,
            commands::chat_apply_layout,
            commands::chat_apply_theme,
            commands::chat_focus_composer,
            commands::chat_reload,
            commands::chat_find,
            commands::chat_find_clear,
            commands::chat_set_zoom,
            commands::chat_copy_last,
            handoff::chat_fill,
            handoff::chat_read,
            handoff::handoff_draft,
            commands::chat_set_theme_enabled,
            commands::chat_load_state,
            org::org_store_load,
            org::org_store_save,
            org::chat_open_url,
            shortcuts::shortcuts_load,
            shortcuts::shortcuts_save,
            keyhook::shortcuts_set_capture,
            keyhook::shortcuts_focus_ui,
            usage::account_usage,
            usage::account_identity,
            agent_usage::agent_usage,
            agent_usage::agent_usage_install,
            agent_usage::agent_usage_open_releases,
            commands::updates::update_status,
            commands::updates::update_set_enabled,
            commands::updates::update_set_prerelease,
            commands::updates::update_check_now,
            commands::updates::update_install_when_convenient,
            ext::themes_load,
            ext::plugins_load,
            ext::plugins_set_enabled,
            ext::themes_open_folder,
            ext::plugins_open_folder,
            history::history_list,
            history::history_probe,
            history::history_inventory,
            history::history_bot_markup,
            history::history_click,
            history::history_native_search,
            history::history_open,
            history::history_pinned,
            history::history_projects,
            history::history_reset,
            schedule::schedules_load,
            schedule::schedules_arm,
            schedule::schedules_save,
            schedule::schedules_set_paused,
            schedule::schedules_run_now,
            schedule::schedules_result,
            notify::notify_window_active,
            notify::notify_os,
        ])
        .setup(|app| {
            history::note_main_thread();
            // Before the UI loads, so its first command finds the hub.
            hub::commands::start(app.handle())?;
            layout::build(app.handle())?;
            commands::updates::updates_start(app.handle().clone());
            app.manage(schedule::start(app.handle().clone()));
            history::start_watch(app.handle().clone());
            notify::start(app.handle());
            Ok(())
        })
        .build(context())
        .expect("error while running Grok Desktop")
        .run(|app, event| {
            if let RunEvent::WindowEvent { event: tauri::WindowEvent::Focused(focused), .. } = &event {
                history::note_focus(app, *focused);
                if *focused {
                    pace::wake();
                }
            }
            if matches!(event, RunEvent::Exit) {
                schedule::shutdown(app);
                terminal::shutdown(app);
                commands::updates::install_on_exit(app);
            }
        });
}
