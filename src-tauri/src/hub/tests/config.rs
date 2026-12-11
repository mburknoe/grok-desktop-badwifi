//! F-056: session settings, stored, replayed and changed.

use super::*;

fn options(mode: &str, model: &str) -> Value {
    json!([
        { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": mode,
          "options": [{ "value": "plan", "name": "Plan" }, { "value": "code", "name": "Code" }] },
        { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": model,
          "options": [{ "group": "a", "name": "A", "options": [{ "value": "big", "name": "Big" }] },
                      { "group": "b", "name": "B", "options": [{ "value": "small", "name": "Small" }] }] },
        { "id": "web", "name": "Web", "type": "boolean", "currentValue": false },
    ])
}

/// Every published settings list, oldest first.
fn published(hub: &Hub) -> Vec<Value> {
    hub.subscribe(None, 0)
        .events
        .iter()
        .filter(|e| e.kind == "session.update")
        .map(data)
        .filter(|d| d["type"] == "config")
        .map(|d| d["options"].clone())
        .collect()
}

fn sent(fake: &Fake, method: &str) -> Value {
    fake.script().sent.iter().rev().find(|m| m["method"] == method).map(|m| m["params"].clone()).unwrap_or_default()
}

#[test]
fn options_are_published_changed_and_replayed_after_a_restart() {
    let dir = scratch("config");
    let (hub, fake) = start(&dir);
    fake.script().session_fields = json!({ "configOptions": options("plan", "big") });
    let id = one_turn(&hub, "/tmp");
    assert_eq!(published(&hub), [options("plan", "big")]);
    let capabilities = &sent(&fake, "initialize")["clientCapabilities"];
    assert_eq!(capabilities["session"]["configOptions"]["boolean"], json!({}));
    assert_eq!(capabilities["session"]["compaction"], json!({}), "F-063: compaction_update is opt-in");

    // The reply's whole list replaces ours: the agent may change more than was asked.
    fake.script().set_result = json!({ "configOptions": options("code", "small") });
    hub.set_config(&id, "model", json!("small")).unwrap();
    let params = sent(&fake, "session/set_config_option");
    assert_eq!(params, json!({ "sessionId": "acp-proc1", "configId": "model", "value": "small" }));
    assert_eq!(published(&hub).last(), Some(&options("code", "small")));

    hub.set_config(&id, "web", json!(true)).unwrap();
    assert_eq!(sent(&fake, "session/set_config_option")["type"], "boolean");

    // The agent changes its mind on its own.
    fake.say("proc1", json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update":
        { "sessionUpdate": "config_option_update", "configOptions": options("plan", "small") } } }));
    wait_for("update", || published(&hub).last() == Some(&options("plan", "small")));

    drop(hub);
    let (hub, _) = start(&dir);
    assert_eq!(published(&hub).last(), Some(&options("plan", "small")));
    assert!(hub.set_config(&id, "mode", json!("code")).is_err(), "nothing is running");
}

#[test]
fn what_the_agent_does_not_offer_is_not_sent() {
    let dir = scratch("config-refuse");
    let (hub, fake) = start(&dir);
    fake.script().session_fields = json!({ "configOptions": options("plan", "big") });
    let id = one_turn(&hub, "/tmp");
    for (config, value) in [("mode", json!("yolo")), ("nope", json!("plan")), ("web", json!("yes"))] {
        assert!(hub.set_config(&id, config, value).is_err());
    }
    assert!(!fake.methods().iter().any(|m| m.starts_with("session/set")));
}

#[test]
fn older_modes_and_models_are_mapped_and_set_with_their_own_methods() {
    let dir = scratch("config-legacy");
    let (hub, fake) = start(&dir);
    fake.script().session_fields = json!({
        "modes": { "currentModeId": "ask", "availableModes": [{ "id": "ask", "name": "Ask" }, { "id": "code", "name": "Code" }] },
        "models": { "currentModelId": "m1", "availableModels": [{ "modelId": "m1", "name": "One" }, { "modelId": "m2" }] },
    });
    let id = one_turn(&hub, "/tmp");
    let first = published(&hub).pop().unwrap();
    assert_eq!(first[0]["category"], "mode");
    assert_eq!(first[1]["options"][1], json!({ "value": "m2", "name": "m2", "description": null }));

    hub.set_config(&id, "mode", json!("code")).unwrap();
    assert_eq!(sent(&fake, "session/set_mode"), json!({ "sessionId": "acp-proc1", "modeId": "code" }));
    hub.set_config(&id, "model", json!("m2")).unwrap();
    assert_eq!(sent(&fake, "session/set_model"), json!({ "sessionId": "acp-proc1", "modelId": "m2" }));
    let after = published(&hub).pop().unwrap();
    assert_eq!((&after[0]["currentValue"], &after[1]["currentValue"]), (&json!("code"), &json!("m2")));

    fake.say("proc1", json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "update":
        { "sessionUpdate": "current_mode_update", "currentModeId": "ask" } } }));
    wait_for("mode", || published(&hub).pop().unwrap()[0]["currentValue"] == "ask");
}

#[test]
fn an_agent_without_settings_publishes_none() {
    let dir = scratch("config-none");
    let (hub, _) = start(&dir);
    one_turn(&hub, "/tmp");
    assert!(published(&hub).is_empty());
}
