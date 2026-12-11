//! The hub against a stand-in agent that speaks a minimal ACP. No real agent
//! is started and nothing is signed in.

use super::*;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Default)]
struct Script {
    load_unsupported: bool,
    load_fails: bool,
    auth_fails: bool,
    asks: bool,
    holds_prompt: bool,
    /// `agentCapabilities.promptCapabilities`.
    prompt_caps: Value,
    /// `agentCapabilities.mcpCapabilities`.
    mcp: Value,
    /// Like `sent`, with the process each line went to.
    routed: Vec<(String, Value)>,
    open_error: Option<String>,
    secrets: Vec<String>,
    /// F-056: extra fields of the `session/new` and `session/load` results.
    session_fields: Value,
    /// The `result` of `session/set_*`.
    set_result: Value,
    opened: Vec<(String, String)>,
    closed: Vec<String>,
    sent: Vec<Value>,
    pipes: HashMap<String, Sender<ProcEvent>>,
}

#[derive(Clone, Default)]
struct Fake(Arc<Mutex<Script>>);

impl Fake {
    fn script(&self) -> std::sync::MutexGuard<'_, Script> {
        self.0.lock().unwrap()
    }

    /// The latest prompt written to this process.
    fn prompt_of(&self, proc_id: &str) -> Option<Value> {
        let script = self.script();
        script.routed.iter().rev().find(|(p, m)| p == proc_id && m["method"] == "session/prompt").map(|(_, m)| m.clone())
    }

    fn add_session_fields(&self, result: &mut Value) {
        let fields = self.script().session_fields.clone();
        if let (Some(result), Value::Object(fields)) = (result.as_object_mut(), fields) {
            result.extend(fields);
        }
    }

    fn methods(&self) -> Vec<String> {
        self.script().sent.iter().filter_map(|m| m["method"].as_str().map(str::to_string)).collect()
    }

    /// Print a line as the agent of `proc_id`.
    fn say(&self, proc_id: &str, value: Value) {
        if let Some(pipe) = self.script().pipes.get(proc_id) {
            let _ = pipe.send(ProcEvent::Line(value.to_string()));
        }
    }

    fn exit(&self, proc_id: &str) {
        if let Some(pipe) = self.script().pipes.remove(proc_id) {
            let _ = pipe.send(ProcEvent::Exit(Some(1)));
        }
    }
}

impl Procs for Fake {
    fn secrets(&self, _agent: &str) -> Vec<String> {
        self.script().secrets.clone()
    }

    fn open(&self, agent: &str, cwd: &str, sink: ProcSink) -> Result<String, String> {
        let mut script = self.script();
        if let Some(error) = &script.open_error {
            return Err(error.clone());
        }
        script.opened.push((agent.into(), cwd.into()));
        let proc_id = format!("proc{}", script.opened.len());
        let (send, receive) = channel();
        script.pipes.insert(proc_id.clone(), send);
        thread::spawn(move || receive.into_iter().for_each(|event| sink(event)));
        Ok(proc_id)
    }

