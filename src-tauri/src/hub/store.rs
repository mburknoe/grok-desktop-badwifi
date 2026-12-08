//! `terminal-sessions.json` keeps metadata only. Transcripts that older builds
//! stored in it move into the event log the first time it is read.

use serde_json::{json, Value};

use super::{log, raw, Entry, Hub, Phase, Registry};
use crate::terminal;

impl Hub {
    /// The saved metadata, after any stored transcript has moved to the log.
    /// An error leaves the file as it was, so nothing is lost.
    pub fn load_store(&self) -> Result<String, String> {
        let mut registry = self.registry.lock().unwrap_or_else(|p| p.into_inner());
        self.load_into(&mut registry)
    }

    pub(super) fn load_into(&self, registry: &mut Registry) -> Result<String, String> {
        let body = terminal::read_store(&self.data)?;
        let mut store: Value = serde_json::from_str(&body).map_err(|_| "session store must be JSON".to_string())?;
        let mut moved = false;
        if let Some(sessions) = store.get_mut("sessions").and_then(Value::as_array_mut) {
            for session in sessions {
                let Some(id) = session.get("id").and_then(Value::as_str).map(str::to_string) else { continue };
                let agent = session.get("agentId").and_then(Value::as_str).unwrap_or("grok").to_string();
                let keys = session.get("keys").cloned().unwrap_or(Value::Null);
                if let Some(blocks) = session.as_object_mut().and_then(|s| s.remove("blocks")) {
                    moved = true;
                    self.migrate(&id, &agent, blocks, keys).map_err(|e| format!("couldn't move a transcript ({e})"))?;
                }
                registry.sessions.entry(id).or_insert_with(|| saved_entry(session, &agent));
            }
        }
        registry.loaded = true;
        if !moved {
            return Ok(body);
        }
        let body = store.to_string();
        log::replace(&terminal::store_path(&self.data), body.as_bytes()).map_err(|e| e.to_string())?;
        Ok(body)
    }

    fn migrate(&self, id: &str, agent: &str, blocks: Value, keys: Value) -> std::io::Result<()> {
        let Value::Array(mut blocks) = blocks else { return Ok(()) };
        // Older builds saved agent stderr as a block with this key.
        blocks.retain(|block| block.get("key").and_then(Value::as_str) != Some("stderr"));
        if blocks.is_empty() {
            return Ok(());
        }
        // A log holding only history means an earlier move stopped before the
        // store was rewritten. Start it over rather than doubling it.
        let earlier = self.bus.events_of(id);
        if earlier.iter().all(|e| e.data.get().contains(r#""type":"history""#)) {
            self.bus.delete(id);
        }
        let data = raw(json!({ "blocks": blocks, "keys": keys, "type": "history" }));
        // These bytes are already on disk, so the text rules would only lose history.
        self.bus.publish(id, "session.update", None, data, &self.procs.secrets(agent), false).map(|_| ())
    }
}

fn saved_entry(session: &Value, agent: &str) -> Entry {
    let text = |name: &str| session.get(name).and_then(Value::as_str).unwrap_or("");
    let scheduled = session.get("scheduled").and_then(Value::as_bool) == Some(true);
    let mut entry = Entry::new(agent, text("cwd"), text("title"), scheduled);
    entry.acp = session.get("acpSessionId").and_then(Value::as_str).map(str::to_string);
    entry.phase = if text("phase") == "readonly" {
        Phase::Readonly
    } else if entry.acp.is_some() {
        Phase::Saved
    } else {
        Phase::Draft
    };
    entry
}
