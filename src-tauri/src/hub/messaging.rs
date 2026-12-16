//! Sessions talking to each other (F-042): chains and the hop limit, the busy
//! queue, first-contact approval, delivery, reply routing and Stop.
//!
//! All of it lives under the registry lock, so a message and the sessions it
//! touches cannot disagree. Nothing here blocks while holding that lock.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::thread;
use std::time::{Duration, Instant};

use super::{acp, log, new_uuid, raw, set_state, Entry, Hub, Mode, Pending, Phase, Registry, Waiting, MAX_LIVE};

pub const DEFAULT_HOPS: u32 = 8;
pub const MAX_HOPS: u32 = 32;
/// What Continue adds to a paused chain.
pub const CONTINUE_HOPS: u32 = 8;
pub const QUEUE_DEPTH: usize = 5;
pub const MAX_CHAINS: usize = 3;
pub const MAX_MESSAGE: usize = 32 * 1024;
pub const APPROVAL_TIMEOUT: Duration = Duration::from_secs(5 * 60);
pub const DEFAULT_WAIT_S: u64 = 600;
const MAX_WAIT_S: u64 = 3600;
const MAX_REPLY: usize = 256 * 1024;
/// Open read requests; sends are already bounded by the queue depth.
const MAX_ASKS: usize = 16;
const STORE: &str = "messaging.json";

const STOPPED: &str = "the user stopped this chain";
const DENIED: &str = "the user denied it";
const NOT_RUNNING: &str = "session not running";

/// Why a message or prompt could not reach a session. One wording for the agent-facing
/// refusal; `src/lib/sessionText.ts` has the matching words for the UI.
fn not_running(slots_full: bool) -> &'static str {
    if slots_full {
        "session not running: all live slots are in use. Close a running session first."
    } else {
        NOT_RUNNING
    }
}
const OFF: &str = "session messaging is turned off in Settings";

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Saved {
    enabled: bool,
    hop_limit: u32,
    /// "Always" grants, as ordered (sender, target) pairs.
    grants: BTreeSet<(String, String)>,
}

impl Default for Saved {
    fn default() -> Self {
        Saved { enabled: true, hop_limit: DEFAULT_HOPS, grants: BTreeSet::new() }
    }
}

/// The turn a session is running. `msg` is set when another session started it.
#[derive(Default)]
pub struct Turn {
    pub chain: Option<String>,
    pub msg: Option<u64>,
    pub reply: String,
    /// Set when the agent answered the prompt.
    pub stop: Option<Value>,
}

