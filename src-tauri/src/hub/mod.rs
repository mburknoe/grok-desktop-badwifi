//! The session hub (F-041): it owns every Terminal session, speaks ACP to the
//! agent behind it, and publishes what happens as events. The UI is one
//! subscriber and one sender of commands.
//!
//! Routing has to work when no view is mounted, so this is a deliberate
//! exception to "Rust stays thin". Only the JSON-RPC envelope is parsed.
//!
//! Lock order: the session registry, then the bus.

mod acp;
mod bus;
pub mod commands;
mod config;
mod mention;
pub mod http;
mod log;
mod mcp;
pub(crate) mod messaging;
mod store;
#[cfg(test)]
mod tests;

use serde::Serialize;
use serde_json::value::{to_raw_value, RawValue};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::hash::{BuildHasher, Hasher};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::thread;
use std::time::Duration;

pub use bus::{Bus, Event};

use crate::terminal::{ProcEvent, ProcSink};

/// Agent processes running at once.
pub const MAX_LIVE: usize = 3;
const INIT_TIMEOUT: Duration = Duration::from_secs(20);
const SESSION_TIMEOUT: Duration = Duration::from_secs(30);

/// How the hub starts and talks to agent processes.
pub trait Procs: Send + Sync {
    /// Values that must never reach the log for this agent.
    fn secrets(&self, agent: &str) -> Vec<String>;
    fn open(&self, agent: &str, cwd: &str, sink: ProcSink) -> Result<String, String>;
    fn write(&self, proc_id: &str, line: &str) -> Result<(), String>;
    fn close(&self, proc_id: &str);
    /// The agent's display name.
    fn agent_name(&self, agent: &str) -> String {
        agent.into()
    }
}

/// How this connection reaches the app's MCP server.
#[derive(Clone, PartialEq)]
enum Route {
    None,
    Acp,
    Http(String),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Draft,
    Saved,
    Starting,
    Ready,
    Busy,
    Ended,
    Readonly,
    Error,
}

enum Waiting {
    Initialize,
    New,
    Load,
    Prompt,
    /// F-056: a setting being changed.
    Config(config::Change),
}

type Outcome = Result<Box<RawValue>, Value>;

struct Pending {
    kind: Waiting,
    done: Option<Sender<Outcome>>,
}

struct Ask {
    request_id: Value,
    options: Vec<String>,
    params: Box<RawValue>,
}

/// One process run.
struct Conn {
    attempt: u64,
    proc_id: Option<String>,
    next_id: u64,
    pending: HashMap<u64, Pending>,
    replaying: bool,
    permission: Option<Ask>,
    auth_methods: Value,
    /// How the `grok-desktop` MCP server was offered. A token is never logged.
    route: Route,
    /// F-056: the agent's session settings.
    config: config::Config,
    /// F-062: the agent takes file context, so mentions are sent as links.
    links: bool,
}

struct Entry {
    agent: String,
    cwd: String,
    title: String,
    scheduled: bool,
    acp: Option<String>,
    phase: Phase,
    conn: Option<Conn>,
    secrets: Vec<String>,
    /// Order of the latest activity, for suspending the longest idle.
    touched: u64,
    /// The running turn, for chains and reply routing.
    turn: Option<messaging::Turn>,
    /// A person's prompt waiting to go ahead of queued agent messages.
    /// The held text, and whether it came from the grok.com chat (F-043).
    human_next: Option<(String, bool)>,
}

impl Entry {
    fn new(agent: &str, cwd: &str, title: &str, scheduled: bool) -> Self {
        Entry {
            agent: agent.into(),
            cwd: cwd.into(),
            title: title.into(),
            scheduled,
            acp: None,
            phase: Phase::Draft,
            conn: None,
            secrets: Vec::new(),
            touched: 0,
            turn: None,
            human_next: None,
        }
    }

    fn proc_id(&self) -> Option<&str> {
        self.conn.as_ref().and_then(|c| c.proc_id.as_deref())
    }

    fn live(&self) -> bool {
        matches!(self.phase, Phase::Starting | Phase::Ready | Phase::Busy)
    }
}

