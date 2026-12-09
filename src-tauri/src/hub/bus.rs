//! Events, their global order, the log write, and fan-out to subscribers.

use serde::{Deserialize, Serialize};
use serde_json::value::{to_raw_value, RawValue};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use super::log;

/// Sequence numbers are reserved on disk in blocks, so they keep rising across
/// restarts even after the newest session is deleted.
const SEQ_BLOCK: u64 = 1024;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Event {
    pub v: u8,
    pub seq: u64,
    pub ts: u64,
    pub session: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chain: Option<String>,
    pub data: Box<RawValue>,
}

pub struct Inner {
    next: u64,
    reserved: u64,
    subscribers: Vec<Sender<Event>>,
}

pub struct Bus {
    data: PathBuf,
    cap: u64,
    inner: Mutex<Inner>,
    /// Open log files, so a streaming agent does not reopen one per event.
    writers: Mutex<HashMap<PathBuf, log::Writer>>,
}

/// Most files held open at once. Past this the rest are closed and reopen when next used.
const MAX_OPEN: usize = 32;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn read_events(path: &Path) -> Vec<Event> {
    let Ok(body) = fs::read(path) else { return Vec::new() };
    // A damaged line is skipped, never fatal.
    body.split(|b| *b == b'\n').filter_map(|line| serde_json::from_slice(line).ok()).collect()
}

/// The first unused number: the reserved mark, or what the logs show without it.
fn first_seq(data: &Path) -> u64 {
    if let Some(mark) = fs::read_to_string(data.join("hub").join("seq")).ok().and_then(|s| s.trim().parse().ok()) {
        return mark;
    }
    let Ok(entries) = fs::read_dir(log::log_dir(data)) else { return 1 };
    entries
        .flatten()
        .filter_map(|entry| read_events(&entry.path()).last().map(|event| event.seq + 1))
        .max()
        .unwrap_or(1)
}

impl Bus {
    pub fn new(data: PathBuf, cap: u64) -> Self {
        let next = first_seq(&data).max(1);
        Bus { data, cap, inner: Mutex::new(Inner { next, reserved: next, subscribers: Vec::new() }), writers: Mutex::new(HashMap::new()) }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn path(&self, session: &str) -> PathBuf {
        log::log_dir(&self.data).join(log::file_name(session))
    }

    /// Live subscribers get `data` as it is. The log gets a scrubbed copy.
    /// `rules` is off only for history that is already on disk (migration).
    pub fn publish(
        &self,
        session: &str,
        kind: &str,
        chain: Option<&str>,
        data: Box<RawValue>,
        secrets: &[String],
        rules: bool,
    ) -> std::io::Result<u64> {
        let mut inner = self.lock();
        let seq = inner.next;
        inner.next += 1;
        if seq >= inner.reserved {
            inner.reserved = seq + SEQ_BLOCK;
            let hub = self.data.join("hub");
            let _ = fs::create_dir_all(&hub).and_then(|_| log::replace(&hub.join("seq"), inner.reserved.to_string().as_bytes()));
        }
        let event =
            Event { v: 1, seq, ts: now_ms(), session: session.into(), kind: kind.into(), chain: chain.map(str::to_string), data };
        let written = self.write(&event, secrets, rules);
        inner.subscribers.retain(|subscriber| subscriber.send(event.clone()).is_ok());
        written.map(|_| seq)
    }

    fn write(&self, event: &Event, secrets: &[String], rules: bool) -> std::io::Result<()> {
        let mut stored = event.clone();
        // Rewrite the payload only when something has to go, so the rest stays as sent.
        match serde_json::from_str::<serde_json::Value>(event.data.get()) {
            Ok(mut value) => {
                if log::redact(&mut value, secrets, rules) {
                    stored.data = to_raw_value(&value)?;
                }
            }
            // Too deeply nested to check, so it is not kept.
            Err(_) => stored.data = to_raw_value(log::REDACTED)?,
        }
        let path = self.path(&event.session);
        let line = serde_json::to_string(&stored)?;
        let mut writers = self.writers.lock().unwrap_or_else(|p| p.into_inner());
        if writers.len() >= MAX_OPEN && !writers.contains_key(&path) {
            writers.clear();
        }
        if !writers.contains_key(&path) {
            writers.insert(path.clone(), log::Writer::open(&path)?);
        }
        let writer = writers.get_mut(&path).expect("just inserted");
        match writer.append(&line, self.cap) {
            Ok(false) => Ok(()),
            Ok(true) => {
                // Close before the rewrite: Windows cannot rename over an open file.
                writers.remove(&path);
                log::trim(&path)
            }
            Err(e) => {
                // The file may be gone or broken. Reopen next time.
                writers.remove(&path);
                Err(e)
            }
        }
    }

    fn forget(&self, path: &Path) {
        self.writers.lock().unwrap_or_else(|p| p.into_inner()).remove(path);
    }

    /// A new receiver of everything published from now on.
    pub fn subscribe(&self) -> Receiver<Event> {
        let (send, receive) = channel();
        self.lock().subscribers.push(send);
        receive
    }

    /// Logged events with `seq >= from`, in order, and the last number handed out.
    /// Anything published later has a larger one, so a reader has no gap or overlap.
    pub fn replay(&self, only: Option<&HashSet<String>>, from: u64) -> (Vec<Event>, u64) {
        let inner = self.lock();
        let files: Vec<PathBuf> = match only {
            Some(ids) => ids.iter().map(|id| self.path(id)).collect(),
            None => fs::read_dir(log::log_dir(&self.data))
                .map(|entries| entries.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "jsonl")).collect())
                .unwrap_or_default(),
        };
        let mut events: Vec<Event> = files.iter().flat_map(|file| read_events(file)).filter(|e| e.seq >= from).collect();
        events.sort_by_key(|e| e.seq);
        (events, inner.next - 1)
    }

    pub fn events_of(&self, session: &str) -> Vec<Event> {
        let _inner = self.lock();
        read_events(&self.path(session))
    }

    pub fn delete(&self, session: &str) {
        let _inner = self.lock();
        let path = self.path(session);
        self.forget(&path);
        let _ = fs::remove_file(path);
    }
}