impl Turn {
    pub fn collect(&mut self, update: &str) {
        if self.msg.is_none() || self.reply.len() >= MAX_REPLY {
            return;
        }
        let Ok(update) = serde_json::from_str::<Value>(update) else { return };
        if update["sessionUpdate"] == "agent_message_chunk" {
            if let Some(text) = update["content"]["text"].as_str() {
                self.reply.push_str(clip(text, MAX_REPLY - self.reply.len()));
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Asking,
    Paused,
    Queued,
    Delivered,
}

/// What the tool call that sent a message hears back.
enum Progress {
    Queued,
    Delivered,
    Replied(Value),
    Failed(String),
}

struct Msg {
    from: String,
    to: String,
    chain: String,
    text: String,
    stage: Stage,
    /// The sender's tool call is blocked until the reply.
    waiting: bool,
    tell: Sender<Progress>,
}

struct Chain {
    hops: u32,
    limit: u32,
    paused: bool,
    stopped: bool,
    members: BTreeSet<String>,
}

struct AskPerson {
    from: String,
    to: String,
    msg: Option<u64>,
    /// A `read_session` call waiting for the answer.
    read: Option<Sender<bool>>,
}

#[derive(Default)]
pub struct State {
    saved: Saved,
    next: u64,
    msgs: BTreeMap<u64, Msg>,
    chains: BTreeMap<String, Chain>,
    asks: BTreeMap<u64, AskPerson>,
    watchers: Vec<Sender<Value>>,
    last_view: Value,
}

impl State {
    pub fn load(data: &Path) -> Self {
        let mut saved: Saved = std::fs::read(data.join("hub").join(STORE))
            .ok()
            .and_then(|body| serde_json::from_slice(&body).ok())
            .unwrap_or_default();
        saved.hop_limit = saved.hop_limit.clamp(1, MAX_HOPS);
        State { saved, ..State::default() }
    }

    fn save(&self, data: &Path) {
        let hub = data.join("hub");
        if let Ok(body) = serde_json::to_vec(&self.saved) {
            let _ = std::fs::create_dir_all(&hub).and_then(|_| log::replace(&hub.join(STORE), &body));
        }
    }

    fn id(&mut self) -> u64 {
        self.next += 1;
        self.next
    }

    /// Allowed messages for `session` that are waiting their turn.
    fn waiting(&self, session: &str) -> usize {
        self.msgs.values().filter(|m| m.to == session && matches!(m.stage, Stage::Queued | Stage::Paused)).count()
    }

    /// Undelivered messages for `session`, including those not yet allowed.
    pub fn queued(&self, session: &str) -> usize {
        self.msgs.values().filter(|m| m.to == session && m.stage != Stage::Delivered).count()
    }

    fn head(&self, session: &str) -> Option<u64> {
        self.msgs.iter().find(|(_, m)| m.to == session && m.stage == Stage::Queued).map(|(id, _)| *id)
    }

    /// Is `from` (directly or through others) waiting for a reply from `to`?
    fn waits_on(&self, from: &str, to: &str) -> bool {
        let mut seen = HashSet::new();
        let mut next = vec![from.to_string()];
        while let Some(at) = next.pop() {
            for msg in self.msgs.values().filter(|m| m.waiting && m.from == at) {
                if msg.to == to {
                    return true;
                }
                if seen.insert(msg.to.clone()) {
                    next.push(msg.to.clone());
                }
            }
        }
        false
    }
}

/// One plain line of a message for the first-contact bar: about 120 characters, no
/// markdown marks, whitespace collapsed. Text only; the UI renders it as text.
pub(super) fn preview(text: &str) -> String {
    const MAX: usize = 120;
    let head: String = text.chars().take(MAX * 4).collect();
    let bare: Vec<&str> = head.lines().map(|l| l.trim_start_matches(['-', '+', ' ', '\t'])).collect();
    let plain: String = bare
        .join(" ")
        .chars()
        .map(|c| if c.is_control() || matches!(c, '`' | '*' | '_' | '#' | '>' | '~' | '|' | '[' | ']') { ' ' } else { c })
        .collect();
    let line = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let line = line.trim_start_matches(['-', '+', ' ']);
    if line.chars().count() <= MAX {
        return line.to_string();
    }
    let cut: String = line.chars().take(MAX - 1).collect();
    format!("{}…", cut.trim_end())
}

fn clip(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn short_agent(id: &str, full: &str) -> String {
    match id {
        "grok" => "Grok",
        "claude" => "Claude",
        "codex" => "Codex",
        "gemini" => "Gemini",
        "copilot" => "Copilot",
        "cursor" => "Cursor",
        "qwen" => "Qwen",
        "kimi" => "Kimi",
        _ => full,
    }
    .to_string()
}

fn project(cwd: &str) -> String {
    cwd.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().filter(|p| !p.is_empty()).unwrap_or("/").to_string()
}

/// A name that cannot break out of the one-line header.
fn plain(name: &str) -> String {
    clip(&name.chars().filter(|c| !c.is_control() && !matches!(c, '"' | '[' | ']')).collect::<String>(), 80).to_string()
}

fn header(name: &str, from: &str, chain: &str, hop: u32, limit: u32) -> String {
    format!(
        "[Message from \"{name}\" ({from}) via Grok Desktop · chain {chain} · hop {hop}/{limit}. \
         Your final answer this turn goes back to the sender.]"
    )
}

impl Hub {
    // ---- names -------------------------------------------------------------

    /// The user's own names for sessions, from the sidebar.
    fn renames(&self) -> BTreeMap<String, String> {
        let store = std::fs::read(self.data.join("organization.json")).ok();
        let items = store.and_then(|b| serde_json::from_slice::<Value>(&b).ok()).map(|v| v["items"].clone());
        items
            .as_ref()
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|item| Some((item["id"].as_str()?.to_string(), item["customTitle"].as_str()?.to_string())))
            .filter(|(_, name)| !name.trim().is_empty())
            .collect()
    }

    fn name_of(&self, id: &str, entry: &Entry, renames: &BTreeMap<String, String>) -> String {
        match renames.get(id) {
            Some(name) => plain(name.trim()),
            None => plain(&format!(
                "{} · {}",
                short_agent(&entry.agent, &self.procs.agent_name(&entry.agent)),
                project(&entry.cwd)
            )),
        }
    }

    fn who(&self, registry: &Registry, id: &str) -> Value {
        let entry = registry.sessions.get(id);
        let name = entry.map(|e| self.name_of(id, e, &self.renames())).unwrap_or_default();
        // F-081: the agent, so handoff cards can draw its mark.
        match entry {
            Some(e) => json!({ "id": id, "name": name, "agent": e.agent }),
            None => json!({ "id": id, "name": name }),
        }
    }

    /// Running, or saved and able to be loaded.
    fn addressable(entry: &Entry) -> bool {
        match entry.phase {
            Phase::Ready | Phase::Busy | Phase::Starting => true,
            Phase::Saved => entry.acp.is_some(),
            _ => false,
        }
    }

    /// An id, or a name only one session has.
    fn resolve(&self, registry: &Registry, from: &str, to: &str) -> Result<String, String> {
        if let Some(entry) = registry.sessions.get(to) {
            return if to == from || Self::addressable(entry) { Ok(to.into()) } else { Err(NOT_RUNNING.into()) };
        }
        let renames = self.renames();
        let named: Vec<(&String, &Entry)> =
            registry.sessions.iter().filter(|(id, e)| self.name_of(id, e, &renames) == to).collect();
        let reachable: Vec<&String> =
            named.iter().filter(|(id, e)| id.as_str() == from || Self::addressable(e)).map(|(id, _)| *id).collect();
        match reachable.as_slice() {
            [one] => Ok((*one).clone()),
            [] if named.is_empty() => Err(format!("no session is called \"{}\"; use list_sessions", clip(to, 80))),
            [] => Err(NOT_RUNNING.into()),
            _ => Err(format!("more than one session is called \"{}\"; use its id", clip(to, 80))),
        }
    }

    // ---- what the UI sees --------------------------------------------------

    /// Queues, chains and open questions. Tokens and grant pairs are not in it.
    fn view(&self, registry: &Registry) -> Value {
        let state = &registry.talk;
        let renames = if state.asks.is_empty() { BTreeMap::new() } else { self.renames() };
        let who = |id: &str| {
            let name = registry.sessions.get(id).map(|e| self.name_of(id, e, &renames)).unwrap_or_default();
            json!({ "id": id, "name": name })
        };
        let chains: Vec<Value> = state
            .chains
            .iter()
            // Nothing is talking while the first message still waits for a yes.
            .filter(|(id, c)| {
                !c.stopped && (c.hops > 0 || state.msgs.values().any(|m| &m.chain == *id && m.stage != Stage::Asking))
            })
            .map(|(id, c)| {
                json!({ "id": id, "hops": c.hops, "limit": c.limit, "paused": c.paused,
                        "sessions": c.members })
            })
            .collect();
        let mut queued = BTreeMap::new();
        for session in state.msgs.values().map(|m| &m.to) {
            if state.waiting(session) > 0 {
                queued.insert(session.clone(), state.waiting(session));
            }
        }
        let asks: Vec<Value> = state
            .asks
            .iter()
            .map(|(id, a)| {
                let text = a.msg.and_then(|m| state.msgs.get(&m)).map(|m| preview(&m.text));
                json!({ "id": id, "action": if a.read.is_some() { "read" } else { "message" },
                        "from": who(&a.from), "to": who(&a.to), "preview": text })
            })
            .collect();
        let revocable: BTreeSet<&String> = state.saved.grants.iter().flat_map(|(a, b)| [a, b]).collect();
        let next: Vec<&String> =
            registry.sessions.iter().filter(|(_, e)| e.human_next.is_some()).map(|(id, _)| id).collect();
        json!({ "enabled": state.saved.enabled, "hopLimit": state.saved.hop_limit, "chains": chains,
                "queued": queued, "asks": asks, "revocable": revocable, "next": next })
    }

    /// Tell watchers, if anything they can see has changed.
    pub(super) fn changed(&self, registry: &mut Registry) {
        Self::collect_chains(registry);
        let view = self.view(registry);
        let state = &mut registry.talk;
        if view != state.last_view {
            state.last_view = view.clone();
            state.watchers.retain(|w| w.send(view.clone()).is_ok());
        }
    }

    pub fn messaging_state(&self) -> Value {
        let registry = self.lock();
        self.view(&registry)
    }

    pub fn watch_messaging(&self) -> Receiver<Value> {
        let (send, receive) = channel();
        self.lock().talk.watchers.push(send);
        receive
    }

    /// A chain lives while a message of it is pending or a turn belongs to it.
    fn collect_chains(registry: &mut Registry) {
        let Registry { sessions, talk, .. } = registry;
        talk.chains.retain(|id, _| {
            talk.msgs.values().any(|m| &m.chain == id)
                || sessions.values().any(|e| e.turn.as_ref().and_then(|t| t.chain.as_ref()) == Some(id))
        });
    }

    // ---- events ------------------------------------------------------------

    /// One event in one session's log, tagged with its chain.
    fn note(&self, registry: &mut Registry, session: &str, kind: &str, chain: &str, data: Value) {
        if let Some(entry) = registry.sessions.get_mut(session) {
            super::publish_in(self, session, entry, kind, Some(chain), raw(data));
        }
    }

    /// Text that crosses sessions keeps both sides' secrets out of both logs.
    fn share_secrets(registry: &mut Registry, a: &str, b: &str) {
        let mut all: Vec<String> = Vec::new();
        for id in [a, b] {
            if let Some(entry) = registry.sessions.get(id) {
                all.extend(entry.secrets.iter().cloned());
            }
        }
        all.sort();
        all.dedup();
        for id in [a, b] {
            if let Some(entry) = registry.sessions.get_mut(id) {
                entry.secrets = all.clone();
            }
        }
    }

    // ---- sending -----------------------------------------------------------

    /// `send_to_session`. Blocks until there is something to tell the sender.
    pub(super) fn send_message(&self, from: &str, to: &str, text: &str, wait: bool, timeout_s: u64) -> Result<Value, String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("message is empty".into());
        }
        if text.len() > MAX_MESSAGE {
            return Err("message is larger than 32 KB".into());
        }
        let timeout = Duration::from_secs(timeout_s.clamp(1, MAX_WAIT_S));
        let (id, target, hear, pumping) = {
            let mut registry = self.lock();
            if !registry.talk.saved.enabled {
                return Err(OFF.into());
            }
            let target = self.resolve(&registry, from, to)?;
            if target == from {
                return Err("a session cannot message itself".into());
            }
            // Outside a turn there is no chain to count against.
            let turn_chain = match registry.sessions.get(from).and_then(|e| e.turn.as_ref()) {
                Some(turn) => turn.chain.clone(),
                None => return Err("messages can only be sent during your own turn".into()),
            };
            if registry.talk.waits_on(&target, from) {
                let name = self.who(&registry, &target)["name"].as_str().unwrap_or("The target").to_string();
                return Err(format!("{name} is waiting for your reply; finish your turn instead"));
            }
            if registry.talk.queued(&target) >= QUEUE_DEPTH {
                return Err("queue full".into());
            }
            let chain = match turn_chain {
                Some(chain) => chain,
                None => {
                    Self::collect_chains(&mut registry);
                    if registry.talk.chains.len() >= MAX_CHAINS {
                        return Err("too many active chains; try again when one has finished".into());
                    }
                    let chain = format!("chn_{}", new_uuid());
                    let limit = registry.talk.saved.hop_limit;
                    registry.talk.chains.insert(
                        chain.clone(),
                        Chain { hops: 0, limit, paused: false, stopped: false, members: BTreeSet::new() },
                    );
                    if let Some(turn) = registry.sessions.get_mut(from).and_then(|e| e.turn.as_mut()) {
                        turn.chain = Some(chain.clone());
                    }
                    chain
                }
            };
            match registry.talk.chains.get_mut(&chain) {
                Some(c) if !c.stopped => c.members.extend([from.to_string(), target.clone()]),
                _ => return Err(STOPPED.into()),
            }
            let (tell, hear) = channel();
            let id = registry.talk.id();
            let granted = registry.talk.saved.grants.contains(&(from.to_string(), target.clone()));
            registry.talk.msgs.insert(
                id,
                Msg {
                    from: from.into(),
                    to: target.clone(),
                    chain,
                    text: text.into(),
                    stage: Stage::Asking,
                    waiting: wait,
                    tell,
                },
            );
            let pumping = if granted {
                self.admit(&mut registry, id)
            } else {
                self.ask_person(&mut registry, from, &target, Some(id), None);
                false
            };
            self.changed(&mut registry);
            (id, target, hear, pumping)
        };
        if pumping {
            self.pump_later(&target);
        }

        let message_id = format!("msg_{id}");
        let until = Instant::now() + timeout;
        let outcome = loop {
            let left = until.saturating_duration_since(Instant::now());
            match hear.recv_timeout(left) {
                Ok(Progress::Failed(reason)) => break Err(reason),
                Ok(Progress::Replied(reply)) if wait => break Ok(reply),
                Ok(Progress::Queued) if !wait => break Ok(json!({ "messageId": message_id, "status": "queued" })),
                Ok(Progress::Delivered) if !wait => break Ok(json!({ "messageId": message_id, "status": "delivered" })),
                Ok(_) => {}
                Err(_) => break Ok(json!({ "messageId": message_id, "status": "pending" })),
            }
        };
        // Nobody is blocked on it any more; the reply still lands in the log.
        let mut registry = self.lock();
        if let Some(msg) = registry.talk.msgs.get_mut(&id) {
            msg.waiting = false;
        }
        outcome
    }

    /// The person allowed it: queue it, or pause the chain at its limit.
    /// True when the target should be pumped.
    fn admit(&self, registry: &mut Registry, id: u64) -> bool {
        let Some(msg) = registry.talk.msgs.get(&id) else { return false };
        let (from, to, chain_id) = (msg.from.clone(), msg.to.clone(), msg.chain.clone());
        let reserved =
            registry.talk.msgs.values().filter(|m| m.chain == chain_id && m.stage == Stage::Queued).count() as u32;
        let Some(chain) = registry.talk.chains.get_mut(&chain_id) else { return false };
        if chain.hops + reserved >= chain.limit {
            let first = !chain.paused;
            chain.paused = true;
            let data = json!({ "hops": chain.hops, "limit": chain.limit });
            if let Some(msg) = registry.talk.msgs.get_mut(&id) {
                msg.stage = Stage::Paused;
                let _ = msg.tell.send(Progress::Queued);
            }
            if first {
                self.note(registry, &from, "chain.paused", &chain_id, data);
            }
            return false;
        }
        if let Some(msg) = registry.talk.msgs.get_mut(&id) {
            msg.stage = Stage::Queued;
        }
        let idle = registry
            .sessions
            .get(&to)
            .is_some_and(|e| matches!(e.phase, Phase::Ready | Phase::Saved) && e.human_next.is_none())
            && registry.talk.head(&to) == Some(id);
        if !idle {
            let data = json!({ "messageId": format!("msg_{id}"), "from": self.who(registry, &from),
                               "to": self.who(registry, &to), "position": registry.talk.waiting(&to) });
            self.note(registry, &to, "message.queued", &chain_id, data);
            if let Some(msg) = registry.talk.msgs.get(&id) {
                let _ = msg.tell.send(Progress::Queued);
            }
        }
        true
    }

    // ---- delivery ----------------------------------------------------------

    pub(super) fn pump_later(&self, session: &str) {
        let (me, session) = (self.me.clone(), session.to_string());
        thread::spawn(move || {
            if let Some(hub) = me.upgrade() {
                hub.pump(&session);
            }
        });
    }

    /// Give an idle session its next prompt: a person's first, then the queue.
    fn pump(&self, session: &str) {
        loop {
            {
                let mut registry = self.lock();
                let Some(entry) = registry.sessions.get(session) else { return };
                match entry.phase {
                    Phase::Busy | Phase::Starting => return,
                    _ => {}
                }
                let human = entry.human_next.is_some();
                let head = registry.talk.head(session);
                if !human && head.is_none() {
                    return;
                }
                if entry.phase == Phase::Ready && entry.proc_id().is_some() {
                    let line = match registry.sessions.get_mut(session).and_then(|e| e.human_next.take()) {
                        Some((text, chat)) => {
                            registry.sessions.get_mut(session).and_then(|e| self.start_turn(session, e, &text, chat))
                        }
                        None => head.and_then(|id| self.deliver(&mut registry, id)),
                    };
                    self.changed(&mut registry);
                    drop(registry);
                    if let Some((proc_id, line, request_id)) = line {
                        self.write_prompt(session, &proc_id, &line, request_id);
                    }
                    return;
                } else {
                    let live = registry.sessions.values().filter(|e| e.live()).count();
                    let loadable = entry.phase == Phase::Saved && entry.acp.is_some() && live < MAX_LIVE;
                    if !loadable {
                        let full = entry.phase == Phase::Saved && entry.acp.is_some() && live >= MAX_LIVE;
                        self.unreachable(&mut registry, session, full);
                        self.changed(&mut registry);
                        return;
                    }
                }
            }
            self.connect_without_evicting(session, Mode::Load);
            let mut registry = self.lock();
            let phase = registry.sessions.get(session).map(|e| e.phase);
            if !matches!(phase, Some(Phase::Ready | Phase::Busy | Phase::Starting)) {
                self.unreachable(&mut registry, session, false);
                self.changed(&mut registry);
                return;
            }
        }
    }

    fn unreachable(&self, registry: &mut Registry, session: &str, slots_full: bool) {
        let ids: Vec<u64> = registry
            .talk
            .msgs
            .iter()
            .filter(|(_, m)| m.to == session && m.stage != Stage::Delivered)
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            self.refuse(registry, id, not_running(slots_full));
        }
        let lost = registry.sessions.get_mut(session).and_then(|e| e.human_next.take().map(|t| (e, t)));
        if let Some((entry, (text, _))) = lost {
            let notice = json!({ "type": "notice", "text": format!("Your prompt was not sent: {text}") });
            super::update(self, session, entry, notice);
        }
    }