#[derive(Default)]
struct Registry {
    sessions: HashMap<String, Entry>,
    loaded: bool,
    talk: messaging::State,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionState {
    request_id: Value,
    params: Box<RawValue>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionState {
    pub session: String,
    pub agent: String,
    pub cwd: String,
    pub title: String,
    pub scheduled: bool,
    pub state: Phase,
    pub proc_id: Option<String>,
    pub acp_session_id: Option<String>,
    pub permission: Option<PermissionState>,
}

#[derive(Serialize)]
pub struct Subscription {
    /// The last sequence number covered. Later events are larger.
    pub seq: u64,
    pub events: Vec<Event>,
    pub sessions: Vec<SessionState>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Sent {
    Sent,
    /// No free process slot.
    Full,
    /// Not possible in this state, or the agent did not start.
    No,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    New,
    Load,
}

pub struct Hub {
    data: PathBuf,
    version: String,
    procs: Box<dyn Procs>,
    registry: Mutex<Registry>,
    pub bus: Bus,
    attempts: AtomicU64,
    clock: AtomicU64,
    me: Weak<Hub>,
    /// The loopback MCP server, started the first time an agent needs it.
    port: OnceLock<Option<u16>>,
    approval_timeout: Duration,
}

fn raw(value: Value) -> Box<RawValue> {
    to_raw_value(&value).unwrap_or_else(|_| RawValue::from_string("null".into()).expect("null is JSON"))
}

fn new_session_id() -> String {
    format!("ses_{}", new_uuid())
}

/// A random UUID (version 4 layout) from the OS-seeded hasher keys. It names a
/// session or a chain; it is not a secret.
fn new_uuid() -> String {
    let half = || {
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u128(std::time::UNIX_EPOCH.elapsed().map(|d| d.as_nanos()).unwrap_or(0));
        hasher.finish()
    };
    let (a, b) = (half(), half());
    format!(
        "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
        a >> 32,
        (a >> 16) & 0xffff,
        a & 0xfff,
        0x8000 | ((b >> 48) & 0x3fff),
        b & 0xffff_ffff_ffff
    )
}

/// The agent's id for the session it just made.
fn new_session(result: &RawValue) -> Option<String> {
    acp::field(result, "sessionId").and_then(|v| v.as_str().map(str::to_string)).filter(|id| !id.is_empty())
}

fn publish(hub: &Hub, id: &str, entry: &mut Entry, kind: &str, data: Box<RawValue>) {
    publish_in(hub, id, entry, kind, None, data);
}

fn publish_in(hub: &Hub, id: &str, entry: &mut Entry, kind: &str, chain: Option<&str>, mut data: Box<RawValue>) {
    // An agent may echo its MCP setup. The token reaches neither the UI nor the log.
    if let Some(Route::Http(token)) = entry.conn.as_ref().map(|c| &c.route) {
        if data.get().contains(token.as_str()) {
            if let Ok(hidden) = RawValue::from_string(data.get().replace(token.as_str(), log::REDACTED)) {
                data = hidden;
            }
        }
    }
    entry.touched = hub.clock.fetch_add(1, Ordering::Relaxed) + 1;
    // A failed log write must not stop the session; the event still went out.
    let _ = hub.bus.publish(id, kind, chain, data, &entry.secrets, true);
}

fn update(hub: &Hub, id: &str, entry: &mut Entry, data: Value) {
    publish(hub, id, entry, "session.update", raw(data));
}

/// Move to `phase` and say so. `extra` carries the reason and its detail.
fn set_state(hub: &Hub, id: &str, entry: &mut Entry, phase: Phase, extra: Value) {
    entry.phase = phase;
    let mut data = json!({ "state": phase, "procId": entry.proc_id(), "acpSessionId": entry.acp });
    if let (Some(data), Value::Object(extra)) = (data.as_object_mut(), extra) {
        data.extend(extra);
    }
    let kind = if phase == Phase::Ended { "session.ended" } else { "session.state" };
    publish(hub, id, entry, kind, raw(data));
}

impl Hub {
    pub fn new(data: PathBuf, version: String, procs: Box<dyn Procs>) -> Arc<Self> {
        Self::with_timeout(data, version, procs, messaging::APPROVAL_TIMEOUT)
    }

    fn with_timeout(data: PathBuf, version: String, procs: Box<dyn Procs>, approval_timeout: Duration) -> Arc<Self> {
        let talk = messaging::State::load(&data);
        Arc::new_cyclic(|me| Hub {
            port: OnceLock::new(),
            approval_timeout,
            registry: Mutex::new(Registry { talk, ..Registry::default() }),
            bus: Bus::new(data.clone(), log::MAX_BYTES),
            data,
            version,
            procs,
            attempts: AtomicU64::new(0),
            clock: AtomicU64::new(0),
            me: me.clone(),
        })
    }

    /// The registry, filled from the saved metadata the first time it can be read.
    fn lock(&self) -> MutexGuard<'_, Registry> {
        let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
        if !registry.loaded {
            let _ = self.load_into(&mut registry);
        }
        registry
    }

    /// Register a session. No process starts until it is opened or prompted.
    pub fn create(&self, agent: &str, cwd: &str, title: &str, scheduled: bool) -> Result<String, String> {
        let mut registry = self.lock();
        // A schedule never takes a slot from someone else.
        if scheduled && registry.sessions.values().filter(|e| e.live()).count() >= MAX_LIVE {
            return Err("too many active".into());
        }
        let id = new_session_id();
        let mut entry = Entry::new(agent, cwd, title, scheduled);
        let data = raw(json!({ "agent": agent, "cwd": cwd, "title": title, "scheduled": scheduled }));
        publish(self, &id, &mut entry, "session.created", data);
        registry.sessions.insert(id.clone(), entry);
        Ok(id)
    }

    /// The folder can change until an agent session exists in it.
    pub fn set_cwd(&self, id: &str, cwd: &str) {
        if let Some(entry) = self.lock().sessions.get_mut(id) {
            if matches!(entry.phase, Phase::Draft | Phase::Error) {
                entry.cwd = cwd.into();
            }
        }
    }

    /// F-060: the folder file reviews are held to.
    pub fn cwd_of(&self, id: &str) -> Option<String> {
        self.lock().sessions.get(id).map(|e| e.cwd.clone())
    }

    /// Resume a saved session with `session/load`, or, with `fresh`, start a new
    /// agent session under the same id.
    pub fn open(&self, id: &str, fresh: bool) {
        let mode = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            if fresh {
                if entry.proc_id().is_some() || entry.phase == Phase::Starting {
                    return;
                }
                entry.acp = None;
                Mode::New
            } else {
                let running = entry.proc_id().is_some() && entry.live();
                if running || entry.phase == Phase::Draft || entry.acp.is_none() {
                    return;
                }
                Mode::Load
            }
        };
        self.connect(id, mode);
    }

    /// Start a process and an agent session. Blocks until it is ready or failed.
    /// Returns false only when there was no free slot.
    fn connect(&self, id: &str, mode: Mode) -> bool {
        self.connect_with(id, mode, true)
    }

    /// A message never takes a slot from another session.
    fn connect_without_evicting(&self, id: &str, mode: Mode) {
        self.connect_with(id, mode, false);
    }

    fn connect_with(&self, id: &str, mode: Mode, evict: bool) -> bool {
        let attempt = self.attempts.fetch_add(1, Ordering::Relaxed) + 1;
        let (agent, cwd, closing) = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get(id) else { return true };
            if entry.phase == Phase::Starting {
                return true;
            }
            let mut closing = Vec::new();
            let live = registry.sessions.iter().filter(|(other, e)| other.as_str() != id && e.live()).count();
            if live >= MAX_LIVE {
                if !evict {
                    return false;
                }
                match self.suspend_idle(&mut registry, id) {
                    Some(proc_id) => closing.push(proc_id),
                    None => {
                        let Some(entry) = registry.sessions.get_mut(id) else { return true };
                        let phase = entry.phase;
                        set_state(self, id, entry, phase, json!({ "reason": "full" }));
                        return false;
                    }
                }
            }
            let secrets = self.procs.secrets(&registry.sessions[id].agent);
            let Some(entry) = registry.sessions.get_mut(id) else { return true };
            closing.extend(entry.proc_id().map(str::to_string));
            entry.secrets = secrets;
            entry.conn = Some(Conn {
                attempt,
                proc_id: None,
                next_id: 0,
                pending: HashMap::new(),
                replaying: false,
                permission: None,
                auth_methods: Value::Null,
                route: Route::None,
                config: Default::default(),
                links: false,
            });
            set_state(self, id, entry, Phase::Starting, json!({}));
            (entry.agent.clone(), entry.cwd.clone(), closing)
        };
        for proc_id in closing {
            self.procs.close(&proc_id);
        }

        let (me, session) = (self.me.clone(), id.to_string());
        let sink: ProcSink = Arc::new(move |event| {
            if let Some(hub) = me.upgrade() {
                hub.on_proc(&session, attempt, event);
            }
        });
        let proc_id = match self.procs.open(&agent, &cwd, sink) {
            Ok(proc_id) => proc_id,
            Err(reason) => {
                // The reason says which agent, what is missing and how to install it.
                self.fail(id, attempt, &json!({ "message": reason }));
                return true;
            }
        };
        {
            let mut registry = self.lock();
            match registry.sessions.get_mut(id) {
                Some(entry) if entry.conn.as_ref().is_some_and(|c| c.attempt == attempt) => {
                    if let Some(conn) = entry.conn.as_mut() {
                        conn.proc_id = Some(proc_id);
                    }
                    set_state(self, id, entry, Phase::Starting, json!({}));
                }
                // Deleted, ended or exited while the process was starting.
                _ => {
                    drop(registry);
                    self.procs.close(&proc_id);
                    return true;
                }
            }
        }
        if let Err(error) = self.handshake(id, attempt, &cwd, mode) {
            self.fail(id, attempt, &error);
        }
        true
    }

