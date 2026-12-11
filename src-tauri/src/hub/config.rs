//! F-056: the agent's own session settings (mode, model, effort…).
//!
//! `configOptions` are kept as the agent sent them and published as a
//! `session.update` of type `config`, so they replay from the log. Agents that
//! only send the older `modes` / `models` fields are mapped into the same shape.

use serde_json::{json, Value};

use super::*;

/// What the agent offers in this process run.
#[derive(Default)]
pub(super) struct Config {
    options: Vec<Value>,
    /// Built from `modes` / `models`: set with `session/set_mode` and `set_model`.
    legacy: bool,
}

/// A change waiting for the agent's answer.
pub(super) struct Change {
    config_id: String,
    value: Value,
}

/// `modes` or `models` as one select option.
fn legacy_option(result: &Value, field: &str, id: &str, name: &str, ids: (&str, &str, &str)) -> Option<Value> {
    let (current, available, key) = ids;
    let state = &result[field];
    let choices: Vec<Value> = state[available]
        .as_array()?
        .iter()
        .filter_map(|item| {
            let value = item[key].as_str()?;
            let name = item["name"].as_str().unwrap_or(value);
            Some(json!({ "value": value, "name": name, "description": item["description"] }))
        })
        .collect();
    if choices.is_empty() {
        return None;
    }
    Some(json!({ "id": id, "name": name, "category": id, "type": "select",
                 "currentValue": state[current], "options": choices }))
}

/// The settings in a `session/new`, `load` or `resume` result, if it has any.
fn from_result(result: &Value) -> Option<Config> {
    if let Some(options) = result["configOptions"].as_array() {
        return Some(Config { options: options.clone(), legacy: false });
    }
    let options: Vec<Value> = [
        legacy_option(result, "modes", "mode", "Mode", ("currentModeId", "availableModes", "id")),
        legacy_option(result, "models", "model", "Model", ("currentModelId", "availableModels", "modelId")),
    ]
    .into_iter()
    .flatten()
    .collect();
    (!options.is_empty()).then_some(Config { options, legacy: true })
}

/// A select's values, looking inside groups.
fn offers(options: &Value, value: &Value) -> bool {
    options.as_array().is_some_and(|items| {
        items.iter().any(|item| item.get("value") == Some(value) || offers(&item["options"], value))
    })
}

fn publish_config(hub: &Hub, id: &str, entry: &mut Entry) {
    let Some(conn) = entry.conn.as_ref() else { return };
    let data = json!({ "type": "config", "options": conn.config.options });
    update(hub, id, entry, data);
}

fn replace(hub: &Hub, id: &str, entry: &mut Entry, config: Config) {
    let Some(conn) = entry.conn.as_mut() else { return };
    conn.config = config;
    publish_config(hub, id, entry);
}

fn set_current(config: &mut Config, config_id: &str, value: &Value) -> bool {
    let option = config.options.iter_mut().find(|o| o["id"] == config_id);
    match option {
        Some(option) if option["currentValue"] != *value => {
            option["currentValue"] = value.clone();
            true
        }
        _ => false,
    }
}

impl Hub {
    /// A session was made or loaded.
    pub(super) fn config_from_result(&self, id: &str, entry: &mut Entry, result: &RawValue) {
        let Ok(result) = serde_json::from_str::<Value>(result.get()) else { return };
        if let Some(config) = from_result(&result) {
            replace(self, id, entry, config);
        }
    }

    /// `config_option_update` and the older `current_mode_update`.
    pub(super) fn config_from_update(&self, id: &str, entry: &mut Entry, update: &RawValue) {
        let text = update.get();
        if !text.contains("config_option_update") && !text.contains("current_mode_update") {
            return;
        }
        let Ok(update) = serde_json::from_str::<Value>(text) else { return };
        match update["sessionUpdate"].as_str() {
            Some("config_option_update") => {
                if let Some(options) = update["configOptions"].as_array() {
                    replace(self, id, entry, Config { options: options.clone(), legacy: false });
                }
            }
            Some("current_mode_update") => {
                let Some(conn) = entry.conn.as_mut() else { return };
                let mode = &update["currentModeId"];
                let option = conn.config.options.iter().find(|o| o["category"] == "mode" && offers(&o["options"], mode));
                let Some(config_id) = option.and_then(|o| o["id"].as_str()).map(str::to_string) else { return };
                if set_current(&mut conn.config, &config_id, mode) {
                    publish_config(self, id, entry);
                }
            }
            _ => {}
        }
    }

    /// The answer to a change. A full list replaces ours; the older methods
    /// answer with nothing, so the new value is noted here.
    pub(super) fn config_answered(&self, id: &str, entry: &mut Entry, change: &Change, outcome: &Outcome) {
        let Ok(result) = outcome else { return };
        let result: Value = serde_json::from_str(result.get()).unwrap_or(Value::Null);
        if let Some(options) = result["configOptions"].as_array() {
            replace(self, id, entry, Config { options: options.clone(), legacy: false });
        } else if entry.conn.as_mut().is_some_and(|c| set_current(&mut c.config, &change.config_id, &change.value)) {
            publish_config(self, id, entry);
        }
    }

    /// Change one setting of a running session, also while a turn is running.
    pub fn set_config(&self, id: &str, config_id: &str, value: Value) -> Result<(), String> {
        let (attempt, method, params) = {
            let registry = self.lock();
            let entry = registry.sessions.get(id).filter(|e| matches!(e.phase, Phase::Ready | Phase::Busy));
            let (Some(acp_id), Some(conn)) = (entry.and_then(|e| e.acp.as_ref()), entry.and_then(|e| e.conn.as_ref()))
            else {
                return Err("the session is not running".into());
            };
            let option = conn.config.options.iter().find(|o| o["id"] == config_id);
            let boolean = option.is_some_and(|o| o["type"] == "boolean");
            let allowed = option.is_some_and(|o| match o["type"].as_str() {
                Some("boolean") => value.is_boolean(),
                Some("select") => offers(&o["options"], &value),
                _ => false,
            });
            if !allowed {
                return Err("the agent does not offer that".into());
            }
            let (method, params) = if conn.config.legacy && config_id == "mode" {
                ("session/set_mode", json!({ "sessionId": acp_id, "modeId": value }))
            } else if conn.config.legacy && config_id == "model" {
                ("session/set_model", json!({ "sessionId": acp_id, "modelId": value }))
            } else {
                let mut params = json!({ "sessionId": acp_id, "configId": config_id, "value": value });
                if boolean {
                    params["type"] = "boolean".into();
                }
                ("session/set_config_option", params)
            };
            (conn.attempt, method, params)
        };
        let change = Change { config_id: config_id.into(), value };
        self.call(id, attempt, Waiting::Config(change), method, params, SESSION_TIMEOUT)
            .map(|_| ())
            .map_err(|error| acp::error_message(&error))
    }
}