    /// Drop a message and tell the sender. One that never arrived is also noted
    /// as not delivered in the sender's log.
    fn refuse(&self, registry: &mut Registry, id: u64, reason: &str) {
        let Some(msg) = registry.talk.msgs.remove(&id) else { return };
        registry.talk.asks.retain(|_, a| a.msg != Some(id));
        let data = json!({ "messageId": format!("msg_{id}"), "from": self.who(registry, &msg.from),
                           "to": self.who(registry, &msg.to), "reason": reason });
        if msg.stage != Stage::Delivered {
            self.note(registry, &msg.from, "message.denied", &msg.chain, data);
        }
        let _ = msg.tell.send(Progress::Failed(reason.into()));
    }

    /// Send a queued message to its idle target as a prompt.
    fn deliver(&self, registry: &mut Registry, id: u64) -> Option<(String, String, u64)> {
        let msg = registry.talk.msgs.get(&id)?;
        let (from, to, chain_id, text) = (msg.from.clone(), msg.to.clone(), msg.chain.clone(), msg.text.clone());
        let (hop, limit) = {
            let chain = registry.talk.chains.get_mut(&chain_id)?;
            chain.hops += 1;
            (chain.hops, chain.limit)
        };
        Self::share_secrets(registry, &from, &to);
        let sender = self.who(registry, &from);
        let receiver = self.who(registry, &to);
        let name = sender["name"].as_str().unwrap_or("").to_string();
        let message_id = format!("msg_{id}");

        let entry = registry.sessions.get_mut(&to)?;
        let acp_id = entry.acp.clone()?;
        let conn = entry.conn.as_mut()?;
        let proc_id = conn.proc_id.clone()?;
        conn.next_id += 1;
        let request_id = conn.next_id;
        conn.pending.insert(request_id, Pending { kind: Waiting::Prompt, done: None });
        let params = json!({
            "sessionId": acp_id,
            "prompt": [
                { "type": "text", "text": header(&name, &from, &chain_id, hop, limit) },
                { "type": "text", "text": text },
            ],
            "_meta": { "grokDesktop": { "from": from, "chain": chain_id, "hop": hop } },
        });
        entry.turn = Some(Turn { chain: Some(chain_id.clone()), msg: Some(id), ..Turn::default() });
        let shown = json!({ "type": "prompt", "text": text, "from": sender, "hop": hop, "limit": limit,
                            "messageId": message_id });
        super::publish_in(self, &to, entry, "session.update", Some(&chain_id), raw(shown));
        set_state(self, &to, entry, Phase::Busy, json!({}));

        let data = json!({ "messageId": message_id, "from": sender, "to": receiver, "text": text,
                           "hop": hop, "limit": limit });
        self.note(registry, &from, "message.delivered", &chain_id, data.clone());
        self.note(registry, &to, "message.delivered", &chain_id, data);
        self.note(registry, &to, "chain.hop", &chain_id, json!({ "hop": hop, "limit": limit }));
        let msg = registry.talk.msgs.get_mut(&id)?;
        msg.stage = Stage::Delivered;
        let _ = msg.tell.send(Progress::Delivered);
        Some((proc_id, acp::request(request_id, "session/prompt", params), request_id))
    }

