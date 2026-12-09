//! The per-session JSONL event log in `<data>/hub/log/`, and what is scrubbed
//! before anything is written to it.

use serde_json::Value;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// Per session. Past this the oldest half is dropped.
pub const MAX_BYTES: u64 = 16 * 1024 * 1024;
pub const REDACTED: &str = "[redacted]";

/// Today's rules (`scrub` in protocol.ts): auth files, tokens, keys and auth headers.
pub fn sensitive(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    ["auth.json", "access_token", "refresh_token", "apikey", "api_key", "api-key"].iter().any(|needle| lower.contains(needle))
        || followed(&lower, "authorization:", false)
        || followed(&lower, "bearer", true)
}

/// `word`, then whitespace (required when `spaced`), then something else.
fn followed(text: &str, word: &str, spaced: bool) -> bool {
    text.match_indices(word).any(|(at, _)| {
        let rest = &text[at + word.len()..];
        let trimmed = rest.trim_start();
        !trimmed.is_empty() && (!spaced || trimmed.len() < rest.len())
    })
}

/// An object key whose value is a credential whatever it looks like.
fn sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    sensitive(&lower) || lower == "authorization" || lower == "bearer"
}

fn holds(text: &str, secrets: &[String]) -> bool {
    secrets.iter().any(|secret| text.contains(secret.as_str()))
}

/// Replace what must not be written. `rules` off checks only the secret values.
/// Returns whether anything changed.
pub fn redact(value: &mut Value, secrets: &[String], rules: bool) -> bool {
    match value {
        Value::String(text) => {
            let hit = text != REDACTED && ((rules && sensitive(text)) || holds(text, secrets));
            if hit {
                *text = REDACTED.into();
            }
            hit
        }
        Value::Array(items) => items.iter_mut().fold(false, |hit, item| redact(item, secrets, rules) | hit),
        Value::Object(map) => {
            let mut hit = false;
            let leaked: Vec<String> = map.keys().filter(|key| holds(key, secrets)).cloned().collect();
            for key in leaked {
                map.remove(&key);
                hit = true;
            }
            for (key, item) in map.iter_mut() {
                if rules && sensitive_key(key) && (item.is_string() || item.is_object() || item.is_array()) {
                    if item.as_str() != Some(REDACTED) {
                        *item = Value::String(REDACTED.into());
                        hit = true;
                    }
                } else {
                    hit |= redact(item, secrets, rules);
                }
            }
            hit
        }
        _ => false,
    }
}

/// The file name for a session. Ids are UUIDs, with or without `ses_`; anything
/// else is spelled in hex so it cannot leave the folder.
pub fn file_name(session: &str) -> String {
    let plain = !session.is_empty()
        && session.len() <= 80
        && session.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if plain {
        format!("{session}.jsonl")
    } else {
        let hex: String = session.bytes().take(60).map(|b| format!("{b:02x}")).collect();
        format!("x.{hex}.jsonl")
    }
}

pub fn log_dir(data: &Path) -> PathBuf {
    data.join("hub").join("log")
}

/// An open log file with its length tracked, so a line costs one write and no
/// open, `metadata` or read-back. Opening checks once for a line torn by a crash.
pub struct Writer {
    file: fs::File,
    len: u64,
    torn: bool,
}

impl Writer {
    pub fn open(path: &Path) -> std::io::Result<Self> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut file = fs::OpenOptions::new().create(true).read(true).append(true).open(path)?;
        let len = file.metadata()?.len();
        let mut torn = false;
        if len > 0 {
            let mut last = [0u8; 1];
            file.seek(SeekFrom::End(-1))?;
            file.read_exact(&mut last)?;
            torn = last[0] != b'\n';
        }
        Ok(Writer { file, len, torn })
    }

    /// Write one line in a single call. Returns whether the file passed `cap`,
    /// so the caller can close it and `trim`.
    pub fn append(&mut self, line: &str, cap: u64) -> std::io::Result<bool> {
        let mut out = Vec::with_capacity(line.len() + 2);
        // A line torn by a crash must not swallow this one.
        if self.torn {
            out.push(b'\n');
        }
        out.extend_from_slice(line.as_bytes());
        out.push(b'\n');
        // Append mode: a failed or short write may have left part of the line.
        if let Err(e) = self.file.write_all(&out) {
            self.torn = true;
            return Err(e);
        }
        self.torn = false;
        self.len += out.len() as u64;
        Ok(self.len > cap)
    }
}

/// Drop the oldest half of the file at `path`. Close any `Writer` on it first.
pub fn trim(path: &Path) -> std::io::Result<()> {
    drop_oldest_half(path)
}

/// Append one line, then drop the oldest half if the file passed `cap`. One-shot form for tests.
#[cfg(test)]
pub fn append(path: &Path, line: &str, cap: u64) -> std::io::Result<()> {
    let mut writer = Writer::open(path)?;
    let over = writer.append(line, cap)?;
    drop(writer);
    if over {
        trim(path)?;
    }
    Ok(())
}

fn drop_oldest_half(path: &Path) -> std::io::Result<()> {
    let body = fs::read(path)?;
    let half = body.len() / 2;
    let start = body[half..].iter().position(|b| *b == b'\n').map_or(body.len(), |i| half + i + 1);
    // One line bigger than half the cap: keep it, it is the newest.
    let start = if start >= body.len() {
        body[..body.len() - 1].iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1)
    } else {
        start
    };
    replace(path, &body[start..])
}

/// Write through a temporary file so a crash leaves the old one.
pub fn replace(path: &Path, body: &[u8]) -> std::io::Result<()> {
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, body)?;
    fs::rename(&tmp, path)
}
