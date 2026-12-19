//! Local organization file and chat-visit signals.
//!
//! Rust keeps `organization.json` (atomic rename, same idea as the terminal
//! session file) and tells the `ui` webview when the chat pane lands on a
//! grok.com conversation. The chat webview is never granted IPC. Query strings
//! and fragments are dropped before anything is stored or emitted, so a login
//! redirect cannot leave a token in the sidebar store.

use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Url};

const UI_LABEL: &str = "ui";
const STORE_NAME: &str = "organization.json";
const MAX_STORE: usize = 1024 * 1024;
const MAX_ITEMS: usize = 500;
const MAX_FOLDERS: usize = 100;
const MAX_DISMISSED: usize = 500;
const MAX_HIDDEN: usize = 500;
const POLL: Duration = Duration::from_millis(1200);
const TITLE_WAIT: Duration = Duration::from_secs(3);

const COLORS: &[&str] = &["blue", "green", "amber", "red", "slate", "sand"];
const GENERIC_TITLES: &[&str] = &["grok", "grok.com", "sign in", "log in", "login", "new chat", "home"];
const TITLE_SUFFIXES: &[&str] = &[" | grok", " - grok", " — grok", " · grok", " | xai", " - xai"];

struct Watch {
    pending_title: Option<String>,
    pending_at: Option<Instant>,
    /// Canonical URL currently showing, or empty when the pane is not on a conversation.
    last_seen: String,
    last_emit_url: String,
    last_emit_title: Option<String>,
    last_emit_at: Option<Instant>,
}

static WATCH: Mutex<Watch> = Mutex::new(Watch {
    pending_title: None,
    pending_at: None,
    last_seen: String::new(),
    last_emit_url: String::new(),
    last_emit_title: None,
    last_emit_at: None,
});

fn watch() -> std::sync::MutexGuard<'static, Watch> {
    WATCH.lock().unwrap_or_else(|poison| poison.into_inner())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VisitPayload {
    url: String,
    title: Option<String>,
    fallback_title: String,
}