    // ---- replies and endings -----------------------------------------------

    /// Start on what is waiting for a session, if it is free to take it.
    pub(super) fn pump_if_waiting(&self, session: &str) {
        let pump = {
            let registry = self.lock();
            let Some(entry) = registry.sessions.get(session) else { return };
            let waiting = entry.human_next.is_some() || registry.talk.head(session).is_some();
            waiting && !matches!(entry.phase, Phase::Busy | Phase::Starting)
        };
        if pump {
            self.pump_later(session);
        }
    }

    /// Route the reply of a turn that has ended. Call it under the same lock as
    /// the change that ended the turn, before anything can start another.
    pub(super) fn finish_turn(&self, registry: &mut Registry, session: &str) {
        let Some(entry) = registry.sessions.get_mut(session) else { return };
        if entry.phase == Phase::Busy {
            return;
        }
        let Some(turn) = entry.turn.take() else { return };
        self.route_reply(registry, session, turn);
        self.changed(registry);
    }

    fn route_reply(&self, registry: &mut Registry, session: &str, turn: Turn) {
        // A call still blocked in a finished turn was abandoned (a cancel).
        let abandoned: Vec<u64> = registry
            .talk
            .msgs
            .iter()
            .filter(|(_, m)| m.from == session && m.waiting && m.stage != Stage::Delivered)
            .map(|(id, _)| *id)
            .collect();
        for id in abandoned {
            self.refuse(registry, id, "your turn ended before it was delivered");
        }
        let Some(id) = turn.msg else { return };
        let Some(msg) = registry.talk.msgs.remove(&id) else { return };
        let Some(stop) = turn.stop else {
            let _ = msg.tell.send(Progress::Failed("the other session ended without answering".into()));
            return;
        };
        Self::share_secrets(registry, &msg.from, session);
        let from = self.who(registry, session);
        let data = json!({ "messageId": format!("msg_{id}"), "from": from, "to": self.who(registry, &msg.from),
                           "reply": turn.reply, "stopReason": stop });
        self.note(registry, &msg.from, "message.replied", &msg.chain, data);
        let _ = msg.tell.send(Progress::Replied(json!({ "reply": turn.reply, "stopReason": stop, "from": from })));
    }

