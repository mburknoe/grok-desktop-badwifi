//! Sessions talking to each other (F-042), against the stand-in agent. Tool
//! calls arrive as the agent would send them: MCP-over-ACP on its own pipe.

use super::super::messaging::{self, MAX_MESSAGE};
use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicU64, Ordering};

static CALLS: AtomicU64 = AtomicU64::new(1000);

struct Two {
    dir: PathBuf,
    hub: Arc<Hub>,
    fake: Fake,
}

struct Peer {
    id: String,
    proc: String,
}

fn setup(name: &str, approval: Duration) -> Two {
    let dir = scratch(&format!("talk-{name}"));
    let fake = Fake::default();
    fake.script().mcp = json!({ "acp": true });
    fake.script().holds_prompt = true;
    let hub = Hub::with_timeout(dir.clone(), "1.0.0".into(), Box::new(fake.clone()), approval);
    Two { dir, hub, fake }
}

fn two(name: &str) -> (Two, Peer, Peer) {
    let t = setup(name, messaging::APPROVAL_TIMEOUT);
    let a = t.ready("grok", "/work/api-repo");
    let b = t.ready("claude", "/work/web-repo");
    (t, a, b)
}

impl Drop for Two {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

impl Two {
    /// A session whose agent is running and idle.
    fn ready(&self, agent: &str, cwd: &str) -> Peer {
        let id = self.hub.create(agent, cwd, "", false).unwrap();
        assert_eq!(self.hub.prompt(&id, "start"), Sent::Sent);
        let proc = state(&self.hub, &id).proc_id.unwrap();
        let peer = Peer { id, proc };
        self.finish(&peer, "ready");
        peer
    }

    fn prompts(&self, peer: &Peer) -> Vec<Value> {
        let script = self.fake.script();
        let mine = |(p, m): &&(String, Value)| p == &peer.proc && m["method"] == "session/prompt";
        script.routed.iter().filter(mine).map(|(_, m)| m.clone()).collect()
    }

    /// A person's turn, left running.
    fn busy(&self, peer: &Peer) {
        assert_eq!(self.hub.prompt(&peer.id, "work"), Sent::Sent);
        wait_phase(&self.hub, &peer.id, Phase::Busy);
    }