    fn handshake(&self, id: &str, attempt: u64, cwd: &str, mode: Mode) -> Result<(), Value> {
        let init = self.call(
            id,
            attempt,
            Waiting::Initialize,
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false,
                                        "session": { "configOptions": { "boolean": {} }, "compaction": {} } },
                "clientInfo": { "name": "grok-desktop", "title": "Grok Desktop", "version": self.version },
            }),
            INIT_TIMEOUT,
        )?;
        let capabilities = acp::field(&init, "agentCapabilities").unwrap_or(Value::Null);
        let load_supported = capabilities["loadSession"] == true;
        let servers = self.mcp_servers(id, attempt, &capabilities["mcpCapabilities"]);
        let acp_id = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return Ok(()) };
            if let Some(conn) = entry.conn.as_mut() {
                conn.auth_methods = acp::field(&init, "authMethods").unwrap_or(Value::Null);
                conn.links = capabilities["promptCapabilities"]["embeddedContext"] == true;
            }
            entry.acp.clone()
        };
        if let (Mode::Load, Some(acp_id)) = (mode, acp_id) {
            if !load_supported {
                self.read_only(id, attempt, "unsupported");
                return Ok(());
            }
            let params = json!({ "sessionId": acp_id, "cwd": cwd, "mcpServers": servers });
            return match self.call(id, attempt, Waiting::Load, "session/load", params, SESSION_TIMEOUT) {
                Ok(_) => Ok(()),
                Err(error) if acp::is_auth_error(&error) => Err(error),
                Err(_) => {
                    self.read_only(id, attempt, "loadFailed");
                    Ok(())
                }
            };
        }
        let params = json!({ "cwd": cwd, "mcpServers": servers });
        let result = match self.call(id, attempt, Waiting::New, "session/new", params, SESSION_TIMEOUT) {
            // An agent that will not take our server still gets a session without it.
            Err(error) if !acp::is_auth_error(&error) && error["code"].is_i64() => {
                let params = json!({ "cwd": cwd, "mcpServers": [] });
                self.call(id, attempt, Waiting::New, "session/new", params, SESSION_TIMEOUT)?
            }
            other => other?,
        };
        new_session(&result).map(|_| ()).ok_or_else(|| json!({ "message": "the agent did not return a session id" }))
    }

    /// The app's own MCP server, over the best transport the agent advertises:
    /// MCP-over-ACP, then loopback HTTP, then the stdio shim.
    fn mcp_servers(&self, id: &str, attempt: u64, capabilities: &Value) -> Value {
        let (route, server) = if capabilities["acp"] == true {
            let server = json!({ "type": "acp", "name": mcp::SERVER_NAME, "serverId": mcp::SERVER_ID });
            (Route::Acp, server)
        } else {
            let port = *self.port.get_or_init(|| http::serve(self.me.clone()).ok());
            let (Some(port), Ok(token)) = (port, http::token()) else { return json!([]) };
            let bearer = format!("Bearer {token}");
            let server = if capabilities["http"] == true {
                json!({ "type": "http", "name": mcp::SERVER_NAME, "url": format!("http://127.0.0.1:{port}/mcp/{id}"),
                        "headers": [{ "name": "Authorization", "value": bearer }] })
            } else {
                let Ok(program) = std::env::current_exe() else { return json!([]) };
                json!({ "name": mcp::SERVER_NAME, "command": program,
                        "args": ["--mcp-shim", format!("127.0.0.1:{port}/mcp/{id}")],
                        "env": [{ "name": http::TOKEN_ENV, "value": token }] })
            };
            (Route::Http(token), server)
        };
        let mut registry = self.lock();
        match registry.sessions.get_mut(id).and_then(|e| e.conn.as_mut()).filter(|c| c.attempt == attempt) {
            Some(conn) => conn.route = route,
            None => return json!([]),
        }
        json!([server])
    }

    /// Does the presented token belong to the running agent of `session`?
    fn http_caller(&self, session: &str, matches: impl Fn(&str) -> bool) -> bool {
        let registry = self.lock();
        let route = registry.sessions.get(session).and_then(|e| e.conn.as_ref()).map(|c| &c.route);
        matches!(route, Some(Route::Http(token)) if matches(token))
    }

    /// `mcp/*` requests of a session that was offered MCP-over-ACP. Returns the
    /// reply to write now, or none when a worker will write it.
    fn on_mcp(&self, id: &str, entry: &Entry, request_id: Value, method: &str, params: Value) -> Option<(String, String)> {
        let conn = entry.conn.as_ref()?;
        let proc_id = conn.proc_id.clone()?;
        let refuse = |code, text: &str| Some((proc_id.clone(), acp::error(&request_id, code, text)));
        if conn.route != Route::Acp {
            return refuse(-32601, "Method not found");
        }
        // Two shapes of the draft: with `mcp/connect` (a connection id), or
        // with the server id on every message.
        let connection = format!("gdc-{}", conn.attempt);
        let ours = params["serverId"] == mcp::SERVER_ID;
        match method {
            "mcp/connect" if ours => {
                Some((proc_id.clone(), acp::result(&request_id, json!({ "connectionId": connection }))))
            }
            "mcp/disconnect" if params["connectionId"] == connection => {
                Some((proc_id.clone(), acp::result(&request_id, json!({}))))
            }
            "mcp/message" => {
                let wrapped = params.get("connectionId").is_none();
                if (wrapped && !ours) || (!wrapped && params["connectionId"] != connection) {
                    return refuse(-32602, "unknown MCP server");
                }
                let (me, caller, attempt) = (self.me.clone(), id.to_string(), conn.attempt);
                thread::spawn(move || {
                    let Some(hub) = me.upgrade() else { return };
                    let method = params["method"].as_str().unwrap_or("");
                    let line = match (mcp::handle(&hub, &caller, method, &params["params"]), wrapped) {
                        (Ok(result), false) => acp::result(&request_id, result),
                        (Ok(result), true) => acp::result(&request_id, json!({ "result": result })),
                        (Err((code, text)), false) => acp::error(&request_id, code, &text),
                        (Err((code, text)), true) => {
                            acp::result(&request_id, json!({ "error": { "code": code, "message": text } }))
                        }
                    };
                    let proc_id = {
                        let registry = hub.lock();
                        let conn = registry.sessions.get(&caller).and_then(|e| e.conn.as_ref());
                        conn.filter(|c| c.attempt == attempt).and_then(|c| c.proc_id.clone())
                    };
                    if let Some(proc_id) = proc_id {
                        let _ = hub.procs.write(&proc_id, &line);
                    }
                });
                None
            }
            _ => refuse(-32602, "unknown MCP server"),
        }
    }

    /// Send a request of this connection and wait for its answer. The reader
    /// thread applies the answer's effects first, so events stay in order.
    fn call(
        &self,
        id: &str,
        attempt: u64,
        kind: Waiting,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Outcome {
        let ended = || json!({ "message": "session ended" });
        let (proc_id, request_id, line, receive): (String, u64, String, Receiver<Outcome>) = {
            let mut registry = self.lock();
            let conn = registry
                .sessions
                .get_mut(id)
                .and_then(|e| e.conn.as_mut())
                .filter(|c| c.attempt == attempt)
                .ok_or_else(ended)?;
            let proc_id = conn.proc_id.clone().ok_or_else(ended)?;
            conn.next_id += 1;
            let request_id = conn.next_id;
            let (send, receive) = channel();
            conn.replaying = matches!(kind, Waiting::Load);
            conn.pending.insert(request_id, Pending { kind, done: Some(send) });
            (proc_id, request_id, acp::request(request_id, method, params), receive)
        };
        self.procs.write(&proc_id, &line).map_err(|e| json!({ "message": e }))?;
        match receive.recv_timeout(timeout) {
            Ok(outcome) => outcome,
            Err(RecvTimeoutError::Disconnected) => Err(ended()),
            Err(RecvTimeoutError::Timeout) => {
                if let Some(conn) = self.lock().sessions.get_mut(id).and_then(|e| e.conn.as_mut()) {
                    conn.pending.remove(&request_id);
                }
                Err(json!({ "message": "timed out" }))
            }
        }
    }

    /// A start that did not work: close the process and say why.
    fn fail(&self, id: &str, attempt: u64, error: &Value) {
        let proc_id = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            if !entry.conn.as_ref().is_some_and(|c| c.attempt == attempt) {
                return;
            }
            let conn = entry.conn.take();
            let extra = if acp::is_auth_error(error) {
                json!({ "reason": "auth", "authMethods": conn.as_ref().map(|c| c.auth_methods.clone()) })
            } else {
                json!({ "reason": "failed", "detail": acp::error_message(error) })
            };
            set_state(self, id, entry, Phase::Error, extra);
            conn.and_then(|c| c.proc_id)
        };
        if let Some(proc_id) = proc_id {
            self.procs.close(&proc_id);
        }
    }

    fn read_only(&self, id: &str, attempt: u64, reason: &str) {
        let proc_id = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            if !entry.conn.as_ref().is_some_and(|c| c.attempt == attempt) {
                return;
            }
            let conn = entry.conn.take();
            set_state(self, id, entry, Phase::Readonly, json!({ "reason": reason }));
            conn.and_then(|c| c.proc_id)
        };
        if let Some(proc_id) = proc_id {
            self.procs.close(&proc_id);
        }
    }

    /// Make room under the process limit: the longest-idle ready session that a
    /// person started and that is not asking for permission. Returns its process.
    fn suspend_idle(&self, registry: &mut Registry, keep: &str) -> Option<String> {
        let id = registry
            .sessions
            .iter()
            .filter(|(id, e)| {
                id.as_str() != keep
                    && e.phase == Phase::Ready
                    && !e.scheduled
                    && e.proc_id().is_some()
                    && e.conn.as_ref().is_some_and(|c| c.permission.is_none())
            })
            .min_by_key(|(_, e)| e.touched)
            .map(|(id, _)| id.clone())?;
        let entry = registry.sessions.get_mut(&id)?;
        let proc_id = entry.conn.take().and_then(|c| c.proc_id);
        set_state(self, &id, entry, Phase::Saved, json!({ "reason": "suspended" }));
        proc_id
    }

    fn on_proc(&self, id: &str, attempt: u64, event: ProcEvent) {
        let reply = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            if !entry.conn.as_ref().is_some_and(|c| c.attempt == attempt) {
                return;
            }
            let reply = match event {
                ProcEvent::Line(line) => self.on_line(id, entry, &line),
                // The app's own notice. Agent stderr is never transcript text.
                ProcEvent::Notice(text) => {
                    update(self, id, entry, json!({ "type": "notice", "text": text }));
                    None
                }
                ProcEvent::Exit(code) => {
                    // Dropping the connection fails its requests.
                    entry.conn = None;
                    match entry.phase {
                        Phase::Readonly | Phase::Error | Phase::Ended => {
                            let phase = entry.phase;
                            set_state(self, id, entry, phase, json!({ "reason": "exit" }));
                        }
                        Phase::Starting => set_state(self, id, entry, Phase::Error, json!({ "reason": "exited" })),
                        _ => set_state(self, id, entry, Phase::Ended, json!({ "reason": "exit", "code": code })),
                    }
                    None
                }
            };
            self.finish_turn(&mut registry, id);
            reply
        };
        // Written outside the lock, so a full pipe cannot stall other sessions.
        if let Some((proc_id, line)) = reply {
            let _ = self.procs.write(&proc_id, &line);
        }
        self.pump_if_waiting(id);
    }

    /// One line from the agent. Returns what to write back, if anything.
    fn on_line(&self, id: &str, entry: &mut Entry, line: &str) -> Option<(String, String)> {
        match acp::parse(line)? {
            acp::Message::Request { id: request_id, method, params } => {
                let proc_id = entry.proc_id()?.to_string();
                if method.starts_with("mcp/") {
                    let params = params.and_then(|p| serde_json::from_str(p.get()).ok()).unwrap_or(Value::Null);
                    return self.on_mcp(id, entry, request_id, &method, params);
                }
                if method != "session/request_permission" {
                    return Some((proc_id, acp::error(&request_id, -32601, "Method not found")));
                }
                let (Some(options), Some(params)) =
                    (acp::permission_options(&request_id, params.as_deref()), params)
                else {
                    return Some((proc_id, acp::error(&request_id, -32602, "invalid permission request")));
                };
                let data = to_raw_value(&json!({ "requestId": request_id, "params": &params })).ok()?;
                entry.conn.as_mut()?.permission = Some(Ask { request_id, options, params });
                publish(self, id, entry, "permission.ask", data);
                None
            }
            acp::Message::Notification { method, params } => {
                let params = params?;
                if method == "session/update" {
                    #[derive(serde::Deserialize)]
                    struct Params {
                        update: Box<RawValue>,
                    }
                    #[derive(Serialize)]
                    struct Data<'a> {
                        r#type: &'a str,
                        update: &'a RawValue,
                        replay: bool,
                    }
                    let params: Params = serde_json::from_str(params.get()).ok()?;
                    let replay = entry.conn.as_ref()?.replaying;
                    if let (false, Some(turn)) = (replay, entry.turn.as_mut()) {
                        turn.collect(params.update.get());
                    }
                    let data = to_raw_value(&Data { r#type: "update", update: &params.update, replay }).ok()?;
                    publish(self, id, entry, "session.update", data);
                    self.config_from_update(id, entry, &params.update);
                } else if method == "_x.ai/session_notification" || method == "x.ai/session_notification" {
                    #[derive(Serialize)]
                    struct Data<'a> {
                        r#type: &'a str,
                        params: &'a RawValue,
                    }
                    let data = to_raw_value(&Data { r#type: "notification", params: &params }).ok()?;
                    publish(self, id, entry, "session.update", data);
                }
                None
            }
            acp::Message::Response { id: request_id, outcome } => {
                let pending = entry.conn.as_mut()?.pending.remove(&request_id)?;
                self.on_response(id, entry, pending.kind, &outcome);
                if let Some(done) = pending.done {
                    let _ = done.send(outcome);
                }
                None
            }
        }
    }

    fn on_response(&self, id: &str, entry: &mut Entry, kind: Waiting, outcome: &Outcome) {
        match kind {
            Waiting::Initialize => {}
            Waiting::Config(change) => self.config_answered(id, entry, &change, outcome),
            Waiting::New => {
                // Anything else is left "starting", and `handshake` reports it.
                let Ok(result) = outcome else { return };
                let Some(acp_id) = new_session(result) else { return };
                entry.acp = Some(acp_id);
                update(self, id, entry, json!({ "type": "continued" }));
                self.config_from_result(id, entry, result);
                set_state(self, id, entry, Phase::Ready, json!({}));
            }
            Waiting::Load => {
                if let Some(conn) = entry.conn.as_mut() {
                    conn.replaying = false;
                }
                if let Ok(result) = outcome {
                    update(self, id, entry, json!({ "type": "loaded" }));
                    self.config_from_result(id, entry, result);
                    set_state(self, id, entry, Phase::Ready, json!({}));
                }
            }
            Waiting::Prompt => {
                if entry.phase == Phase::Ended {
                    return;
                }
                match outcome {
                    Ok(result) => {
                        #[derive(Serialize)]
                        struct Data<'a> {
                            r#type: &'a str,
                            result: &'a RawValue,
                        }
                        if let Ok(data) = to_raw_value(&Data { r#type: "result", result }) {
                            publish(self, id, entry, "session.update", data);
                        }
                        let stop = acp::field(result, "stopReason");
                        if let Some(turn) = entry.turn.as_mut() {
                            turn.stop = Some(stop.clone().unwrap_or(Value::Null));
                        }
                        set_state(self, id, entry, Phase::Ready, json!({ "stopReason": stop }));
                    }
                    Err(error) => self.prompt_failed(id, entry, error),
                }
            }
        }
    }

    fn prompt_failed(&self, id: &str, entry: &mut Entry, error: &Value) {
        if acp::is_auth_error(error) {
            let methods = entry.conn.as_ref().map(|c| c.auth_methods.clone());
            set_state(self, id, entry, Phase::Error, json!({ "reason": "auth", "authMethods": methods }));
        } else {
            let extra = json!({ "reason": "failed", "detail": acp::error_message(error) });
            set_state(self, id, entry, Phase::Ready, extra);
        }
    }

    /// A typed prompt, as the tests send one.
    #[cfg(test)]
    pub fn prompt(&self, id: &str, content: &str) -> Sent {
        self.prompt_from(id, content, false)
    }

    /// Send one prompt, starting or resuming the agent first if needed.
    /// Returns once it is sent; the turn is reported as events. While agent
    /// messages are queued, a prompt for a busy session goes ahead of them.
    /// `chat` marks one the person brought over from the grok.com chat: the
    /// transcript labels it, and the handoff is logged.
    pub fn prompt_from(&self, id: &str, content: &str, chat: bool) -> Sent {
        let sent = self.send_prompt(id, content, chat);
        if chat && sent == Sent::Sent {
            self.note_handoff(id, "session", "sent", content.trim().chars().count());
        }
        sent
    }

    /// Record that the person moved text between this session and the chat.
    pub fn note_handoff(&self, id: &str, to: &str, mode: &str, chars: usize) {
        if let Some(entry) = self.lock().sessions.get_mut(id) {
            publish(self, id, entry, "handoff", raw(json!({ "to": to, "mode": mode, "chars": chars })));
        }
    }

    fn send_prompt(&self, id: &str, content: &str, chat: bool) -> Sent {
        let text = content.trim();
        if text.is_empty() {
            return Sent::No;
        }
        let mode = {
            let mut registry = self.lock();
            let queued = registry.talk.queued(id) > 0;
            let Some(entry) = registry.sessions.get_mut(id) else { return Sent::No };
            if queued && matches!(entry.phase, Phase::Busy | Phase::Starting) && entry.human_next.is_none() {
                entry.human_next = Some((text.into(), chat));
                self.changed(&mut registry);
                return Sent::Sent;
            }
            if matches!(entry.phase, Phase::Readonly | Phase::Busy | Phase::Starting | Phase::Ended) {
                return Sent::No;
            }
            let connect = matches!(entry.phase, Phase::Draft | Phase::Error) || entry.proc_id().is_none();
            connect.then_some(if entry.acp.is_some() { Mode::Load } else { Mode::New })
        };
        if let Some(mode) = mode {
            // With messages waiting, the prompt is held as "next" before the
            // agent starts, so none of them can get in ahead of it.
            let held = {
                let mut registry = self.lock();
                let queued = registry.talk.queued(id) > 0;
                let entry = registry.sessions.get_mut(id).filter(|_| queued);
                entry.map(|e| e.human_next = Some((text.into(), chat))).is_some()
            };
            let started = self.connect(id, mode);
            if held {
                let ready = {
                    let mut registry = self.lock();
                    let entry = registry.sessions.get_mut(id);
                    let ready = entry.as_ref().is_some_and(|e| matches!(e.phase, Phase::Ready | Phase::Busy));
                    if let (false, Some(entry)) = (ready, entry) {
                        entry.human_next = None;
                    }
                    ready
                };
                self.pump_if_waiting(id);
                return match (started, ready) {
                    (false, _) => Sent::Full,
                    (true, true) => Sent::Sent,
                    (true, false) => Sent::No,
                };
            }
            if !started {
                return Sent::Full;
            }
        }
        let (proc_id, line, request_id) = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return Sent::No };
            let Some(started) = self.start_turn(id, entry, text, chat) else { return Sent::No };
            started
        };
        self.write_prompt(id, &proc_id, &line, request_id);
        Sent::Sent
    }

    /// Begin a person's turn on a ready session: what to write, and where.
    fn start_turn(&self, id: &str, entry: &mut Entry, text: &str, chat: bool) -> Option<(String, String, u64)> {
        if entry.phase != Phase::Ready {
            return None;
        }
        let acp_id = entry.acp.clone()?;
        let conn = entry.conn.as_mut()?;
        let proc_id = conn.proc_id.clone()?;
        conn.next_id += 1;
        let request_id = conn.next_id;
        conn.pending.insert(request_id, Pending { kind: Waiting::Prompt, done: None });
        // F-043: text brought from grok.com never turns into file links by itself.
        let blocks = mention::prompt_blocks(text, &entry.cwd, conn.links && !chat);
        let params = json!({ "sessionId": acp_id, "prompt": blocks });
        // A person's prompt starts a new chain, named at its first message.
        entry.turn = Some(messaging::Turn::default());
        let mut shown = json!({ "type": "prompt", "text": text });
        if chat {
            shown["source"] = "chat".into();
        }
        update(self, id, entry, shown);
        set_state(self, id, entry, Phase::Busy, json!({}));
        Some((proc_id, acp::request(request_id, "session/prompt", params), request_id))
    }

    fn write_prompt(&self, id: &str, proc_id: &str, line: &str, request_id: u64) {
        if let Err(reason) = self.procs.write(proc_id, line) {
            {
                let mut registry = self.lock();
                if let Some(entry) = registry.sessions.get_mut(id) {
                    if entry.conn.as_mut().and_then(|c| c.pending.remove(&request_id)).is_some() {
                        self.prompt_failed(id, entry, &json!({ "message": reason }));
                    }
                }
                self.finish_turn(&mut registry, id);
            }
            self.pump_if_waiting(id);
        }
    }

    /// Answer the open permission request with one of its own options.
    pub fn answer(&self, id: &str, request_id: &Value, option_id: &str) {
        let reply = {
            let mut registry = self.lock();
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            let Some(proc_id) = entry.proc_id().map(str::to_string) else { return };
            let Some(conn) = entry.conn.as_mut() else { return };
            let matches = conn
                .permission
                .as_ref()
                .is_some_and(|ask| &ask.request_id == request_id && ask.options.iter().any(|o| o == option_id));
            if !matches {
                return;
            }
            conn.permission = None;
            let data = raw(json!({ "requestId": request_id, "optionId": option_id }));
            publish(self, id, entry, "permission.answered", data);
            let outcome = json!({ "outcome": { "outcome": "selected", "optionId": option_id } });
            (proc_id, acp::result(request_id, outcome))
        };
        let _ = self.procs.write(&reply.0, &reply.1);
    }

    /// Tell the agent an open permission request is cancelled.
    fn cancel_permission(&self, id: &str, entry: &mut Entry) -> Option<String> {
        let ask = entry.conn.as_mut()?.permission.take()?;
        let data = raw(json!({ "requestId": ask.request_id, "optionId": null }));
        publish(self, id, entry, "permission.answered", data);
        Some(acp::result(&ask.request_id, json!({ "outcome": { "outcome": "cancelled" } })))
    }

    /// Stop the turn.
    pub fn cancel(&self, id: &str) {
        let (proc_id, lines) = {
            let mut registry = self.lock();
            // Calls this session is blocked in end with the turn.
            self.drop_sent_by(&mut registry, id, false);
            self.changed(&mut registry);
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            let Some(proc_id) = entry.proc_id().map(str::to_string) else { return };
            let mut lines: Vec<String> = self.cancel_permission(id, entry).into_iter().collect();
            if let Some(acp_id) = &entry.acp {
                lines.push(acp::notification("session/cancel", json!({ "sessionId": acp_id })));
            }
            (proc_id, lines)
        };
        for line in lines {
            let _ = self.procs.write(&proc_id, &line);
        }
    }

    /// End the session: cancel, `session/close`, and stop the process.
    pub fn close(&self, id: &str) {
        let (proc_id, lines) = {
            let mut registry = self.lock();
            self.drop_sent_by(&mut registry, id, true);
            let Some(entry) = registry.sessions.get_mut(id) else { return };
            let proc_id = entry.proc_id().map(str::to_string);
            let busy = entry.phase == Phase::Busy;
            let mut lines: Vec<String> = self.cancel_permission(id, entry).into_iter().collect();
            if let (Some(acp_id), Some(conn)) = (entry.acp.clone(), entry.conn.as_mut()) {
                if busy {
                    lines.push(acp::notification("session/cancel", json!({ "sessionId": acp_id })));
                }
                conn.next_id += 1;
                lines.push(acp::request(conn.next_id, "session/close", json!({ "sessionId": acp_id })));
            }
            entry.conn = None;
            set_state(self, id, entry, Phase::Ended, json!({ "reason": "closed" }));
            self.finish_turn(&mut registry, id);
            self.changed(&mut registry);
            (proc_id, lines)
        };
        if let Some(proc_id) = proc_id {
            for line in lines {
                let _ = self.procs.write(&proc_id, &line);
            }
            self.procs.close(&proc_id);
        }
        self.pump_if_waiting(id);
    }

    /// Forget the session and its log.
    pub fn delete(&self, id: &str) {
        let proc_id = {
            let mut registry = self.lock();
            self.forget(&mut registry, id);
            let proc_id = registry.sessions.remove(id).and_then(|e| e.conn).and_then(|c| c.proc_id);
            self.bus.delete(id);
            self.changed(&mut registry);
            proc_id
        };
        if let Some(proc_id) = proc_id {
            self.procs.close(&proc_id);
        }
    }

    /// Replay the log from `from` and report what is running now.
    pub fn subscribe(&self, only: Option<Vec<String>>, from: u64) -> Subscription {
        let registry = self.lock();
        let only: Option<HashSet<String>> = only.map(|ids| ids.into_iter().collect());
        let (events, seq) = self.bus.replay(only.as_ref(), from);
        let sessions = registry
            .sessions
            .iter()
            .filter(|(id, _)| only.as_ref().is_none_or(|ids| ids.contains(id.as_str())))
            .map(|(id, e)| SessionState {
                session: id.clone(),
                agent: e.agent.clone(),
                cwd: e.cwd.clone(),
                title: e.title.clone(),
                scheduled: e.scheduled,
                state: e.phase,
                proc_id: e.proc_id().map(str::to_string),
                acp_session_id: e.acp.clone(),
                permission: e
                    .conn
                    .as_ref()
                    .and_then(|c| c.permission.as_ref())
                    .map(|a| PermissionState { request_id: a.request_id.clone(), params: a.params.clone() }),
            })
            .collect();
        Subscription { seq, events, sessions }
    }
}