    /// The person cancelled or closed `session`: calls it is blocked in end now.
    pub(super) fn drop_sent_by(&self, registry: &mut Registry, session: &str, all: bool) {
        let ids: Vec<u64> = registry
            .talk
            .msgs
            .iter()
            .filter(|(_, m)| m.from == session && m.stage != Stage::Delivered && (all || m.waiting))
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            self.refuse(registry, id, "cancelled");
        }
        registry.talk.asks.retain(|_, a| a.read.is_none() || a.from != session);
        // A delivered message keeps running, but the caller stops waiting for it.
        for msg in registry.talk.msgs.values_mut().filter(|m| m.from == session && m.waiting) {
            msg.waiting = false;
            let _ = msg.tell.send(Progress::Failed("cancelled".into()));
        }
    }

    /// The session is being deleted.
    pub(super) fn forget(&self, registry: &mut Registry, session: &str) {
        self.drop_sent_by(registry, session, true);
        let ids: Vec<u64> =
            registry.talk.msgs.iter().filter(|(_, m)| m.to == session).map(|(id, _)| *id).collect();
        for id in ids {
            self.refuse(registry, id, "the other session was deleted");
        }
        registry.talk.asks.retain(|_, a| a.from != session && a.to != session);
        let before = registry.talk.saved.grants.len();
        registry.talk.saved.grants.retain(|(a, b)| a != session && b != session);
        if registry.talk.saved.grants.len() != before {
            registry.talk.save(&self.data);
        }
    }

    // ---- approval ----------------------------------------------------------

    fn ask_person(&self, registry: &mut Registry, from: &str, to: &str, msg: Option<u64>, read: Option<Sender<bool>>) {
        let ask = registry.talk.id();
        registry.talk.asks.insert(ask, AskPerson { from: from.into(), to: to.into(), msg, read });
        let (me, wait) = (self.me.clone(), self.approval_timeout);
        thread::spawn(move || {
            thread::sleep(wait);
            if let Some(hub) = me.upgrade() {
                hub.answer_ask(ask, "deny");
            }
        });
    }

    /// The person's answer: "once", "always" or "deny".
    pub fn answer_ask(&self, ask: u64, choice: &str) {
        let mut pump = Vec::new();
        {
            let mut registry = self.lock();
            let Some(open) = registry.talk.asks.get(&ask) else { return };
            let pair = (open.from.clone(), open.to.clone());
            let allow = choice == "once" || choice == "always";
            let mut answered = vec![ask];
            if choice == "always" {
                registry.talk.saved.grants.insert(pair.clone());
                registry.talk.save(&self.data);
                // Everything else this pair is asking is answered too.
                answered = registry
                    .talk
                    .asks
                    .iter()
                    .filter(|(_, a)| a.from == pair.0 && a.to == pair.1)
                    .map(|(id, _)| *id)
                    .collect();
            }
            for id in answered {
                let Some(open) = registry.talk.asks.remove(&id) else { continue };
                if let Some(read) = open.read {
                    let _ = read.send(allow);
                }
                if let Some(msg) = open.msg {
                    if !allow {
                        self.refuse(&mut registry, msg, DENIED);
                    } else if self.admit(&mut registry, msg) {
                        pump.push(open.to);
                    }
                }
            }
            self.changed(&mut registry);
        }
        for session in pump {
            self.pump_later(&session);
        }
    }

    /// Remove every "Always" grant to or from this session.
    pub fn revoke(&self, session: &str) {
        let mut registry = self.lock();
        registry.talk.saved.grants.retain(|(a, b)| a != session && b != session);
        registry.talk.save(&self.data);
        self.changed(&mut registry);
    }

    pub fn set_messaging(&self, enabled: bool, hop_limit: u32) {
        let mut registry = self.lock();
        registry.talk.saved.enabled = enabled;
        registry.talk.saved.hop_limit = hop_limit.clamp(1, MAX_HOPS);
        registry.talk.save(&self.data);
        self.changed(&mut registry);
        drop(registry);
        if !enabled {
            self.stop_all();
        }
    }

    // ---- Stop and Continue ---------------------------------------------------

    /// Cancel every turn of the chain and drop what it has queued.
    pub fn stop_chain(&self, chain: &str) {
        let cancel = {
            let mut registry = self.lock();
            let Some(found) = registry.talk.chains.get_mut(chain) else { return };
            if found.stopped {
                return;
            }
            found.stopped = true;
            let members: Vec<String> = found.members.iter().cloned().collect();
            let ids: Vec<u64> =
                registry.talk.msgs.iter().filter(|(_, m)| m.chain == chain).map(|(id, _)| *id).collect();
            for id in ids {
                self.refuse(&mut registry, id, STOPPED);
            }
            for session in &members {
                self.note(&mut registry, session, "chain.stopped", chain, json!({}));
            }
            let cancel: Vec<String> = registry
                .sessions
                .iter()
                .filter(|(_, e)| e.turn.as_ref().and_then(|t| t.chain.as_deref()) == Some(chain))
                .map(|(id, _)| id.clone())
                .collect();
            self.changed(&mut registry);
            cancel
        };
        for session in cancel {
            self.cancel(&session);
        }
    }

    pub fn stop_all(&self) {
        let (chains, reads) = {
            let registry = self.lock();
            let reads: Vec<u64> =
                registry.talk.asks.iter().filter(|(_, a)| a.read.is_some()).map(|(id, _)| *id).collect();
            (registry.talk.chains.keys().cloned().collect::<Vec<_>>(), reads)
        };
        for chain in chains {
            self.stop_chain(&chain);
        }
        for ask in reads {
            self.answer_ask(ask, "deny");
        }
    }

    pub fn continue_chain(&self, chain: &str) {
        let pump = {
            let mut registry = self.lock();
            let Some(found) = registry.talk.chains.get_mut(chain) else { return };
            if !found.paused || found.stopped {
                return;
            }
            found.paused = false;
            found.limit = found.limit.saturating_add(CONTINUE_HOPS);
            let held: Vec<u64> = registry
                .talk
                .msgs
                .iter()
                .filter(|(_, m)| m.chain == chain && m.stage == Stage::Paused)
                .map(|(id, _)| *id)
                .collect();
            let mut pump = Vec::new();
            for id in held {
                if self.admit(&mut registry, id) {
                    pump.extend(registry.talk.msgs.get(&id).map(|m| m.to.clone()));
                }
            }
            self.changed(&mut registry);
            pump
        };
        for session in pump {
            self.pump_later(&session);
        }
    }

    // ---- reading -----------------------------------------------------------

    /// `list_sessions`: the caller, and every session it could address.
    pub(super) fn list_for(&self, caller: &str) -> Result<Value, String> {
        let registry = self.lock();
        if !registry.talk.saved.enabled {
            return Err(OFF.into());
        }
        let renames = self.renames();
        let mut list: Vec<(String, Value)> = registry
            .sessions
            .iter()
            .filter(|(id, e)| id.as_str() == caller || Self::addressable(e))
            .map(|(id, e)| {
                let state = if registry.talk.waiting(id) > 0 {
                    "queued"
                } else {
                    match e.phase {
                        Phase::Busy | Phase::Starting => "busy",
                        Phase::Ready => "idle",
                        _ => "stopped",
                    }
                };
                let name = self.name_of(id, e, &renames);
                let row = json!({ "id": id, "name": name, "agent": e.agent, "project": project(&e.cwd),
                                  "state": state, "self": id == caller });
                (name, row)
            })
            .collect();
        list.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(Value::Array(list.into_iter().map(|(_, row)| row).collect()))
    }

    /// `read_session`, from the scrubbed log.
    pub(super) fn read_for(&self, caller: &str, session: &str, last: usize) -> Result<Value, String> {
        let (target, wait) = {
            let mut registry = self.lock();
            if !registry.talk.saved.enabled {
                return Err(OFF.into());
            }
            let target = self.resolve(&registry, caller, session)?;
            let granted = target == caller
                || registry.talk.saved.grants.contains(&(caller.to_string(), target.clone()));
            let wait = if granted {
                None
            } else {
                if registry.talk.asks.values().filter(|a| a.read.is_some()).count() >= MAX_ASKS {
                    return Err("too many requests are waiting for the user".into());
                }
                let (send, receive) = channel();
                self.ask_person(&mut registry, caller, &target, None, Some(send));
                self.changed(&mut registry);
                Some(receive)
            };
            (target, wait)
        };
        if let Some(answer) = wait {
            // The ask expires by itself, which answers "no".
            if !answer.recv_timeout(self.approval_timeout + Duration::from_secs(5)).unwrap_or(false) {
                return Err(DENIED.into());
            }
        }
        Ok(json!({ "session": target, "messages": transcript(&self.bus.events_of(&target), last.clamp(1, 100)) }))
    }
}

