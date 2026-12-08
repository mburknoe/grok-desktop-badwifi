//! Handing text between Terminal sessions and the grok.com chat (F-043), with a
//! person in the loop on both sides.
//!
//! The scripts are constants. The only value that goes into the page is the text
//! to add to the message box, as a JSON string literal. Nothing here presses
//! Send, clicks or sends a key: xAI's terms forbid bot access. What is read from
//! the page is read once, on the person's click, treated as untrusted, capped and
//! stripped, and shown by the `ui` webview as text. The chat webview has no IPC
//! and cannot push anything. These are `ui` commands; no agent tool reaches them.

use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, Url};

use crate::chat_tools::{self, CopyKind};
use crate::hub::messaging::MAX_MESSAGE;
use crate::hub::Hub;
use crate::layout::CHAT;

const FILL: &str = include_str!("handoff_fill.js");
const READ: &str = include_str!("handoff_read.js");
/// Characters asked of the page: over the byte cap, so a cut is noticed.
const READ_CHARS: usize = MAX_MESSAGE + 1;
/// The last-answer reader returns its own, larger, cap.
const MAX_REPLY_BYTES: usize = 8 * 1024 * 1024;

/// Plain text: line feeds and tabs are the only control characters kept, and the
/// characters that reorder text on screen go too.
pub fn clean(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .chars()
        .map(|c| if matches!(c, '\r' | '\u{2028}' | '\u{2029}') { '\n' } else { c })
        .filter(|&c| matches!(c, '\n' | '\t') || !(c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')))
        .collect()
}

/// Only grok.com itself, over https.
pub fn on_chat_host(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(url.host_str(), Some("grok.com" | "www.grok.com"))
}

pub fn fill_script(text: &str) -> String {
    let literal = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    format!("{FILL}({literal})")
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Source {
    Selection,
    Message,
    Answer,
}

impl Source {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "selection" => Some(Self::Selection),
            "message" => Some(Self::Message),
            "answer" => Some(Self::Answer),
            _ => None,
        }
    }
}

pub fn read_script(source: Source) -> String {
    match source {
        Source::Selection => format!("{READ}(\"selection\",{READ_CHARS})"),
        Source::Message => format!("{READ}(\"message\",{READ_CHARS})"),
        // The F-035 last-answer reader, as Copy last answer uses it.
        Source::Answer => chat_tools::copy_script(CopyKind::Answer),
    }
}

/// What came off the page, ready for the `ui` webview.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct ChatText {
    pub text: String,
    pub truncated: bool,
}

/// Strip and cap text from the page. Empty is nothing to send.
fn accept(raw: &str) -> Result<ChatText, &'static str> {
    let cleaned = clean(raw);
    let mut text = cleaned.trim();
    let truncated = text.len() > MAX_MESSAGE;
    if truncated {
        let mut end = MAX_MESSAGE;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text = &text[..end];
    }
    if text.is_empty() {
        return Err("none");
    }
    Ok(ChatText { text: text.into(), truncated })
}

fn status(value: &Value) -> Result<(), &'static str> {
    match value.get("status").and_then(Value::as_str) {
        Some("ok") => Ok(()),
        Some("offhost") => Err("offhost"),
        Some("nocomposer") => Err("nocomposer"),
        Some("none") => Err("none"),
        _ => Err("failed"),
    }
}

pub fn parse_read(source: Source, raw: &str) -> Result<ChatText, &'static str> {
    if source == Source::Answer {
        // An empty reply is a failed read, not a page without an answer.
        if serde_json::from_str::<Value>(raw).is_err() {
            return Err("failed");
        }
        return accept(&chat_tools::copied_text(raw).ok_or("none")?);
    }
    let value: Value = serde_json::from_str(raw).map_err(|_| "failed")?;
    status(&value)?;
    accept(value.get("text").and_then(Value::as_str).unwrap_or(""))
}

pub fn parse_fill(raw: &str) -> Result<(), &'static str> {
    status(&serde_json::from_str(raw).map_err(|_| "failed")?)
}

/// The text to add to the message box. Too long is refused, never cut.
pub fn outgoing(raw: &str) -> Result<String, &'static str> {
    let text = clean(raw).trim().to_string();
    if text.is_empty() {
        Err("empty")
    } else if text.len() > MAX_MESSAGE {
        Err("toolong")
    } else {
        Ok(text)
    }
}

fn require_grok(app: &AppHandle) -> Result<(), &'static str> {
    let url = app.get_webview(CHAT).and_then(|view| view.url().ok());
    if url.as_ref().is_some_and(on_chat_host) {
        Ok(())
    } else {
        Err("offhost")
    }
}

/// Add `text` to the grok.com message box for the person to send.
#[tauri::command]
pub async fn chat_fill(app: AppHandle, hub: State<'_, Arc<Hub>>, session: String, text: String) -> Result<(), String> {
    let hub = hub.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let text = outgoing(&text)?;
        require_grok(&app)?;
        parse_fill(&crate::history::eval_chat_capped(&app, fill_script(&text), 256))?;
        hub.note_handoff(&session, "chat", "composer", text.chars().count());
        Ok::<(), &'static str>(())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(str::to_string)
}

/// Read "selection", "message" or the last "answer" from the grok.com page.
#[tauri::command]
pub async fn chat_read(app: AppHandle, source: String) -> Result<ChatText, String> {
    let source = Source::parse(&source).ok_or_else(|| "failed".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        require_grok(&app)?;
        let raw = crate::history::eval_chat_capped(&app, read_script(source), MAX_REPLY_BYTES);
        parse_read(source, &raw)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(str::to_string)
}

/// The person put chat text into a session's input. Only the fact is logged; the
/// text is logged if and when they send it.
#[tauri::command]
pub fn handoff_draft(hub: State<Arc<Hub>>, session: String, chars: usize) {
    hub.note_handoff(&session, "session", "draft", chars);
}

#[cfg(test)]
mod tests;
