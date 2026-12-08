//! The JSON-RPC envelope, and the few ACP fields the hub has to act on.
//! `session/update` payloads are kept as raw text and never interpreted here.

use serde::Deserialize;
use serde_json::value::RawValue;
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct Envelope {
    #[serde(default, deserialize_with = "present")]
    pub id: Option<Value>,
    #[serde(default)]
    pub method: Option<Value>,
    #[serde(default)]
    pub params: Option<Box<RawValue>>,
    #[serde(default)]
    pub result: Option<Box<RawValue>>,
    #[serde(default)]
    pub error: Option<Value>,
}

/// `"id": null` is an id that is present; a missing one is a notification.
fn present<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(deserializer).map(Some)
}

#[derive(Debug)]
pub enum Message {
    /// The agent asks the client something and waits.
    Request { id: Value, method: String, params: Option<Box<RawValue>> },
    /// The answer to one of ours.
    Response { id: u64, outcome: Result<Box<RawValue>, Value> },
    Notification { method: String, params: Option<Box<RawValue>> },
}

pub fn parse(line: &str) -> Option<Message> {
    let envelope: Envelope = serde_json::from_str(line).ok()?;
    let method = envelope.method.as_ref().and_then(Value::as_str).map(str::to_string);
    match (envelope.id, method) {
        (Some(id), Some(method)) => Some(Message::Request { id, method, params: envelope.params }),
        (None, Some(method)) => Some(Message::Notification { method, params: envelope.params }),
        (Some(id), None) => {
            let id = id.as_u64()?;
            let outcome = match (envelope.error, envelope.result) {
                (Some(error), _) => Err(error),
                (None, Some(result)) => Ok(result),
                // `"result": null` reads as absent; it is still an answer.
                (None, None) if serde_json::from_str::<Value>(line).ok()?.get("result").is_some() => {
                    Ok(RawValue::from_string("null".into()).ok()?)
                }
                _ => return None,
            };
            Some(Message::Response { id, outcome })
        }
        (None, None) => None,
    }
}

/// One line for the agent. U+2028 and U+2029 are escaped because some line
/// readers split on them.
pub fn encode(value: &Value) -> String {
    value.to_string().replace('\u{2028}', "\\u2028").replace('\u{2029}', "\\u2029")
}

pub fn request(id: u64, method: &str, params: Value) -> String {
    encode(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
}

pub fn notification(method: &str, params: Value) -> String {
    encode(&json!({ "jsonrpc": "2.0", "method": method, "params": params }))
}

pub fn result(id: &Value, result: Value) -> String {
    encode(&json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

pub fn error(id: &Value, code: i32, message: &str) -> String {
    encode(&json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }))
}

/// The option ids of a permission request, or `None` when it cannot be shown.
pub fn permission_options(id: &Value, params: Option<&RawValue>) -> Option<Vec<String>> {
    if !id.is_u64() && !id.is_i64() && !id.is_string() && !id.is_f64() {
        return None;
    }
    let params: Value = serde_json::from_str(params?.get()).ok()?;
    let options: Vec<String> = params
        .get("options")?
        .as_array()?
        .iter()
        .filter(|o| o.get("name").is_some_and(Value::is_string))
        .filter_map(|o| o.get("optionId").and_then(Value::as_str).map(str::to_string))
        .collect();
    (!options.is_empty()).then_some(options)
}

pub fn is_auth_error(error: &Value) -> bool {
    if error.get("code").and_then(Value::as_i64) == Some(-32000) {
        return true;
    }
    let message = error.get("message").and_then(Value::as_str).unwrap_or("").to_lowercase();
    ["auth", "sign in", "not logged", "login"].iter().any(|word| message.contains(word))
}

pub fn error_message(error: &Value) -> String {
    let text = error.get("message").and_then(Value::as_str).unwrap_or("").trim();
    if text.is_empty() {
        "something went wrong".into()
    } else {
        text.into()
    }
}

/// One top-level field of a result.
pub fn field(result: &RawValue, name: &str) -> Option<Value> {
    serde_json::from_str::<Value>(result.get()).ok()?.get(name).cloned()
}