/// The recent user and agent messages in a log, with tool output trimmed.
fn transcript(events: &[super::Event], last: usize) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let push = |out: &mut Vec<Value>, role: &str, text: &str| match out.last_mut() {
        // Streamed chunks of one answer.
        Some(prev) if role == "agent" && prev["role"] == "agent" => {
            let joined = format!("{}{text}", prev["text"].as_str().unwrap_or(""));
            prev["text"] = clip(&joined, MAX_MESSAGE).into();
        }
        _ => out.push(json!({ "role": role, "text": clip(text, MAX_MESSAGE) })),
    };
    for event in events.iter().filter(|e| e.kind == "session.update") {
        let Ok(data) = serde_json::from_str::<Value>(event.data.get()) else { continue };
        match data["type"].as_str() {
            Some("prompt") => {
                let text = data["text"].as_str().unwrap_or("");
                push(&mut out, "user", text);
                if let (Some(name), Some(prev)) = (data["from"]["name"].as_str(), out.last_mut()) {
                    prev["from"] = name.into();
                }
            }
            Some("update") if data["replay"] != true => {
                let update = &data["update"];
                match update["sessionUpdate"].as_str() {
                    Some("agent_message_chunk") => {
                        push(&mut out, "agent", update["content"]["text"].as_str().unwrap_or(""))
                    }
                    Some("tool_call" | "tool_call_update") => {
                        let output = update["content"][0]["content"]["text"].as_str().unwrap_or("");
                        let title = update["title"].as_str().unwrap_or("");
                        if !title.is_empty() || !output.is_empty() {
                            push(&mut out, "tool", clip(format!("{title}\n{output}").trim(), 500));
                        }
                    }
                    _ => {}
                }
            }
            Some("history") => {
                for block in data["blocks"].as_array().into_iter().flatten() {
                    if let (Some(kind @ ("user" | "agent")), Some(text)) = (block["kind"].as_str(), block["text"].as_str())
                    {
                        push(&mut out, kind, text);
                    }
                }
            }
            _ => {}
        }
    }
    let skip = out.len().saturating_sub(last);
    out.split_off(skip)
}