    /// The agent answers its running turn.
    fn finish(&self, peer: &Peer, text: &str) {
        let prompt = self.fake.prompt_of(&peer.proc).expect("a prompt");
        self.fake.say(&peer.proc, json!({ "method": "session/update", "params": { "update":
            { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": text } } } }));
        self.fake.say(&peer.proc, json!({ "id": prompt["id"], "result": { "stopReason": "end_turn" } }));
        wait_for("the turn to end", || {
            let now = self.fake.prompt_of(&peer.proc).unwrap();
            now["id"] != prompt["id"] || state(&self.hub, &peer.id).state != Phase::Busy
        });
    }

    /// Wait for `peer` to be given its `n`th prompt.
    fn delivered(&self, peer: &Peer, n: usize) -> Value {
        wait_for("a delivery", || self.prompts(peer).len() >= n);
        self.prompts(peer)[n - 1].clone()
    }

    fn tool(&self, peer: &Peer, name: &str, arguments: Value) -> u64 {
        let id = CALLS.fetch_add(1, Ordering::Relaxed);
        self.fake.say(&peer.proc, json!({ "id": id, "method": "mcp/message", "params": {
            "serverId": "gd-hub", "requestId": format!("r{id}"), "method": "tools/call",
            "params": { "name": name, "arguments": arguments } } }));
        id
    }

    fn send(&self, from: &Peer, to: &Peer, text: &str) -> u64 {
        self.tool(from, "send_to_session", json!({ "to": to.id, "message": text }))
    }

    fn reply_to(&self, id: u64) -> Option<Value> {
        let script = self.fake.script();
        script.sent.iter().find(|m| m["id"] == id && m.get("method").is_none()).cloned()
    }

    /// The tool result: (is an error, its text).
    fn result(&self, id: u64) -> (bool, String) {
        wait_for("a tool result", || self.reply_to(id).is_some());
        let result = self.reply_to(id).unwrap()["result"]["result"].clone();
        (result["isError"] == true, result["content"][0]["text"].as_str().unwrap().to_string())
    }

    fn ok(&self, id: u64) -> Value {
        let (failed, text) = self.result(id);
        assert!(!failed, "{text}");
        serde_json::from_str(&text).unwrap()
    }

    fn refused(&self, id: u64) -> String {
        let (failed, text) = self.result(id);
        assert!(failed, "{text}");
        text
    }

    fn view(&self) -> Value {
        self.hub.messaging_state()
    }

    fn asks(&self) -> Vec<Value> {
        self.view()["asks"].as_array().unwrap().clone()
    }

    /// Answer the next question put to the person.
    fn answer(&self, choice: &str) -> Value {
        wait_for("an ask", || !self.asks().is_empty());
        let ask = self.asks()[0].clone();
        self.hub.answer_ask(ask["id"].as_u64().unwrap(), choice);
        ask
    }

    fn chain(&self) -> Value {
        self.view()["chains"][0].clone()
    }

    fn events(&self, session: &str) -> Vec<Event> {
        self.hub.subscribe(Some(vec![session.into()]), 0).events
    }

    fn kinds(&self, session: &str) -> Vec<String> {
        let wanted = |e: &Event| e.kind.starts_with("message.") || e.kind.starts_with("chain.");
        self.events(session).iter().filter(|e| wanted(e)).map(|e| e.kind.clone()).collect()
    }

    /// Does the server hear nothing for a moment?
    fn silent(&self, id: u64) -> bool {
        thread::sleep(Duration::from_millis(60));
        self.reply_to(id).is_none()
    }
}

#[test]
fn the_server_is_offered_over_the_best_transport_and_lists_three_tools() {
    for (caps, kind) in [(json!({ "acp": true, "http": true }), "acp"), (json!({ "http": true }), "http"), (json!({}), "")] {
        let t = setup(&format!("offer{kind}"), messaging::APPROVAL_TIMEOUT);
        t.fake.script().mcp = caps;
        let peer = t.ready("grok", "/work");
        let new = t.fake.script().sent.iter().find(|m| m["method"] == "session/new").cloned().unwrap();
        let server = new["params"]["mcpServers"][0].clone();
        assert_eq!(server["name"], "grok-desktop");
        match kind {
            "acp" => assert_eq!(server, json!({ "type": "acp", "name": "grok-desktop", "serverId": "gd-hub" })),
            "http" => {
                let url = server["url"].as_str().unwrap();
                assert!(url.starts_with("http://127.0.0.1:") && url.ends_with(&format!("/mcp/{}", peer.id)), "{url}");
                assert!(server["headers"][0]["value"].as_str().unwrap().starts_with("Bearer "));
            }
            _ => {
                assert_eq!(server["args"][0], "--mcp-shim");
                assert_eq!(server["env"][0]["name"], "GROK_DESKTOP_MCP_TOKEN");
                let token = server["env"][0]["value"].as_str().unwrap();
                assert!(token.len() == 64 && !server["args"].to_string().contains(token));
            }
        }
    }

    let (t, a, _) = two("tools");
    let call = |method: &str, params: Value| {
        let id = CALLS.fetch_add(1, Ordering::Relaxed);
        t.fake.say(&a.proc, json!({ "id": id, "method": method, "params": params }));
        wait_for("an answer", || t.reply_to(id).is_some());
        t.reply_to(id).unwrap()
    };
    let message = |inner: &str| call("mcp/message", json!({ "serverId": "gd-hub", "requestId": "1", "method": inner }));
    let listed = message("tools/list")["result"]["result"]["tools"].clone();
    let names: Vec<&str> = listed.as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["list_sessions", "send_to_session", "read_session"]);
    assert_eq!(listed[1]["inputSchema"]["required"], json!(["to", "message"]));
    assert_eq!(listed[2]["inputSchema"]["required"], json!(["session"]));
    assert_eq!(message("resources/list")["result"]["error"]["code"], -32601);

    // A wrong server id or connection id is refused.
    let wrong = call("mcp/message", json!({ "serverId": "other", "method": "tools/list" }));
    assert_eq!(wrong["error"]["code"], -32602);
    assert_eq!(call("mcp/message", json!({ "method": "tools/list" }))["error"]["code"], -32602);
    assert_eq!(call("mcp/connect", json!({ "serverId": "other" }))["error"]["code"], -32602);
    // The older draft: connect, then the answer is the MCP result itself.
    let connection = call("mcp/connect", json!({ "serverId": "gd-hub" }))["result"]["connectionId"].clone();
    let old = call("mcp/message", json!({ "connectionId": connection, "method": "tools/list" }));
    assert_eq!(old["result"]["tools"].as_array().unwrap().len(), 3);
    let forged = call("mcp/message", json!({ "connectionId": "gdc-999", "method": "tools/list" }));
    assert_eq!(forged["error"]["code"], -32602);
    assert!(call("mcp/disconnect", json!({ "connectionId": connection }))["result"].is_object());
}

#[test]
fn an_agent_not_offered_mcp_over_acp_cannot_use_it() {
    let t = setup("noacp", messaging::APPROVAL_TIMEOUT);
    t.fake.script().mcp = json!({ "http": true });
    let a = t.ready("grok", "/work");
    t.fake.say(&a.proc, json!({ "id": 5, "method": "mcp/message", "params": { "serverId": "gd-hub", "method": "tools/list" } }));
    wait_for("a refusal", || t.reply_to(5).is_some());
    assert_eq!(t.reply_to(5).unwrap()["error"]["code"], -32601);
}

#[test]
fn a_lists_and_messages_b_after_approval_and_the_reply_comes_back() {
    let (t, a, b) = two("roundtrip");
    t.busy(&a);
    let list = t.ok(t.tool(&a, "list_sessions", json!({})));
    let row = |id: &str| list.as_array().unwrap().iter().find(|s| s["id"] == id).unwrap().clone();
    assert_eq!(row(&a.id)["self"], true);
    assert_eq!(row(&a.id)["state"], "busy");
    assert_eq!(
        row(&b.id),
        json!({ "id": b.id, "name": "Claude · web-repo", "agent": "claude", "project": "web-repo",
                "state": "idle", "self": false })
    );

    let call = t.tool(&a, "send_to_session", json!({ "to": "Claude · web-repo", "message": "  which port?  " }));
    wait_for("the ask", || !t.asks().is_empty());
    // Until it is allowed, nothing is queued and nothing is talking.
    assert_eq!((t.view()["queued"].clone(), t.view()["chains"].clone()), (json!({}), json!([])));
    let ask = t.answer("once");
    assert_eq!(ask["action"], "message");
    assert_eq!(ask["preview"], "which port?");
    assert_eq!(ask["from"], json!({ "id": a.id, "name": "Grok · api-repo" }));
    assert_eq!(ask["to"]["id"], b.id);

    let prompt = t.delivered(&b, 2);
    let blocks = &prompt["params"]["prompt"];
    let chain = prompt["params"]["_meta"]["grokDesktop"]["chain"].as_str().unwrap().to_string();
    assert!(chain.starts_with("chn_"));
    assert_eq!(
        blocks[0]["text"],
        format!(
            "[Message from \"Grok · api-repo\" ({}) via Grok Desktop · chain {chain} · hop 1/8. \
             Your final answer this turn goes back to the sender.]",
            a.id
        )
    );
    assert_eq!(blocks[1]["text"], "which port?");
    assert_eq!(prompt["params"]["_meta"]["grokDesktop"], json!({ "from": a.id, "chain": chain, "hop": 1 }));
    assert_eq!(t.chain()["sessions"].as_array().unwrap().len(), 2);
    assert!(t.silent(call), "the call waits for the answer");

    t.finish(&b, "Port 8765.");
    let reply = t.ok(call);
    assert_eq!(reply["reply"], "Port 8765.");
    assert_eq!(reply["stopReason"], "end_turn");
    assert_eq!(reply["from"], json!({ "id": b.id, "name": "Claude · web-repo", "agent": "claude" }));

    // Both logs carry the events, tagged with the chain.
    assert_eq!(t.kinds(&b.id), ["message.delivered", "chain.hop"]);
    assert_eq!(t.kinds(&a.id), ["message.delivered", "message.replied"]);
    assert!(t.events(&b.id).iter().filter(|e| e.kind == "chain.hop").all(|e| e.chain.as_deref() == Some(&chain)));
    let shown = t.events(&b.id).into_iter().map(|e| data(&e)).find(|d| d["from"].is_object() && d["type"] == "prompt");
    assert_eq!(shown.unwrap()["from"]["name"], "Grok · api-repo");

    // "Once" was once.
    let again = t.send(&a, &b, "and again?");
    t.answer("deny");
    assert_eq!(t.refused(again), "the user denied it");
    assert!(t.kinds(&a.id).ends_with(&["message.denied".to_string()]));
    t.finish(&a, "done");
    assert!(t.view()["chains"].as_array().unwrap().is_empty());
}

#[test]
fn always_is_stored_per_ordered_pair_survives_a_restart_and_can_be_revoked() {
    let (t, a, b) = two("always");
    t.busy(&a);
    let call = t.send(&a, &b, "one");
    t.answer("always");
    t.delivered(&b, 2);
    t.finish(&b, "ok");
    t.ok(call);
    let call = t.send(&a, &b, "two");
    t.delivered(&b, 3);
    assert!(t.asks().is_empty(), "no second question");
    // The other direction is a different pair.
    t.finish(&b, "ok");
    t.ok(call);
    t.finish(&a, "done");
    t.busy(&b);
    let back = t.send(&b, &a, "hi");
    assert_eq!(t.answer("deny")["from"]["id"], b.id);
    t.refused(back);

    let saved = fs::read_to_string(t.dir.join("hub/messaging.json")).unwrap();
    assert!(saved.contains(&a.id));
    let view = t.view().to_string();
    assert!(!view.contains("grants"));
    assert_eq!(t.view()["revocable"].as_array().unwrap().len(), 2);
    let reopened = Hub::new(t.dir.clone(), "1.0.0".into(), Box::new(Fake::default()));
    assert!(reopened.messaging_state()["revocable"].as_array().unwrap().contains(&json!(a.id)));

    t.hub.revoke(&b.id);
    assert!(t.view()["revocable"].as_array().unwrap().is_empty());
    t.finish(&b, "done");
    t.busy(&a);
    let call = t.send(&a, &b, "three");
    t.answer("deny");
    t.refused(call);
}

#[test]
fn an_unanswered_ask_is_denied_after_the_timeout() {
    let t = setup("timeout", Duration::from_millis(80));
    let a = t.ready("grok", "/work/a");
    let b = t.ready("claude", "/work/b");
    t.busy(&a);
    let send = t.send(&a, &b, "hello");
    assert_eq!(t.refused(send), "the user denied it");
    let read = t.tool(&a, "read_session", json!({ "session": b.id }));
    assert_eq!(t.refused(read), "the user denied it");
    assert_eq!(t.prompts(&b).len(), 1);
    assert!(t.asks().is_empty());
}

#[test]
fn a_chain_pauses_at_the_hop_limit_until_continued() {
    let (t, a, b) = two("hops");
    t.hub.set_messaging(true, 3);
    t.busy(&a);
    for n in 1..=3 {
        let call = t.send(&a, &b, "ping");
        if n == 1 {
            t.answer("always");
        }
        let prompt = t.delivered(&b, n + 1);
        assert_eq!(prompt["params"]["_meta"]["grokDesktop"]["hop"], n);
        // A reply is not a hop.
        t.finish(&b, "pong");
        t.ok(call);
    }
    let held = t.send(&a, &b, "ping");
    wait_for("the pause", || t.chain()["paused"] == true);
    assert_eq!((t.chain()["hops"].clone(), t.chain()["limit"].clone()), (json!(3), json!(3)));
    assert!(t.silent(held));
    assert_eq!(t.prompts(&b).len(), 4);
    assert!(t.kinds(&a.id).contains(&"chain.paused".to_string()));

    // A sender that does not wait hears that it is queued, not nothing.
    let unwaited = t.tool(&a, "send_to_session", json!({ "to": b.id, "message": "later", "wait": false }));
    assert_eq!(t.ok(unwaited)["status"], "queued");

    let chain = t.chain()["id"].as_str().unwrap().to_string();
    t.hub.continue_chain(&chain);
    assert_eq!(t.delivered(&b, 5)["params"]["_meta"]["grokDesktop"]["hop"], 4);
    assert_eq!((t.chain()["paused"].clone(), t.chain()["limit"].clone()), (json!(false), json!(11)));
    t.finish(&b, "pong");
    t.ok(held);
    assert_eq!(t.delivered(&b, 6)["params"]["prompt"][1]["text"], "later");
    t.finish(&b, "pong");

    // A person's next prompt starts a new chain at hop 1.
    t.finish(&a, "done");
    t.busy(&a);
    t.send(&a, &b, "fresh");
    let prompt = t.delivered(&b, 7);
    assert_eq!(prompt["params"]["_meta"]["grokDesktop"]["hop"], 1);
    assert_ne!(prompt["params"]["_meta"]["grokDesktop"]["chain"], chain.as_str());
}

#[test]
fn a_reply_from_a_delivered_turn_stays_in_the_chain() {
    let (t, a, b) = two("inherit");
    let c = t.ready("codex", "/work/c");
    t.busy(&a);
    t.send(&a, &b, "ask c");
    t.answer("once");
    let first = t.delivered(&b, 2)["params"]["_meta"]["grokDesktop"].clone();
    t.send(&b, &c, "your turn");
    t.answer("once");
    let second = t.delivered(&c, 2)["params"]["_meta"]["grokDesktop"].clone();
    assert_eq!(second["chain"], first["chain"]);
    assert_eq!(second["hop"], 2);
    // The cycle guard: A waits for B, B waits for C, so C may not message A or B.
    for target in [&a, &b] {
        let back = t.send(&c, target, "back at you");
        assert!(t.refused(back).ends_with("is waiting for your reply; finish your turn instead"));
    }
}

#[test]
fn a_busy_target_queues_in_order_to_a_depth_of_five_and_a_person_goes_first() {
    let (t, a, b) = two("queue");
    t.busy(&b);
    t.busy(&a);
    // One at a time, so the order they were sent in is known.
    let calls: Vec<u64> = (1..=5)
        .map(|n| {
            let call = t.tool(&a, "send_to_session", json!({ "to": b.id, "message": format!("m{n}"), "wait": false }));
            wait_for("its ask", || t.asks().len() == n);
            call
        })
        .collect();
    t.answer("always");
    for call in &calls {
        assert_eq!(t.ok(*call)["status"], "queued");
    }
    assert_eq!(t.view()["queued"][&b.id], 5);
    assert_eq!(t.refused(t.send(&a, &b, "m6")), "queue full");
    let list = t.ok(t.tool(&a, "list_sessions", json!({})));
    assert!(list.as_array().unwrap().iter().any(|s| s["id"] == b.id && s["state"] == "queued"));
    assert!(t.kinds(&b.id).iter().filter(|k| *k == "message.queued").count() == 5);

    // The person types while B is busy: their prompt goes before the queue.
    assert_eq!(t.hub.prompt(&b.id, "mine"), Sent::Sent);
    assert_eq!(t.view()["next"], json!([b.id]));
    t.finish(&b, "first done");
    assert_eq!(t.delivered(&b, 3)["params"]["prompt"][0]["text"], "mine");
    t.finish(&b, "mine done");
    for n in 1..=5 {
        let prompt = t.delivered(&b, 3 + n);
        assert_eq!(prompt["params"]["prompt"][1]["text"], format!("m{n}"));
        t.finish(&b, "ok");
    }
    assert_eq!(t.view()["queued"], json!({}));
}

#[test]
fn a_timeout_says_pending_and_the_reply_is_still_logged() {
    let (t, a, b) = two("pending");
    t.busy(&a);
    let call = t.tool(&a, "send_to_session", json!({ "to": b.id, "message": "slow", "timeout_s": 1 }));
    t.answer("once");
    t.delivered(&b, 2);
    assert_eq!(t.ok(call)["status"], "pending");
    t.finish(&b, "late answer");
    wait_for("the late reply", || t.kinds(&a.id).contains(&"message.replied".to_string()));
    // Without waiting, the status says where the message is.
    let call = t.tool(&a, "send_to_session", json!({ "to": b.id, "message": "go", "wait": false }));
    t.answer("once");
    assert_eq!(t.ok(call)["status"], "delivered");
}

#[test]
fn a_saved_target_is_loaded_only_into_a_free_slot() {
    let (t, a, b) = two("saved");
    // B was suspended; a message loads it again.
    t.hub.close(&b.id);
    t.busy(&a);
    assert_eq!(t.refused(t.send(&a, &b, "ended by the person")), "session not running");
    let c = t.ready("codex", "/work/c");
    let d = t.ready("grok", "/work/d");
    let e = t.ready("grok", "/work/e");
    assert_eq!(state(&t.hub, &c.id).state, Phase::Saved);
    // No free slot: A, D and E are running, and none is suspended for a message.
    let call = t.send(&a, &c, "wake up");
    t.answer("once");
    assert_eq!(
        t.refused(call),
        "session not running: all live slots are in use. Close a running session first."
    );
    assert_eq!(state(&t.hub, &d.id).state, Phase::Ready);

    t.hub.close(&e.id);
    let call = t.send(&a, &c, "wake up");
    t.answer("once");
    wait_phase(&t.hub, &c.id, Phase::Busy);
    let woken = Peer { id: c.id.clone(), proc: state(&t.hub, &c.id).proc_id.unwrap() };
    assert!(t.fake.methods().contains(&"session/load".to_string()));
    t.delivered(&woken, 1);
    t.finish(&woken, "awake");
    assert_eq!(t.ok(call)["reply"], "awake");
}

#[test]
fn names_come_from_renames_and_an_ambiguous_one_is_an_error() {
    let (t, a, b) = two("names");
    let twin = t.ready("claude", "/other/web-repo");
    t.busy(&a);
    let call = t.tool(&a, "send_to_session", json!({ "to": "Claude · web-repo", "message": "x" }));
    assert!(t.refused(call).contains("more than one session"));
    let call = t.tool(&a, "send_to_session", json!({ "to": "nobody", "message": "x" }));
    assert!(t.refused(call).contains("no session is called"));
    assert!(t.refused(t.send(&a, &a, "me")).contains("itself"));
    let items = json!({ "items": [{ "id": twin.id, "customTitle": "Web two" }] });
    fs::write(t.dir.join("organization.json"), items.to_string()).unwrap();
    let call = t.tool(&a, "send_to_session", json!({ "to": "Web two", "message": "x" }));
    assert_eq!(t.answer("deny")["to"]["id"], twin.id);
    t.refused(call);
    let _ = b;
}

#[test]
fn read_session_needs_the_pair_permission_and_trims_tool_output() {
    let (t, a, b) = two("read");
    t.busy(&b);
    t.fake.say(&b.proc, json!({ "method": "session/update", "params": { "update": {
        "sessionUpdate": "tool_call", "title": "Run", "content": [{ "content": { "type": "text", "text": "x".repeat(9000) } }] } } }));
    t.finish(&b, "all done");
    let call = t.tool(&a, "read_session", json!({ "session": b.id, "last": 3 }));
    assert_eq!(t.answer("once")["action"], "read");
    let messages = t.ok(call)["messages"].clone();
    assert_eq!(messages[0], json!({ "role": "user", "text": "work" }));
    assert_eq!(messages[1]["role"], "tool");
    assert_eq!(messages[1]["text"].as_str().unwrap().len(), 500);
    assert_eq!(messages[2], json!({ "role": "agent", "text": "all done" }));
    // Reading yourself asks nobody.
    t.ok(t.tool(&a, "read_session", json!({ "session": a.id })));
    assert!(t.asks().is_empty());
}

#[test]
fn stop_cancels_every_turn_of_the_chain_and_clears_its_queue() {
    let (t, a, b) = two("stop");
    t.busy(&a);
    let first = t.send(&a, &b, "one");
    t.answer("always");
    t.delivered(&b, 2);
    let second = t.send(&a, &b, "two");
    wait_for("the queue", || t.view()["queued"][&b.id] == 1);
    let chain = t.chain()["id"].as_str().unwrap().to_string();
    t.hub.stop_chain(&chain);
    assert_eq!(t.refused(first), "the user stopped this chain");
    assert_eq!(t.refused(second), "the user stopped this chain");
    wait_phase(&t.hub, &a.id, Phase::Ready);
    wait_phase(&t.hub, &b.id, Phase::Ready);
    assert_eq!(t.fake.methods().iter().filter(|m| *m == "session/cancel").count(), 2);
    assert_eq!(t.prompts(&b).len(), 2, "the queued message never arrives");
    assert!(t.view()["chains"].as_array().unwrap().is_empty());
    assert!(t.kinds(&b.id).contains(&"chain.stopped".to_string()));
    // Only the message that never arrived is reported as not delivered.
    assert_eq!(t.kinds(&a.id).iter().filter(|k| *k == "message.denied").count(), 1);
}

#[test]
fn cancelling_the_sender_withdraws_what_it_was_waiting_for() {
    let (t, a, b) = two("cancel");
    t.busy(&b);
    t.busy(&a);
    let call = t.send(&a, &b, "later");
    wait_for("the ask", || !t.asks().is_empty());
    let read = t.tool(&a, "read_session", json!({ "session": b.id }));
    wait_for("both asks", || t.asks().len() == 2);
    t.hub.cancel(&a.id);
    assert_eq!(t.refused(call), "cancelled");
    assert_eq!(t.refused(read), "the user denied it");
    assert!(t.asks().is_empty());
}

#[test]
fn at_most_three_chains_are_active_at_once() {
    let (t, a, b) = two("chains");
    t.busy(&b);
    // Each turn's message waits behind B, so its chain outlives the turn.
    for n in 0..3 {
        t.busy(&a);
        let call = t.tool(&a, "send_to_session", json!({ "to": b.id, "message": format!("{n}"), "wait": false }));
        if n == 0 {
            t.answer("always");
        }
        assert_eq!(t.ok(call)["status"], "queued");
        t.finish(&a, "sent");
    }
    assert_eq!(t.view()["chains"].as_array().unwrap().len(), 3);
    t.busy(&a);
    assert!(t.refused(t.send(&a, &b, "one more")).starts_with("too many active chains"));
    t.hub.stop_all();
    wait_for("no chains", || t.view()["chains"].as_array().unwrap().is_empty());
    assert_eq!(t.view()["queued"], json!({}));
}

#[test]
fn a_message_is_capped_and_the_switch_turns_everything_off() {
    let (t, a, b) = two("switch");
    t.busy(&a);
    assert_eq!(t.refused(t.send(&a, &b, &"x".repeat(MAX_MESSAGE + 1))), "message is larger than 32 KB");
    assert_eq!(t.refused(t.send(&a, &b, "  ")), "message is empty");
    let waiting = t.send(&a, &b, &"x".repeat(MAX_MESSAGE));
    wait_for("the ask", || !t.asks().is_empty());

    t.hub.set_messaging(false, 40);
    assert_eq!(t.refused(waiting), "the user stopped this chain");
    assert_eq!(t.view()["hopLimit"], 32);
    wait_phase(&t.hub, &a.id, Phase::Ready);
    t.busy(&a);
    assert!(t.refused(t.send(&a, &b, "x")).contains("turned off"));
    assert!(t.refused(t.tool(&a, "list_sessions", json!({}))).contains("turned off"));
    let reopened = Hub::new(t.dir.clone(), "1.0.0".into(), Box::new(Fake::default()));
    assert_eq!(reopened.messaging_state()["enabled"], false);
    assert_eq!(reopened.messaging_state()["hopLimit"], 32);
}

#[test]
fn a_message_needs_a_running_turn() {
    let (t, a, b) = two("noturn");
    assert!(t.refused(t.send(&a, &b, "x")).contains("during your own turn"));
}

#[test]
fn new_events_are_scrubbed_and_the_token_is_never_published() {
    let (t, a, b) = two("scrub");
    t.fake.script().secrets = vec!["zz-env-value".into()];
    // Secrets are read when an agent starts.
    let c = t.ready("claude", "/work/c");
    t.busy(&c);
    let call = t.send(&c, &b, "use Bearer abc123 and zz-env-value");
    t.answer("once");
    t.delivered(&b, 2);
    t.finish(&b, "echo zz-env-value and ~/.grok/auth.json");
    t.ok(call);
    for id in [&b.id, &c.id] {
        let body = fs::read_to_string(t.dir.join("hub/log").join(format!("{id}.jsonl"))).unwrap();
        for secret in ["abc123", "zz-env-value", "auth.json"] {
            assert!(!body.contains(secret), "{secret} was logged");
        }
    }
    let _ = a;
}

/// One HTTP request, as an agent's client would make it.
fn http(url: &str, headers: &[(&str, &str)], body: &str) -> (String, String) {
    let rest = url.strip_prefix("http://").unwrap();
    let (address, path) = rest.split_at(rest.find('/').unwrap());
    let mut stream = TcpStream::connect(address).unwrap();
    let mut request = format!("POST {path} HTTP/1.1\r\nContent-Length: {}\r\n", body.len());
    if !headers.iter().any(|(n, _)| *n == "Host") {
        request += &format!("Host: {address}\r\n");
    }
    for (name, value) in headers {
        request += &format!("{name}: {value}\r\n");
    }
    request += "\r\n";
    request += body;
    stream.write_all(request.as_bytes()).unwrap();
    let mut reader = BufReader::new(stream);
    let mut status = String::new();
    reader.read_line(&mut status).unwrap();
    let mut response = String::new();
    // A refused request may be reset with its body unread.
    let _ = reader.read_to_string(&mut response);
    let body = response.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    (status.trim().to_string(), body)
}

#[test]
fn loopback_http_and_the_stdio_shim_identify_the_caller_by_token() {
    let t = setup("http", messaging::APPROVAL_TIMEOUT);
    t.fake.script().mcp = json!({ "http": true });
    let a = t.ready("grok", "/work/a");
    let b = t.ready("claude", "/work/b");
    let servers: Vec<Value> = t
        .fake
        .script()
        .sent
        .iter()
        .filter(|m| m["method"] == "session/new")
        .map(|m| m["params"]["mcpServers"][0].clone())
        .collect();
    let url = servers[0]["url"].as_str().unwrap();
    let auth = servers[0]["headers"][0]["value"].as_str().unwrap();
    let other = servers[1]["headers"][0]["value"].as_str().unwrap();
    assert_ne!(auth, other);
    let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                       "params": { "name": "list_sessions", "arguments": {} } })
    .to_string();

    let status = |headers: &[(&str, &str)]| http(url, headers, &list).0;
    assert!(status(&[]).contains("401"));
    assert!(status(&[("Authorization", "Bearer nope")]).contains("401"));
    assert!(status(&[("Authorization", other)]).contains("401"), "another session's token");
    assert!(status(&[("Authorization", auth), ("Origin", "https://grok.com")]).contains("403"));
    assert!(status(&[("Authorization", auth), ("Host", "evil.example")]).contains("403"));

    let (ok, body) = http(url, &[("Authorization", auth)], &list);
    assert!(ok.contains("200"), "{ok}");
    let rows: Value = serde_json::from_str(
        serde_json::from_str::<Value>(&body).unwrap()["result"]["content"][0]["text"].as_str().unwrap(),
    )
    .unwrap();
    assert!(rows.as_array().unwrap().iter().any(|r| r["id"] == a.id && r["self"] == true));
    let note = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
    assert!(http(url, &[("Authorization", auth)], note).0.contains("202"));
    // A client that takes a stream gets one, so a long wait is not cut off.
    let (_, stream) = http(url, &[("Authorization", auth), ("Accept", "application/json, text/event-stream")], &list);
    assert!(stream.starts_with("event: message\ndata: {"), "{stream}");

    // The shim relays stdio lines to the same server.
    let token = auth.strip_prefix("Bearer ").unwrap();
    let input = format!("{}\n{note}\n", json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/list" }));
    let out = Shared::default();
    super::super::http::shim(url.strip_prefix("http://").unwrap(), token, input.as_bytes(), out.clone()).unwrap();
    let raw = String::from_utf8_lossy(&out.0.lock().unwrap()).into_owned();
    let line: Value = raw
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .find(|v| v["id"] == json!(7))
        .unwrap_or_else(|| panic!("no shim reply with id 7: {raw}"));
    let tools = line["result"]["tools"].as_array().unwrap_or_else(|| panic!("id 7 reply has no tools: {raw}"));
    assert_eq!((line["id"].clone(), tools.len()), (json!(7), 3), "{raw}");
    assert!(super::super::http::shim("10.0.0.1:80/mcp/x", token, input.as_bytes(), out).is_err());

    // The token reaches neither the log nor the live stream, even if echoed.
    t.busy(&a);
    t.finish(&a, &format!("my header is {token}"));
    let seen: String = t.events(&a.id).iter().map(|e| e.data.get().to_string()).collect();
    assert!(!seen.contains(token));
    assert!(!t.view().to_string().contains(token));

    // It dies with the process.
    t.hub.close(&a.id);
    assert!(status(&[("Authorization", auth)]).contains("401"));
    let _ = b;
}

#[derive(Clone, Default)]
struct Shared(Arc<Mutex<Vec<u8>>>);

impl Write for Shared {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn chat_text_is_a_draft_until_sent_and_a_sent_one_is_a_labeled_human_prompt() {
    let (t, a, b) = two("handoff");
    let handoffs = |id: &str| t.events(id).iter().filter(|e| e.kind == "handoff").map(data).collect::<Vec<_>>();
    let before = t.prompts(&b).len();

    // "Put in input" only records that it happened: nothing goes to the agent.
    t.hub.note_handoff(&b.id, "session", "draft", 5);
    assert_eq!(t.prompts(&b).len(), before);
    assert_eq!(handoffs(&b.id), vec![json!({ "to": "session", "mode": "draft", "chars": 5 })]);

    // "Send now" is a person's prompt: the text as it is, with no sender header.
    assert_eq!(t.hub.prompt_from(&b.id, "from the page", true), Sent::Sent);
    let prompt = t.delivered(&b, before + 1);
    assert_eq!(prompt["params"]["prompt"], json!([{ "type": "text", "text": "from the page" }]));
    assert!(prompt["params"].get("_meta").is_none());
    let shown = t.events(&b.id).iter().map(data).rfind(|d| d["type"] == "prompt").unwrap();
    assert_eq!(shown["source"], "chat");
    assert_eq!(handoffs(&b.id)[1], json!({ "to": "session", "mode": "sent", "chars": 13 }));
    t.finish(&b, "ok");

    // A typed prompt carries no label, and a refused one logs no handoff.
    t.busy(&a);
    let shown = t.events(&a.id).iter().map(data).rfind(|d| d["type"] == "prompt").unwrap();
    assert!(shown.get("source").is_none());
    assert_eq!(t.hub.prompt_from(&a.id, "while busy", true), Sent::No);
    assert!(handoffs(&a.id).is_empty());
}

#[test]
fn a_chat_prompt_goes_ahead_of_queued_messages_and_keeps_its_label() {
    let (t, a, b) = two("handoff-queue");
    t.busy(&b);
    t.busy(&a);
    let call = t.tool(&a, "send_to_session", json!({ "to": b.id, "message": "queued", "wait": false }));
    t.answer("once");
    assert_eq!(t.ok(call)["status"], "queued");
    assert_eq!(t.hub.prompt_from(&b.id, "from chat", true), Sent::Sent);
    t.finish(&b, "first");
    assert_eq!(t.delivered(&b, 3)["params"]["prompt"][0]["text"], "from chat");
    let shown = t.events(&b.id).iter().map(data).rfind(|d| d["type"] == "prompt").unwrap();
    assert_eq!((shown["text"].as_str(), shown["source"].as_str()), (Some("from chat"), Some("chat")));
    t.finish(&b, "second");
    assert_eq!(t.delivered(&b, 4)["params"]["prompt"][1]["text"], "queued");
}

#[test]
fn the_first_contact_preview_is_one_plain_line_of_about_120_characters() {
    use messaging::preview;
    assert_eq!(preview("  **Hi**\n\n- see `src/main.rs`\n> and [this](x)  "), "Hi see src/main.rs and this (x)");
    let long = "word ".repeat(100);
    let line = preview(&long);
    assert!(line.chars().count() <= 120 && line.ends_with('…') && !line.contains('\n'));
    assert_eq!(preview("日本語".repeat(80).as_str()).chars().count(), 120);
    assert_eq!(preview(""), "");
}