    fn write(&self, proc_id: &str, line: &str) -> Result<(), String> {
        let message: Value = serde_json::from_str(line).unwrap();
        let (load_unsupported, load_fails, auth_fails, asks, holds) = {
            let mut s = self.script();
            if !s.pipes.contains_key(proc_id) {
                return Err("session ended".into());
            }
            s.sent.push(message.clone());
            s.routed.push((proc_id.into(), message.clone()));
            (s.load_unsupported, s.load_fails, s.auth_fails, s.asks, s.holds_prompt)
        };
        let id = message["id"].clone();
        let reply = |result: Value| self.say(proc_id, json!({ "jsonrpc": "2.0", "id": id, "result": result }));
        let refuse = |code: i32, text: &str| {
            self.say(proc_id, json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": text } }))
        };
        let chunk = |kind: &str, text: &str| {
            self.say(
                proc_id,
                json!({ "jsonrpc": "2.0", "method": "session/update",
                        "params": { "update": { "sessionUpdate": kind, "content": { "type": "text", "text": text } } } }),
            )
        };
        match message["method"].as_str() {
            Some("initialize") => reply(json!({ "agentCapabilities": { "loadSession": !load_unsupported,
                                                                       "mcpCapabilities": self.script().mcp.clone(),
                                                                       "promptCapabilities": self.script().prompt_caps.clone() },
                                                "authMethods": [{ "name": "Log in" }] })),
            Some("session/new") if auth_fails => refuse(-32000, "Authentication required"),
            Some("session/new") => {
                let mut result = json!({ "sessionId": format!("acp-{proc_id}") });
                self.add_session_fields(&mut result);
                reply(result)
            }
            Some("session/set_config_option" | "session/set_mode" | "session/set_model") => {
                let result = self.script().set_result.clone();
                reply(if result.is_null() { json!({}) } else { result })
            }
            Some("session/load") if load_fails => refuse(-32603, "gone"),
            Some("session/load") => {
                chunk("agent_message_chunk", "replayed answer");
                let mut result = json!({});
                self.add_session_fields(&mut result);
                reply(result);
            }
            Some("session/prompt") if asks => self.say(
                proc_id,
                json!({ "jsonrpc": "2.0", "id": "ask-1", "method": "session/request_permission",
                        "params": { "toolCall": { "title": "Run" }, "options": [{ "optionId": "yes", "name": "Allow" }] } }),
            ),
            Some("session/prompt") if holds => {}
            // A real agent ends a cancelled turn.
            Some("session/cancel") if holds => {
                if let Some(prompt) = self.prompt_of(proc_id) {
                    self.say(proc_id, json!({ "id": prompt["id"], "result": { "stopReason": "cancelled" } }));
                }
            }
            Some("session/prompt") => {
                chunk("agent_message_chunk", "hello");
                reply(json!({ "stopReason": "end_turn" }));
            }
            _ => {}
        }
        Ok(())
    }

    fn close(&self, proc_id: &str) {
        self.script().closed.push(proc_id.into());
        self.exit(proc_id);
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("gd-f041-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn start(dir: &Path) -> (Arc<Hub>, Fake) {
    let fake = Fake::default();
    (Hub::new(dir.to_path_buf(), "1.0.0".into(), Box::new(fake.clone())), fake)
}

fn state(hub: &Hub, id: &str) -> SessionState {
    hub.subscribe(None, 0).sessions.into_iter().find(|s| s.session == id).expect("session")
}

fn wait_for(what: &str, done: impl Fn() -> bool) {
    let until = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < until, "timed out waiting for {what}");
        thread::sleep(Duration::from_millis(5));
    }
}

fn wait_phase(hub: &Hub, id: &str, phase: Phase) {
    wait_for("phase", || state(hub, id).state == phase);
}

/// `kind` or, for updates, `kind:type`.
fn shape(events: &[Event]) -> Vec<String> {
    events
        .iter()
        .map(|e| {
            let data: Value = serde_json::from_str(e.data.get()).unwrap();
            match e.kind.as_str() {
                "session.update" => format!("update:{}", data["type"].as_str().unwrap()),
                "session.state" => format!("state:{}", data["state"].as_str().unwrap()),
                other => other.into(),
            }
        })
        .collect()
}

fn data(event: &Event) -> Value {
    serde_json::from_str(event.data.get()).unwrap()
}

fn one_turn(hub: &Hub, cwd: &str) -> String {
    let id = hub.create("grok", cwd, "", false).unwrap();
    assert_eq!(hub.prompt(&id, "  hi  "), Sent::Sent);
    wait_phase(hub, &id, Phase::Ready);
    id
}

mod config;
mod mention;
mod talk;

#[test]
fn envelope_parsing_separates_requests_responses_and_notifications() {
    use acp::Message::*;
    match acp::parse(r#"{"id":7,"method":"session/request_permission","params":{}}"#) {
        Some(Request { method, .. }) => assert_eq!(method, "session/request_permission"),
        other => panic!("{other:?}"),
    }
    assert!(matches!(acp::parse(r#"{"method":"session/update","params":{}}"#), Some(Notification { .. })));
    assert!(matches!(acp::parse(r#"{"id":1,"result":{}}"#), Some(Response { id: 1, outcome: Ok(_) })));
    assert!(matches!(acp::parse(r#"{"id":1,"result":null}"#), Some(Response { outcome: Ok(_), .. })));
    assert!(matches!(acp::parse(r#"{"id":2,"error":{"code":-1}}"#), Some(Response { id: 2, outcome: Err(_) })));
    assert!(acp::parse("not json").is_none());
    assert!(acp::parse(r#"{"jsonrpc":"2.0"}"#).is_none());
    // Payloads are forwarded as sent: key order and spacing included.
    let line = r#"{"method":"session/update","params":{"update":{"z":1,  "a":2}}}"#;
    match acp::parse(line) {
        Some(Notification { params: Some(params), .. }) => assert_eq!(params.get(), r#"{"update":{"z":1,  "a":2}}"#),
        other => panic!("{other:?}"),
    }
    assert!(acp::encode(&json!("a\u{2028}b")).contains("\\u2028"));
    assert!(acp::is_auth_error(&json!({ "message": "Please log in: not logged in" })));
    assert!(!acp::is_auth_error(&json!({ "code": -32603, "message": "gone" })));
}

#[test]
fn a_turn_is_published_in_order_with_a_global_seq() {
    let dir = scratch("turn");
    let (hub, fake) = start(&dir);
    let live = hub.bus.subscribe();
    let id = one_turn(&hub, "/work");
    assert!(id.starts_with("ses_") && id.len() == 40, "{id}");
    assert_eq!(fake.script().opened, vec![("grok".to_string(), "/work".to_string())]);
    assert_eq!(fake.methods(), ["initialize", "session/new", "session/prompt"]);
    assert_eq!(fake.script().sent[2]["params"]["prompt"][0]["text"], "hi");

    let seen = hub.subscribe(None, 0);
    assert_eq!(
        shape(&seen.events),
        [
            "session.created", "state:starting", "state:starting", "update:continued", "state:ready",
            "update:prompt", "state:busy", "update:update", "update:result", "state:ready"
        ]
    );
    assert!(seen.events.iter().all(|e| e.v == 1 && e.session == id));
    assert!(seen.events.windows(2).all(|w| w[1].seq > w[0].seq));
    assert_eq!(seen.seq, seen.events.last().unwrap().seq);
    let streamed: Vec<u64> = live.try_iter().map(|e| e.seq).collect();
    assert_eq!(streamed, seen.events.iter().map(|e| e.seq).collect::<Vec<_>>());

    // A second session shares the counter.
    let other = one_turn(&hub, "/work");
    assert_ne!(other, id);
    let all = hub.subscribe(None, 0);
    assert!(all.events.windows(2).all(|w| w[1].seq > w[0].seq));

    // From a number: that one onwards. From past the end: nothing.
    let from = seen.events[4].seq;
    let tail = hub.subscribe(Some(vec![id.clone()]), from);
    assert_eq!(tail.events.first().unwrap().seq, from);
    assert_eq!(tail.events.len(), 6);
    assert_eq!(tail.sessions.len(), 1);
    assert!(hub.subscribe(None, all.seq + 1).events.is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn seq_keeps_rising_across_restarts_even_after_a_delete() {
    let dir = scratch("seq");
    let (hub, _) = start(&dir);
    let id = one_turn(&hub, "/work");
    let last = hub.subscribe(None, 0).seq;
    hub.delete(&id);
    assert!(hub.subscribe(None, 0).events.is_empty());
    assert!(!dir.join("hub/log").join(format!("{id}.jsonl")).exists());
    drop(hub);
    let (hub, _) = start(&dir);
    hub.create("grok", "/work", "", false).unwrap();
    assert!(hub.subscribe(None, 0).events[0].seq > last);
    // Without the mark, the logs still say where to carry on.
    let at = hub.subscribe(None, 0).seq;
    drop(hub);
    fs::remove_file(dir.join("hub/seq")).unwrap();
    let (hub, _) = start(&dir);
    hub.create("grok", "/work", "", false).unwrap();
    assert!(hub.subscribe(None, 0).seq > at);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_held_log_handle_tracks_length_and_keeps_torn_line_safety() {
    let dir = scratch("writer");
    let path = dir.join("held.jsonl");
    fs::write(&path, "torn").unwrap();
    let mut writer = log::Writer::open(&path).unwrap();
    assert!(!writer.append("a", 100).unwrap());
    assert!(!writer.append("b", 100).unwrap());
    assert_eq!(fs::read_to_string(&path).unwrap(), "torn\na\nb\n");
    // Tracked length is 9, plus 96 written, past the cap of 100.
    assert!(writer.append(&"y".repeat(95), 100).unwrap());
    drop(writer);
    log::trim(&path).unwrap();
    let mut again = log::Writer::open(&path).unwrap();
    again.append("c", 1000).unwrap();
    assert!(fs::read_to_string(&path).unwrap().ends_with("c\n"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn the_log_drops_its_oldest_half_past_the_cap() {
    let dir = scratch("cap");
    let path = dir.join("one.jsonl");
    for i in 0..100 {
        log::append(&path, &format!("line-{i:04}"), 200).unwrap();
        assert!(fs::metadata(&path).unwrap().len() <= 200);
    }
    let body = fs::read_to_string(&path).unwrap();
    assert!(body.ends_with("line-0099\n"));
    assert!(body.starts_with("line-"), "only whole lines: {body}");
    assert!(!body.contains("line-0000"));
    // A single line bigger than the cap is kept, as the newest.
    log::append(&path, &"x".repeat(500), 200).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), format!("{}\n", "x".repeat(500)));
    // A line torn by a crash does not take the next one with it.
    fs::write(&path, "torn").unwrap();
    log::append(&path, "next", 200).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "torn\nnext\n");
    assert_eq!(log::MAX_BYTES, 16 * 1024 * 1024);
    assert_eq!(log::file_name("../../etc"), "x.2e2e2f2e2e2f657463.jsonl");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn nothing_secret_reaches_the_log() {
    let dir = scratch("scrub");
    let (hub, fake) = start(&dir);
    fake.script().secrets = vec!["zz-env-value".into()];
    fake.script().holds_prompt = true;
    let id = hub.create("claude", "/work", "", false).unwrap();
    assert_eq!(hub.prompt(&id, "use Bearer abc123"), Sent::Sent);
    for update in [
        json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "key is zz-env-value." } }),
        json!({ "sessionUpdate": "tool_call", "rawInput": { "api_key": "sk-abc123", "path": "/home/x/.grok/auth.json" } }),
        json!({ "sessionUpdate": "tool_call", "rawInput": { "headers": { "Authorization": "abc123" } } }),
        json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "ordinary words" } }),
    ] {
        fake.say("proc1", json!({ "method": "session/update", "params": { "update": update } }));
    }
    wait_for("the last chunk", || {
        fs::read_to_string(dir.join("hub/log").join(format!("{id}.jsonl"))).unwrap().contains("ordinary words")
    });
    let body = fs::read_to_string(dir.join("hub/log").join(format!("{id}.jsonl"))).unwrap();
    for secret in ["abc123", "zz-env-value", "auth.json"] {
        assert!(!body.contains(secret), "{secret} was logged");
    }
    assert!(body.contains(log::REDACTED));

    for text in ["open ~/.grok/auth.json", "access_token=1", "X-API-Key: 1", "Authorization: x", "bearer\nabc"] {
        assert!(log::sensitive(text), "{text}");
    }
    for text in ["model grok-4.7", "the bearer of news.", "bearer", "authorization:  "] {
        assert_eq!(log::sensitive(text), text == "the bearer of news.", "{text}");
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn permission_is_answered_only_with_an_offered_option_and_stop_cancels_it() {
    let dir = scratch("permission");
    let (hub, fake) = start(&dir);
    fake.script().asks = true;
    let id = hub.create("grok", "/work", "", false).unwrap();
    hub.prompt(&id, "run it");
    wait_for("the ask", || state(&hub, &id).permission.is_some());
    let answers = || fake.script().sent.iter().filter(|m| m["id"] == "ask-1").cloned().collect::<Vec<_>>();
    let asked = hub.subscribe(None, 0).events.into_iter().find(|e| e.kind == "permission.ask").unwrap();
    assert_eq!(data(&asked)["requestId"], "ask-1");
    assert_eq!(data(&asked)["params"]["options"][0]["optionId"], "yes");
    hub.answer(&id, &json!("ask-1"), "no-such-option");
    hub.answer(&id, &json!("another"), "yes");
    assert!(answers().is_empty());
    hub.answer(&id, &json!("ask-1"), "yes");
    assert_eq!(answers()[0]["result"], json!({ "outcome": { "outcome": "selected", "optionId": "yes" } }));
    assert!(state(&hub, &id).permission.is_none());

    // Other requests are refused, and so is a permission request with nothing to pick.
    fake.say("proc1", json!({ "id": 90, "method": "fs/read_text_file", "params": {} }));
    fake.say("proc1", json!({ "id": 91, "method": "session/request_permission", "params": { "options": [] } }));
    let code = |id: i64| fake.script().sent.iter().find(|m| m["id"] == id && m["error"].is_object()).map(|m| m["error"]["code"].clone());
    wait_for("refusals", || code(91).is_some());
    assert_eq!(code(90), Some(json!(-32601)));
    assert_eq!(code(91), Some(json!(-32602)));

    fake.say("proc1", json!({ "id": "ask-2", "method": "session/request_permission",
                              "params": { "options": [{ "optionId": "yes", "name": "Allow" }] } }));
    wait_for("the second ask", || state(&hub, &id).permission.is_some());
    hub.cancel(&id);
    let sent = fake.script().sent.clone();
    assert_eq!(sent[sent.len() - 2]["result"]["outcome"]["outcome"], "cancelled");
    assert_eq!(sent[sent.len() - 1]["method"], "session/cancel");
    let answered = hub.subscribe(None, 0).events.into_iter().filter(|e| e.kind == "permission.answered").collect::<Vec<_>>();
    assert_eq!(data(&answered[1])["optionId"], Value::Null);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_fourth_session_suspends_the_longest_idle_and_schedules_never_do() {
    let dir = scratch("live");
    let (hub, fake) = start(&dir);
    let ids: Vec<String> = (0..4).map(|_| one_turn(&hub, "/work")).collect();
    assert_eq!(fake.script().closed, ["proc1"]);
    assert_eq!(state(&hub, &ids[0]).state, Phase::Saved);
    assert_eq!(hub.create("grok", "/work", "Scheduled: x", true), Err("too many active".to_string()));

    // With every slot busy or asking, nothing is suspended.
    fake.script().holds_prompt = true;
    for id in &ids[1..] {
        assert_eq!(hub.prompt(id, "long"), Sent::Sent);
    }
    assert_eq!(hub.prompt(&ids[0], "again"), Sent::Full);
    assert_eq!(state(&hub, &ids[0]).state, Phase::Saved);
    assert_eq!(hub.prompt(&ids[1], "while busy"), Sent::No);
    let last = hub.subscribe(Some(vec![ids[0].clone()]), 0).events.pop().unwrap();
    assert_eq!(data(&last)["reason"], "full");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_saved_session_resumes_with_session_load_after_a_restart() {
    let dir = scratch("resume");
    let (hub, _) = start(&dir);
    let id = one_turn(&hub, "/work");
    drop(hub);
    save(&dir, json!([{ "id": id, "agentId": "grok", "cwd": "/work", "acpSessionId": "acp-proc1" }]));

    let (hub, fake) = start(&dir);
    assert_eq!(state(&hub, &id).state, Phase::Saved);
    hub.open(&id, false);
    assert_eq!(state(&hub, &id).state, Phase::Ready);
    assert_eq!(fake.methods(), ["initialize", "session/load"]);
    assert_eq!(fake.script().sent[1]["params"]["sessionId"], "acp-proc1");
    let events = hub.subscribe(None, 0).events;
    let replayed = events.iter().rev().find(|e| shape(std::slice::from_ref(e))[0] == "update:update").unwrap();
    assert_eq!(data(replayed)["replay"], true);
    assert!(shape(&events).ends_with(&["update:update".into(), "update:loaded".into(), "state:ready".into()]));
    // Opening a running session starts nothing.
    hub.open(&id, false);
    assert_eq!(fake.script().opened.len(), 1);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn load_falls_back_to_read_only_and_continue_starts_a_new_agent_session() {
    for (unsupported, reason) in [(true, "unsupported"), (false, "loadFailed")] {
        let dir = scratch(reason);
        save(&dir, json!([{ "id": "old-1", "cwd": "/work", "acpSessionId": "acp-old" }]));
        let (hub, fake) = start(&dir);
        fake.script().load_unsupported = unsupported;
        fake.script().load_fails = !unsupported;
        hub.open("old-1", false);
        assert_eq!(state(&hub, "old-1").state, Phase::Readonly);
        assert_eq!(fake.script().closed, ["proc1"]);
        assert_eq!(hub.prompt("old-1", "hi"), Sent::No);
        let last = hub.subscribe(None, 0).events.pop().unwrap();
        assert_eq!(data(&last)["reason"], reason);
        hub.open("old-1", true);
        assert_eq!(state(&hub, "old-1").state, Phase::Ready);
        assert_eq!(state(&hub, "old-1").acp_session_id.as_deref(), Some("acp-proc2"));
        let _ = fs::remove_dir_all(&dir);
    }
}

#[test]
fn failures_end_in_error_and_an_exit_ends_the_session() {
    let dir = scratch("fail");
    let (hub, fake) = start(&dir);
    let reason = |hub: &Hub, id: &str| data(&hub.subscribe(Some(vec![id.into()]), 0).events.pop().unwrap());

    fake.script().open_error = Some("Kimi Code is not installed.".into());
    let id = hub.create("kimi", "/work", "", false).unwrap();
    assert_eq!(hub.prompt(&id, "hi"), Sent::No);
    assert_eq!(state(&hub, &id).state, Phase::Error);
    assert_eq!(reason(&hub, &id)["detail"], "Kimi Code is not installed.");

    fake.script().open_error = None;
    fake.script().auth_fails = true;
    let id = hub.create("codex", "/work", "", false).unwrap();
    assert_eq!(hub.prompt(&id, "hi"), Sent::No);
    assert_eq!(reason(&hub, &id)["reason"], "auth");
    assert_eq!(reason(&hub, &id)["authMethods"][0]["name"], "Log in");
    assert_eq!(fake.script().closed, ["proc1"]);

    fake.script().auth_fails = false;
    let id = one_turn(&hub, "/work");
    fake.exit("proc2");
    wait_phase(&hub, &id, Phase::Ended);
    assert_eq!(hub.subscribe(Some(vec![id.clone()]), 0).events.pop().unwrap().kind, "session.ended");
    assert!(state(&hub, &id).proc_id.is_none());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn close_cancels_closes_the_agent_session_and_stops_the_process() {
    let dir = scratch("close");
    let (hub, fake) = start(&dir);
    fake.script().holds_prompt = true;
    let id = hub.create("grok", "/work", "", false).unwrap();
    hub.prompt(&id, "long");
    hub.close(&id);
    assert_eq!(fake.methods()[3..], ["session/cancel".to_string(), "session/close".to_string()]);
    assert_eq!(fake.script().closed, ["proc1"]);
    assert_eq!(state(&hub, &id).state, Phase::Ended);
    let _ = fs::remove_dir_all(&dir);
}

fn save(dir: &Path, sessions: Value) {
    let body = json!({ "version": 1, "activeId": null, "sessions": sessions }).to_string();
    fs::write(crate::terminal::store_path(dir), body).unwrap();
}

#[test]
fn stored_transcripts_move_to_the_log_and_ids_are_kept() {
    let dir = scratch("migrate");
    let blocks = json!([
        { "key": "u2", "kind": "user", "text": "where is api_key read?" },
        { "key": "stderr", "kind": "status", "text": "ERROR" },
        { "key": "b3", "kind": "agent", "text": "uses zz-env-value" },
    ]);
    let id = "0b6c1f0e-1111-4222-8333-944455556666";
    let stored = json!([{ "id": id, "cwd": "/w", "title": "Kept", "keys": 3, "blocks": blocks.clone() },
                        { "id": "empty", "cwd": "/w", "blocks": [] }]);
    save(&dir, stored.clone());
    let (hub, fake) = start(&dir);
    fake.script().secrets = vec!["zz-env-value".into()];

    let body: Value = serde_json::from_str(&hub.load_store().unwrap()).unwrap();
    assert_eq!(body["sessions"][0]["id"], id);
    assert_eq!(body["sessions"][0]["title"], "Kept");
    assert!(body["sessions"][0].get("blocks").is_none());
    assert!(!fs::read_to_string(crate::terminal::store_path(&dir)).unwrap().contains("blocks"));
    let events = hub.subscribe(None, 0).events;
    assert_eq!(shape(&events), ["update:history"]);
    let history = data(&events[0]);
    assert_eq!(history["keys"], 3);
    // The user's words are history, not a new leak; a passthrough value never goes in.
    assert_eq!(history["blocks"][0]["text"], "where is api_key read?");
    assert_eq!(history["blocks"][1]["text"], log::REDACTED);
    assert_eq!(history["blocks"].as_array().unwrap().len(), 2);

    // Stopped between the log write and the store rewrite: no doubling.
    save(&dir, stored);
    hub.load_store().unwrap();
    assert_eq!(shape(&hub.subscribe(None, 0).events), ["update:history"]);
    // Read again with nothing to move: the file is left alone.
    let before = fs::read_to_string(crate::terminal::store_path(&dir)).unwrap();
    assert_eq!(hub.load_store().unwrap(), before);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_store_that_cannot_be_moved_is_left_as_it_was() {
    let dir = scratch("migrate-fail");
    save(&dir, json!([{ "id": "a", "cwd": "/w", "blocks": [{ "key": "u2", "kind": "user", "text": "x" }] }]));
    let before = fs::read_to_string(crate::terminal::store_path(&dir)).unwrap();
    // A file where the log folder belongs.
    fs::write(dir.join("hub"), b"in the way").unwrap();
    let (hub, _) = start(&dir);
    assert!(hub.load_store().is_err());
    assert_eq!(fs::read_to_string(crate::terminal::store_path(&dir)).unwrap(), before);
    let _ = fs::remove_dir_all(&dir);
}

/// The real supervisor and a stub program, so the spawn path and the pipes are covered.
#[cfg(unix)]
#[test]
fn a_real_stub_process_runs_a_turn_and_is_stopped() {
    use crate::agents::{Launch, Prepared};
    use crate::terminal::Supervisor;

    struct Stub {
        script: PathBuf,
        logs: PathBuf,
        supervisor: Arc<Supervisor>,
    }
    impl Procs for Stub {
        fn secrets(&self, _: &str) -> Vec<String> {
            Vec::new()
        }
        fn open(&self, _: &str, cwd: &str, sink: ProcSink) -> Result<String, String> {
            let program = PathBuf::from("/bin/sh");
            let prepared = Prepared {
                name: "stub".into(),
                launch: Launch {
                    found: program.clone(),
                    program,
                    args: vec![self.script.to_string_lossy().into_owned()],
                },
                env: Default::default(),
                env_passthrough: Vec::new(),
            };
            self.supervisor.open(&prepared, Path::new(cwd), Some(self.logs.clone()), sink)
        }
        fn write(&self, id: &str, line: &str) -> Result<(), String> {
            self.supervisor.write(id, line)
        }
        fn close(&self, id: &str) {
            self.supervisor.close(id)
        }
    }

    let dir = scratch("stub");
    let script = dir.join("agent.sh");
    fs::write(
        &script,
        r#"echo "ERROR stub stderr" >&2
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"initialize"'*) echo "{\"id\":$id,\"result\":{\"agentCapabilities\":{}}}" ;;
    *'"method":"session/new"'*) echo "{\"id\":$id,\"result\":{\"sessionId\":\"stub-1\"}}" ;;
    *'"method":"session/prompt"'*)
      echo '{"method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"from the stub"}}}}'
      echo "{\"id\":$id,\"result\":{\"stopReason\":\"end_turn\"}}" ;;
  esac
done
"#,
    )
    .unwrap();
    let supervisor = Arc::new(Supervisor::default());
    let procs = Stub { script, logs: dir.clone(), supervisor };
    let hub = Hub::new(dir.clone(), "1.0.0".into(), Box::new(procs));
    let id = one_turn(&hub, &dir.to_string_lossy());
    assert!(hub.subscribe(None, 0).events.iter().any(|e| e.data.get().contains("from the stub")));
    wait_for("stderr in the debug log", || {
        fs::read_to_string(dir.join(crate::terminal::LOG_NAME)).is_ok_and(|log| log.contains("stub stderr"))
    });
    assert!(!hub.subscribe(None, 0).events.iter().any(|e| e.data.get().contains("stub stderr")));
    hub.close(&id);
    assert_eq!(state(&hub, &id).state, Phase::Ended);
    let _ = fs::remove_dir_all(&dir);
}