pub fn store_path(data_dir: &Path) -> PathBuf {
    data_dir.join(STORE_NAME)
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn empty_store() -> String {
    r#"{"version":1,"items":[],"folders":[],"dismissed":[],"hiddenChats":[]}"#.to_string()
}

/// Canonical https://grok.com conversation, or None. The query and fragment are never copied.
pub fn conversation_url(url: &Url) -> Option<String> {
    if url.scheme() != "https" {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    if url.port().is_some_and(|port| port != 443) {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    if host != "grok.com" && host != "www.grok.com" {
        return None;
    }
    let parts: Vec<&str> = url.path_segments()?.filter(|part| !part.is_empty()).collect();
    if parts.len() != 2 {
        return None;
    }
    let head = parts[0];
    let id = parts[1];
    if head != "c" && head != "chat" {
        return None;
    }
    if !valid_conversation_id(id) {
        return None;
    }
    Some(format!("https://grok.com/{head}/{id}"))
}

/// #118: grok.com/bot/<id>, grok.com/project/<id>, or grok.com/bot/name.<key> for a
/// button-only bot. Query and fragment are dropped.
fn side_link_url(url: &Url) -> Option<String> {
    if url.scheme() != "https" {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    if url.port().is_some_and(|port| port != 443) {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    if host != "grok.com" && host != "www.grok.com" {
        return None;
    }
    let parts: Vec<&str> = url.path_segments()?.filter(|part| !part.is_empty()).collect();
    if parts.len() != 2 {
        return None;
    }
    let head = parts[0];
    if head != "bot" && head != "project" {
        return None;
    }
    let raw_path = url.path().trim_end_matches('/');
    let id = raw_path.rsplit('/').next()?;
    if id.is_empty() || id.len() > 300 {
        return None;
    }
    if !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b':' | b'.' | b'%' | b'+' | b'-')) {
        return None;
    }
    Some(format!("https://grok.com/{head}/{id}"))
}

pub fn fallback_title(canonical: &str) -> String {
    let id = canonical.rsplit('/').next().unwrap_or("chat");
    let short: String = id.chars().take(8).collect();
    format!("Chat {short}")
}

pub fn clean_document_title(raw: &str) -> Option<String> {
    let mut text = strip_controls(raw);
    let lower = text.to_lowercase();
    for suffix in TITLE_SUFFIXES {
        if lower.ends_with(suffix) {
            let suffix_chars = suffix.chars().count();
            let total = text.chars().count();
            if total >= suffix_chars {
                text = text.chars().take(total - suffix_chars).collect::<String>();
                text = text.trim().to_string();
            }
            break;
        }
    }
    if text.is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    if GENERIC_TITLES.iter().any(|name| *name == lower) {
        return None;
    }
    Some(clip_chars(&text, 200))
}

/// A navigation or a finished page load. Ignored unless it is a conversation.
pub fn on_chat_url(app: &AppHandle, url: &Url) {
    observe(app, url, false);
}

fn observe(app: &AppHandle, url: &Url, from_poll: bool) {
    let Some(canonical) = conversation_url(url) else {
        // Sub-frame loads share on_navigation. Only the top-level poll may
        // decide that the user left a conversation.
        if from_poll {
            watch().last_seen.clear();
        }
        return;
    };
    let first_sight = {
        let mut state = watch();
        let changed = state.last_seen != canonical;
        state.last_seen = canonical.clone();
        changed
    };
    // The poll only reports a visit when the conversation URL just changed.
    // Navigation hooks still report a repeat visit so lastOpened moves.
    if from_poll && !first_sight {
        return;
    }
    let title = if first_sight { take_pending_title() } else { None };
    publish(app, canonical, title, !from_poll);
}

/// Document title from the chat webview. A title that arrives just before the
/// SPA updates the URL is held briefly and applied to that next conversation.
pub fn on_chat_title(app: &AppHandle, url: &Url, raw_title: &str) {
    let useful = clean_document_title(raw_title);
    if let Some(canonical) = conversation_url(url) {
        {
            let mut state = watch();
            state.last_seen = canonical.clone();
            state.pending_title = None;
            state.pending_at = None;
        }
        publish(app, canonical, useful, true);
        return;
    }
    if let Some(title) = useful {
        let mut state = watch();
        state.pending_title = Some(title);
        state.pending_at = Some(Instant::now());
    }
}

pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        crate::pace::wait(&app, POLL);
        let Some(webview) = app.get_webview(crate::layout::CHAT) else {
            continue;
        };
        let Ok(url) = webview.url() else {
            continue;
        };
        observe(&app, &url, true);
    });
}

#[tauri::command]
pub fn org_store_load(app: AppHandle) -> Result<String, String> {
    read_store(&store_path(&data_dir(&app)?))
}

