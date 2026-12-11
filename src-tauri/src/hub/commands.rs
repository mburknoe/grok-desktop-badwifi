//! The hub's commands for the UI, and the real process side of it.

use serde_json::Value;
use std::sync::Arc;
use std::thread;
use tauri::{AppHandle, Emitter, Manager, State};

use super::{Hub, Procs, Sent, Subscription};
use crate::terminal::{self, ProcSink, Supervisor};

/// The UI event carrying one hub event.
const EVENT: &str = "hub-event";
/// Queues, chains and open questions, whenever they change. Not logged.
const MESSAGING_EVENT: &str = "hub-messaging";

struct AppProcs {
    app: AppHandle,
    supervisor: Arc<Supervisor>,
}

impl Procs for AppProcs {
    fn secrets(&self, agent: &str) -> Vec<String> {
        crate::agents::prepare(&self.app, agent).map(|p| terminal::secret_values(&p.env_passthrough)).unwrap_or_default()
    }

    fn open(&self, agent: &str, cwd: &str, sink: ProcSink) -> Result<String, String> {
        let dir = terminal::validate_cwd(cwd)?;
        let prepared = crate::agents::prepare(&self.app, agent)?;
        let logs = self.app.path().app_local_data_dir().ok();
        self.supervisor.open(&prepared, &dir, logs, sink)
    }

    fn write(&self, proc_id: &str, line: &str) -> Result<(), String> {
        self.supervisor.write(proc_id, line)
    }

    fn close(&self, proc_id: &str) {
        self.supervisor.close(proc_id);
    }

    fn agent_name(&self, agent: &str) -> String {
        crate::agents::prepare(&self.app, agent).map(|p| p.name).unwrap_or_else(|_| agent.into())
    }
}

/// Build the hub and forward its events to the UI.
pub fn start(app: &AppHandle) -> Result<(), String> {
    let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    let supervisor = Arc::new(Supervisor::default());
    let procs = AppProcs { app: app.clone(), supervisor: supervisor.clone() };
    let hub = Hub::new(data, app.package_info().version.to_string(), Box::new(procs));
    let events = hub.bus.subscribe();
    let out = app.clone();
    thread::Builder::new()
        .name("hub-events".into())
        .spawn(move || {
            for event in events {
                let _ = out.emit(EVENT, event);
            }
        })
        .map_err(|e| e.to_string())?;
    let states = hub.watch_messaging();
    let out = app.clone();
    thread::Builder::new()
        .name("hub-messaging".into())
        .spawn(move || {
            for state in states {
                let _ = out.emit(MESSAGING_EVENT, state);
            }
        })
        .map_err(|e| e.to_string())?;
    app.manage(supervisor);
    app.manage(hub);
    Ok(())
}

/// Run on a worker thread: starting an agent can take a while.
async fn blocking<T: Send + 'static>(
    hub: State<'_, Arc<Hub>>,
    work: impl FnOnce(&Hub) -> T + Send + 'static,
) -> Result<T, String> {
    let hub = hub.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(&hub)).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn session_create(
    hub: State<'_, Arc<Hub>>,
    agent: String,
    cwd: String,
    title: Option<String>,
    scheduled: Option<bool>,
) -> Result<String, String> {
    blocking(hub, move |hub| hub.create(&agent, &cwd, title.as_deref().unwrap_or(""), scheduled == Some(true))).await?
}

#[tauri::command]
pub async fn session_open(hub: State<'_, Arc<Hub>>, session: String, fresh: bool) -> Result<(), String> {
    blocking(hub, move |hub| hub.open(&session, fresh)).await
}

/// "sent", "full" (no free slot) or "no".
#[tauri::command]
pub async fn session_prompt(
    hub: State<'_, Arc<Hub>>,
    session: String,
    content: String,
    from_chat: Option<bool>,
) -> Result<&'static str, String> {
    blocking(hub, move |hub| match hub.prompt_from(&session, &content, from_chat == Some(true)) {
        Sent::Sent => "sent",
        Sent::Full => "full",
        Sent::No => "no",
    })
    .await
}

/// Not async, so it is applied before a prompt sent right after it.
#[tauri::command]
pub fn session_cwd(hub: State<Arc<Hub>>, session: String, cwd: String) {
    hub.set_cwd(&session, &cwd);
}

#[tauri::command]
pub async fn session_cancel(hub: State<'_, Arc<Hub>>, session: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.cancel(&session)).await
}

#[tauri::command]
pub async fn session_close(hub: State<'_, Arc<Hub>>, session: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.close(&session)).await
}

#[tauri::command]
pub async fn session_delete(hub: State<'_, Arc<Hub>>, session: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.delete(&session)).await
}

#[tauri::command]
pub async fn permission_answer(
    hub: State<'_, Arc<Hub>>,
    session: String,
    request_id: Value,
    option_id: String,
) -> Result<(), String> {
    blocking(hub, move |hub| hub.answer(&session, &request_id, &option_id)).await
}

#[tauri::command]
pub async fn hub_subscribe(
    hub: State<'_, Arc<Hub>>,
    sessions: Option<Vec<String>>,
    from_seq: u64,
) -> Result<Subscription, String> {
    blocking(hub, move |hub| hub.subscribe(sessions, from_seq)).await
}

#[tauri::command]
pub async fn chain_stop(hub: State<'_, Arc<Hub>>, chain: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.stop_chain(&chain)).await
}

#[tauri::command]
pub async fn chain_continue(hub: State<'_, Arc<Hub>>, chain: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.continue_chain(&chain)).await
}

#[tauri::command]
pub async fn chain_stop_all(hub: State<'_, Arc<Hub>>) -> Result<(), String> {
    blocking(hub, |hub| hub.stop_all()).await
}

#[tauri::command]
pub async fn messaging_state(hub: State<'_, Arc<Hub>>) -> Result<Value, String> {
    blocking(hub, |hub| hub.messaging_state()).await
}

#[tauri::command]
pub async fn messaging_set(hub: State<'_, Arc<Hub>>, enabled: bool, hop_limit: u32) -> Result<(), String> {
    blocking(hub, move |hub| hub.set_messaging(enabled, hop_limit)).await
}

/// `choice` is "once", "always" or "deny".
#[tauri::command]
pub async fn messaging_answer(hub: State<'_, Arc<Hub>>, ask: u64, choice: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.answer_ask(ask, &choice)).await
}

#[tauri::command]
pub async fn messaging_revoke(hub: State<'_, Arc<Hub>>, session: String) -> Result<(), String> {
    blocking(hub, move |hub| hub.revoke(&session)).await
}

/// F-056: change the agent's mode, model, effort or another setting.
#[tauri::command]
pub async fn session_set_config(
    hub: State<'_, Arc<Hub>>,
    session: String,
    config_id: String,
    value: Value,
) -> Result<(), String> {
    blocking(hub, move |hub| hub.set_config(&session, &config_id, value)).await?
}

/// The saved session metadata. Stored transcripts move to the log on the way.
#[tauri::command]
pub async fn terminal_store_load(hub: State<'_, Arc<Hub>>) -> Result<String, String> {
    blocking(hub, |hub| hub.load_store()).await?
}
