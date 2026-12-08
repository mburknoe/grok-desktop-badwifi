//! The app's MCP server, `grok-desktop`: three tools, the same whichever
//! transport carries the call. The transport has already established which
//! session is calling; nothing in a request can change that.

use serde_json::{json, Value};

use super::messaging::DEFAULT_WAIT_S;
use super::Hub;

pub const SERVER_NAME: &str = "grok-desktop";
/// The id of the MCP-over-ACP registration.
pub const SERVER_ID: &str = "gd-hub";
const VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"];

pub type Reply = Result<Value, (i32, String)>;

pub fn tools() -> Value {
    json!([
        {
            "name": "list_sessions",
            "description": "List the Grok Desktop Terminal sessions you can message, including yourself (self: true).",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
        },
        {
            "name": "send_to_session",
            "description": "Send a message to another session. The user approves first contact. With wait (the default) \
                            the result is that session's final answer.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "to": { "type": "string", "description": "Session id, or a name only one session has." },
                    "message": { "type": "string", "description": "At most 32 KB." },
                    "wait": { "type": "boolean", "default": true },
                    "timeout_s": { "type": "integer", "default": DEFAULT_WAIT_S, "minimum": 1, "maximum": 3600 },
                },
                "required": ["to", "message"],
                "additionalProperties": false,
            },
        },
        {
            "name": "read_session",
            "description": "Read the recent user and agent messages of a session. The user approves first contact.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "session": { "type": "string", "description": "Session id, or a name only one session has." },
                    "last": { "type": "integer", "default": 20, "minimum": 1, "maximum": 100 },
                },
                "required": ["session"],
                "additionalProperties": false,
            },
        },
    ])
}

fn text<'a>(arguments: &'a Value, name: &str) -> Result<&'a str, String> {
    arguments[name].as_str().ok_or_else(|| format!("{name} must be a string"))
}

fn call(hub: &Hub, caller: &str, name: &str, arguments: &Value) -> Option<Result<Value, String>> {
    Some(match name {
        "list_sessions" => hub.list_for(caller),
        "send_to_session" => (|| {
            hub.send_message(
                caller,
                text(arguments, "to")?,
                text(arguments, "message")?,
                arguments["wait"].as_bool().unwrap_or(true),
                arguments["timeout_s"].as_u64().unwrap_or(DEFAULT_WAIT_S),
            )
        })(),
        "read_session" => {
            (|| hub.read_for(caller, text(arguments, "session")?, arguments["last"].as_u64().unwrap_or(20) as usize))()
        }
        _ => return None,
    })
}

/// Answer one MCP request from `caller`. `tools/call` can block for minutes.
pub fn handle(hub: &Hub, caller: &str, method: &str, params: &Value) -> Reply {
    let info = json!({ "name": SERVER_NAME, "version": hub.version });
    match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or("");
            let version = if VERSIONS.contains(&asked) { asked } else { "2025-06-18" };
            Ok(json!({ "protocolVersion": version, "capabilities": { "tools": {} }, "serverInfo": info }))
        }
        "server/discover" => {
            Ok(json!({ "supportedVersions": VERSIONS, "capabilities": { "tools": {} }, "serverInfo": info }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or("");
            let outcome =
                call(hub, caller, name, &params["arguments"]).ok_or_else(|| (-32602, "unknown tool".to_string()))?;
            let (body, failed) = match outcome {
                Ok(value) => (value.to_string(), false),
                Err(reason) => (reason, true),
            };
            Ok(json!({ "content": [{ "type": "text", "text": body }], "isError": failed }))
        }
        _ => Err((-32601, "Method not found".into())),
    }
}
