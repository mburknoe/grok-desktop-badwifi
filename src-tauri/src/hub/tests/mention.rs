//! F-062: what reaches the agent when a prompt mentions a file.

use super::*;

fn sent_prompt(name: &str, capabilities: Value, chat: bool) -> Value {
    let dir = scratch(name);
    fs::write(dir.join("notes.md"), "x").unwrap();
    let (hub, fake) = start(&dir);
    fake.script().prompt_caps = capabilities;
    let id = hub.create("grok", dir.to_str().unwrap(), "", false).unwrap();
    hub.prompt_from(&id, "read @notes.md", chat);
    wait_phase(&hub, &id, Phase::Ready);
    let sent = fake.script().sent.iter().find(|m| m["method"] == "session/prompt").cloned().unwrap();
    sent["params"]["prompt"].clone()
}

#[test]
fn a_mention_is_linked_only_for_an_agent_that_takes_context_and_never_from_chat() {
    let linked = sent_prompt("mention-on", json!({ "embeddedContext": true }), false);
    assert_eq!(linked[0], json!({ "type": "text", "text": "read @notes.md" }));
    assert_eq!(linked[1]["type"], "resource_link");
    assert_eq!(linked[1]["name"], "notes.md");

    let plain = json!([{ "type": "text", "text": "read @notes.md" }]);
    assert_eq!(sent_prompt("mention-off", Value::Null, false), plain);
    assert_eq!(sent_prompt("mention-chat", json!({ "embeddedContext": true }), true), plain);
}