/// A bad file is moved aside. A file that cannot be read right now (locked, no
/// permission) is an error, so the caller does not replace it with an empty one.
fn read_store(path: &std::path::Path) -> Result<String, String> {
    let clean = match std::fs::read(path) {
        Ok(bytes) => String::from_utf8(bytes).ok().and_then(|body| sanitize_store(&body).ok()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(empty_store()),
        Err(error) => return Err(error.to_string()),
    };
    Ok(clean.unwrap_or_else(|| {
        let _ = std::fs::rename(path, path.with_extension("json.bak"));
        empty_store()
    }))
}

#[tauri::command]
pub fn org_store_save(app: AppHandle, body: String) -> Result<(), String> {
    let clean = sanitize_store(&body)?;
    let dir = data_dir(&app)?;
    let path = store_path(&dir);
    let tmp = dir.join(format!(".{STORE_NAME}.tmp"));
    std::fs::write(&tmp, clean.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn chat_open_url(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|_| "not a grok.com conversation".to_string())?;
    let canonical = conversation_url(&parsed).ok_or_else(|| "not a grok.com conversation".to_string())?;
    let target = Url::parse(&canonical).map_err(|_| "not a grok.com conversation".to_string())?;
    let webview = app
        .get_webview(crate::layout::CHAT)
        .ok_or_else(|| "chat pane is not open".to_string())?;
    crate::chat_switch::open(&webview, &target)?;
    Ok(())
}

pub fn sanitize_store(body: &str) -> Result<String, String> {
    if body.len() > MAX_STORE {
        return Err("organization store is too large".into());
    }
    let value: Value = serde_json::from_str(body).map_err(|_| "organization store must be JSON".to_string())?;
    if !value.is_object() {
        return Err("organization store must be a JSON object".into());
    }
    let items = value
        .get("items")
        .and_then(|entry| entry.as_array())
        .map(|rows| rows.iter().filter_map(clean_item).take(MAX_ITEMS).collect::<Vec<_>>())
        .unwrap_or_default();
    let folders = value
        .get("folders")
        .and_then(|entry| entry.as_array())
        .map(|rows| {
            rows.iter()
                .filter_map(clean_folder)
                .take(MAX_FOLDERS)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let dismissed = value
        .get("dismissed")
        .and_then(|entry| entry.as_array())
        .map(|rows| {
            let mut out: Vec<String> = Vec::new();
            for row in rows {
                if out.len() >= MAX_DISMISSED {
                    break;
                }
                let Some(id) = row.as_str() else { continue };
                if valid_item_id(id) && !out.iter().any(|seen| seen.as_str() == id) {
                    out.push(id.to_string());
                }
            }
            out
        })
        .unwrap_or_default();
    let items = dedupe_objects(items);
    let folders = dedupe_objects(folders);
    let hidden_chats = value
        .get("hiddenChats")
        .and_then(|entry| entry.as_array())
        .map(|rows| {
            let mut out: Vec<String> = Vec::new();
            for row in rows {
                if out.len() >= MAX_HIDDEN {
                    break;
                }
                let Some(id) = row.as_str() else { continue };
                if crate::history::valid_history_id(id) && !out.iter().any(|seen| seen.as_str() == id) {
                    out.push(id.to_string());
                }
            }
            out
        })
        .unwrap_or_default();
    Ok(json!({
        "version": 1,
        "items": items,
        "folders": folders,
        "dismissed": dismissed,
        "hiddenChats": hidden_chats,
    })
    .to_string())
}

fn publish(app: &AppHandle, url: String, title: Option<String>, force: bool) {
    {
        let mut state = watch();
        let effective = if title.is_some() { title.clone() } else { state.last_emit_title.clone() };
        let same = state.last_emit_url == url && state.last_emit_title == effective;
        let recent = state.last_emit_at.is_some_and(|at| at.elapsed() < Duration::from_millis(800));
        if same && (recent || !force) {
            return;
        }
        if !force && title.is_none() && state.last_emit_url == url && state.last_emit_title.is_some() {
            return;
        }
        let url_changed = state.last_emit_url != url;
        state.last_emit_url = url.clone();
        if title.is_some() || url_changed {
            state.last_emit_title = title.clone();
        }
        state.last_emit_at = Some(Instant::now());
    }
    let payload = VisitPayload {
        fallback_title: fallback_title(&url),
        url,
        title,
    };
    let _ = app.emit_to(UI_LABEL, "org-visit", &payload);
}

fn take_pending_title() -> Option<String> {
    let mut state = watch();
    let fresh = state
        .pending_at
        .is_some_and(|at| at.elapsed() < TITLE_WAIT);
    if !fresh {
        return None;
    }
    let title = state.pending_title.take();
    state.pending_at = None;
    title
}

fn clean_item(value: &Value) -> Option<Value> {
    let id = value.get("id")?.as_str()?;
    if !valid_item_id(id) {
        return None;
    }
    let kind = value.get("kind")?.as_str()?;
    if kind != "terminal" && kind != "chat" {
        return None;
    }
    let mut title = value.get("title").and_then(|entry| entry.as_str()).map(strip_controls).unwrap_or_default();
    if title.is_empty() {
        title = if kind == "terminal" { "New session".into() } else { "Chat".into() };
    }
    title = clip_chars(&title, 200);
    let mut item = json!({
        "id": id,
        "kind": kind,
        "title": title,
        "pinned": value.get("pinned").and_then(|entry| entry.as_bool()).unwrap_or(false),
        "lastOpened": clip_chars(
            &value.get("lastOpened").and_then(|entry| entry.as_str()).map(strip_controls).unwrap_or_default(),
            40,
        ),
    });
    if let Some(custom) = value.get("customTitle").and_then(|entry| entry.as_str()) {
        let custom = clip_chars(&strip_controls(custom), 200);
        if !custom.is_empty() {
            item["customTitle"] = json!(custom);
        }
    }
    if let Some(color) = clean_color(value.get("color")) {
        item["color"] = json!(color);
    }
    if let Some(folder_id) = value.get("folderId").and_then(|entry| entry.as_str()) {
        if valid_item_id(folder_id) {
            item["folderId"] = json!(folder_id);
        }
    }
    if kind == "chat" {
        let raw = value.get("url")?.as_str()?;
        let parsed = Url::parse(raw).ok()?;
        // #118: a pinned Bot or Project is kept as a chat item with a /bot/ or /project/ link.
        let canonical = conversation_url(&parsed).or_else(|| side_link_url(&parsed))?;
        item["url"] = json!(canonical);
    }
    Some(item)
}

fn clean_folder(value: &Value) -> Option<Value> {
    let id = value.get("id")?.as_str()?;
    if !valid_item_id(id) {
        return None;
    }
    let name = clip_chars(&strip_controls(value.get("name")?.as_str()?), 80);
    if name.is_empty() {
        return None;
    }
    let mut folder = json!({
        "id": id,
        "name": name,
        "collapsed": value.get("collapsed").and_then(|entry| entry.as_bool()).unwrap_or(false),
    });
    if let Some(color) = clean_color(value.get("color")) {
        folder["color"] = json!(color);
    }
    Some(folder)
}

fn clean_color(value: Option<&Value>) -> Option<&'static str> {
    let text = value?.as_str()?;
    COLORS.iter().copied().find(|color| *color == text)
}

fn dedupe_objects(rows: Vec<Value>) -> Vec<Value> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for row in rows {
        let Some(id) = row.get("id").and_then(|entry| entry.as_str()) else {
            continue;
        };
        if seen.iter().any(|known| known.as_str() == id) {
            continue;
        }
        seen.push(id.to_string());
        out.push(row);
    }
    out
}

fn valid_conversation_id(id: &str) -> bool {
    let len = id.chars().count();
    (6..=128).contains(&len)
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn valid_item_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id.bytes().all(|byte| byte.is_ascii_graphic() && byte != b'?' && byte != b'#' && byte != b'&')
}

fn strip_controls(raw: &str) -> String {
    raw.chars().filter(|ch| !ch.is_control()).collect::<String>().trim().to_string()
}

fn clip_chars(raw: &str, max: usize) -> String {
    raw.chars().take(max).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(raw: &str) -> Url {
        Url::parse(raw).unwrap()
    }

    #[test]
    fn an_unreadable_store_is_an_error_not_an_empty_store() {
        let dir = std::env::temp_dir().join(format!("gd-org-read-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(STORE_NAME);
        assert_eq!(read_store(&path).unwrap(), empty_store());
        // A directory in the way stands in for a locked or forbidden file.
        std::fs::create_dir_all(&path).unwrap();
        assert!(read_store(&path).is_err());
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, b"{half").unwrap();
        assert_eq!(read_store(&path).unwrap(), empty_store());
        assert!(dir.join("organization.json.bak").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn conversation_urls_drop_queries_and_reject_other_hosts() {
        let id = "59d01701-c1f2-4abc-8def-0123456789ab";
        let canonical = format!("https://grok.com/c/{id}");
        let leaked = parsed(&format!("{canonical}?sso=secret&token=abc#frag"));
        let got = conversation_url(&leaked).unwrap();
        assert_eq!(got, canonical);
        assert!(!got.contains("secret"));
        assert!(!got.contains('?'));
        assert_eq!(fallback_title(&got), "Chat 59d01701");

        assert!(conversation_url(&parsed("https://grok.com/")).is_none());
        assert!(conversation_url(&parsed("https://grok.com/chat")).is_none());
        assert!(conversation_url(&parsed("https://grok.com/share/abcdefgh")).is_none());
        assert!(conversation_url(&parsed("https://accounts.x.ai/sign-in")).is_none());
        assert!(conversation_url(&parsed("https://auth.grok.com/c/abcdefgh")).is_none());
        assert!(conversation_url(&parsed("https://evilgrok.com/c/abcdefgh")).is_none());
        assert!(conversation_url(&parsed("http://grok.com/c/abcdefgh")).is_none());
        assert_eq!(
            conversation_url(&parsed("https://www.grok.com/chat/abcdefgh")).as_deref(),
            Some("https://grok.com/chat/abcdefgh")
        );
    }

    #[test]
    fn document_titles_drop_the_site_suffix() {
        assert_eq!(clean_document_title("Plans | Grok").as_deref(), Some("Plans"));
        assert_eq!(clean_document_title("  Grok  "), None);
        assert_eq!(clean_document_title("Sign in"), None);
        assert_eq!(clean_document_title("Notes — Grok").as_deref(), Some("Notes"));
    }

    #[test]
    fn sanitize_keeps_pinned_bots_and_projects() {
        // #118: bot and project links survive a save; other hosts are still dropped.
        let raw = r#"{
            "items": [
                {"id": "bot:n:spock", "kind": "chat", "title": "Spock", "url": "https://grok.com/bot/name.spock", "pinned": true},
                {"id": "project:p1", "kind": "chat", "title": "Coding", "url": "https://grok.com/project/p1?x=1", "pinned": true},
                {"id": "bad-bot", "kind": "chat", "title": "Drop", "url": "https://example.com/bot/x"}
            ]
        }"#;
        let value: Value = serde_json::from_str(&sanitize_store(raw).unwrap()).unwrap();
        let items = value["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["url"], "https://grok.com/bot/name.spock");
        assert_eq!(items[0]["pinned"], true);
        assert_eq!(items[1]["url"], "https://grok.com/project/p1");
    }

    #[test]
    fn corrupt_or_non_object_store_is_rejected_without_echoing_it() {
        assert!(sanitize_store("{").is_err());
        assert!(sanitize_store("[]").is_err());
        assert!(sanitize_store(&format!("{{\"a\":\"{}\"}}", "x".repeat(MAX_STORE))).is_err());
        let err = sanitize_store("not json").unwrap_err();
        assert!(!err.contains("not json"));
    }

    #[test]
    fn sanitize_strips_tokens_and_keeps_items_when_folders_are_odd() {
        let raw = r#"{
            "version": 4,
            "surprise": true,
            "items": [
                {
                    "id": "chat:https://grok.com/c/abcdefgh",
                    "kind": "chat",
                    "title": "Keep",
                    "url": "https://grok.com/c/abcdefgh?sso=secret",
                    "pinned": true,
                    "color": "blue",
                    "folderId": "fld",
                    "lastOpened": "2026-12-02T00:00:00.000Z",
                    "notes": "do not keep"
                },
                {"id": "bad", "kind": "chat", "title": "Drop", "url": "https://example.com/c/abcdefgh"},
                {"id": "term-1", "kind": "terminal", "title": "Session", "url": "https://evil.example/?token=secret"}
            ],
            "folders": [{"id": "fld", "name": "Work", "collapsed": false, "color": "nope"}]
        }"#;
        let clean = sanitize_store(raw).unwrap();
        assert!(!clean.contains("secret"));
        assert!(!clean.contains("surprise"));
        assert!(clean.contains("\"hiddenChats\":[]") || clean.contains("\"hiddenChats\": []"));
        assert!(!clean.contains("evil.example"));
        let value: Value = serde_json::from_str(&clean).unwrap();
        assert_eq!(value["items"].as_array().unwrap().len(), 2);
        assert_eq!(value["items"][0]["url"], "https://grok.com/c/abcdefgh");
        assert_eq!(value["items"][0]["pinned"], true);
        assert_eq!(value["items"][0]["folderId"], "fld");
        assert!(value["items"][1].get("url").is_none());
        assert!(value["folders"][0].get("color").is_none());
        assert_eq!(value["version"], 1);
    }

    #[test]
    fn missing_fields_do_not_drop_a_terminal_row() {
        let clean = sanitize_store(r#"{"items":[{"id":"term-1","kind":"terminal"}]}"#).unwrap();
        let value: Value = serde_json::from_str(&clean).unwrap();
        assert_eq!(value["items"][0]["title"], "New session");
        assert_eq!(value["items"][0]["pinned"], false);
        assert!(value["folders"].as_array().unwrap().is_empty());
    }

    #[test]
    fn visits_are_addressed_to_the_ui_webview_only() {
        assert_eq!(UI_LABEL, crate::layout::UI);
        assert_ne!(UI_LABEL, crate::layout::CHAT);
    }
}
