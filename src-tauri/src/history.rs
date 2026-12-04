//! Pull-only grok.com history bridge.
//!
//! The chat webview has no IPC. On a request from the `ui` webview, Rust
//! evaluates a fixed script in the chat webview and reads back a JSON string.
//! Page text is untrusted: size cap, allowlisted fields, then the `ui` webview.
//! Script parameters are code points or a small integer, never string literals.
//! Nothing from the page is logged.

use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url};

const CHAT: &str = "chat";
const MAX_EVAL: usize = 200_000;
const MAX_PAGE: usize = 60;
const MAX_CACHE: usize = 500;
const MAX_TITLE: usize = 300;
const MAX_SEARCH: usize = 80;
const MAX_TOKEN: usize = 200;
const MAX_WORKSPACES: usize = 8;
const MAX_INVENTORY: usize = 80;
const MAX_LABEL: usize = 80;
const CLICK_MAX: u32 = 79;
const PAGE_SIZE: u32 = 60;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Conv {
    pub id: String,
    pub title: String,
    pub starred: bool,
    pub create_time: String,
    pub modify_time: String,
    pub workspace_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    pub id: String,
    pub label: String,
    pub ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InventoryEntry {
    pub index: u32,
    pub label: String,
    pub href: String,
}

struct Cache {
    list: Vec<Conv>,
    list_next: String,
    list_kind: String,
    search_key: String,
    search: Vec<Conv>,
    search_next: String,
    last_phase: String,
    last_http: u16,
}

static CACHE: Mutex<Cache> = Mutex::new(Cache {
    list: Vec::new(),
    list_next: String::new(),
    list_kind: String::new(),
    search_key: String::new(),
    search: Vec::new(),
    search_next: String::new(),
    last_phase: String::new(),
    last_http: 0,
});

static PULL: Mutex<()> = Mutex::new(());

fn cache() -> std::sync::MutexGuard<'static, Cache> {
    CACHE.lock().unwrap_or_else(|err| err.into_inner())
}

pub fn valid_history_id(id: &str) -> bool {
    let len = id.len();
    (8..=80).contains(&len)
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn clean_search(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if out.chars().count() >= MAX_SEARCH {
            break;
        }
        let code = u32::from(ch);
        if code < 32 || (0x7f..=0x9f).contains(&code) || (0xd800..=0xdfff).contains(&code) || code > 0x10ffff {
            continue;
        }
        out.push(ch);
    }
    out.trim().to_string()
}

fn clean_token(raw: &str) -> String {
    let text = raw.trim();
    if text.is_empty() || text.len() > MAX_TOKEN {
        return String::new();
    }
    if text.bytes().all(|byte| (0x21..=0x7e).contains(&byte)) {
        text.to_string()
    } else {
        String::new()
    }
}

fn js_points(text: &str) -> String {
    let mut out = String::new();
    for (i, ch) in text.chars().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&u32::from(ch).to_string());
    }
    out
}

pub fn phase1_script(search: &str, token: &str) -> String {
    let search = clean_search(search);
    let token = clean_token(token);
    let mut script = String::from(PHASE1_HEAD);
    script.push_str(&js_points(&search));
    script.push_str(PHASE1_MID);
    script.push_str(&js_points(&token));
    script.push_str(PHASE1_TAIL);
    script.replacen("pageSize\",\"60\"", &format!("pageSize\",\"{PAGE_SIZE}\""), 1)
}

pub fn click_script(index: u32) -> Option<String> {
    if index > CLICK_MAX {
        return None;
    }
    let mut script = String::from(CLICK_HEAD);
    script.push_str(&index.to_string());
    script.push_str(CLICK_TAIL);
    Some(script)
}

const PHASE1_HEAD: &str = r####"(function(){var pick=function(body){var out={conversations:[],nextPageToken:"",known:false};if(!body||typeof body!=="object")return out;out.known=Array.isArray(body.conversations)||Array.isArray(body.textSearchMatches);var list=Array.isArray(body.conversations)?body.conversations:[];var matches=Array.isArray(body.textSearchMatches)?body.textSearchMatches:[];var rows=list;if(!rows.length){rows=[];for(var m=0;m<matches.length;m++){var hit=matches[m];if(hit&&hit.conversation)rows.push(hit.conversation);}}var cap=60;for(var i=0;i<rows.length&&out.conversations.length<cap;i++){var row=rows[i];if(!row||typeof row!=="object")continue;var workspaces=[];if(Array.isArray(row.workspaces)){for(var w=0;w<row.workspaces.length&&workspaces.length<8;w++){var ws=row.workspaces[w];if(ws&&typeof ws.workspaceId==="string")workspaces.push(ws.workspaceId);}}out.conversations.push({conversationId:typeof row.conversationId==="string"?row.conversationId:"",title:typeof row.title==="string"?row.title:"",starred:row.starred===true,createTime:typeof row.createTime==="string"?row.createTime:"",modifyTime:typeof row.modifyTime==="string"?row.modifyTime:"",workspaceIds:workspaces});}if(typeof body.nextPageToken==="string")out.nextPageToken=body.nextPageToken;return out;};try{var root=document.documentElement;if(!root)return "no-root";var search=String.fromCodePoint("####;

const PHASE1_MID: &str = r####");var token=String.fromCodePoint("####;

const PHASE1_TAIL: &str = r####");var params=new URLSearchParams();params.set("pageSize","60");if(search)params.set("searchQuery",search);if(token)params.set("pageToken",token);var slot={state:"pending",status:0,payload:null};root.gdHistoryPullV1=slot;fetch("/rest/app-chat/conversations?"+params.toString(),{method:"GET",credentials:"same-origin",cache:"no-store",headers:{accept:"application/json"}}).then(function(res){slot.status=res.status|0;if(!res.ok){slot.state="http";return null;}return res.json();}).then(function(body){if(slot.state==="http")return;slot.state="ok";slot.payload=pick(body);}).catch(function(){if(slot.state==="pending"){slot.state="error";slot.status=0;}});return "started";}catch(e){return "error";}})()"####;

const PHASE2: &str = r#"(function(){try{var root=document.documentElement;var slot=root&&root.gdHistoryPullV1;if(!slot)return "{\"state\":\"missing\"}";if(slot.state==="pending")return "{\"state\":\"pending\"}";var state=slot.state==="ok"||slot.state==="http"||slot.state==="error"?slot.state:"error";var status=slot.status|0;var payload=state==="ok"?slot.payload:null;try{delete root.gdHistoryPullV1;}catch(e){}return JSON.stringify({state:state,status:status,payload:payload});}catch(e){return "{\"state\":\"error\",\"status\":0,\"payload\":null}";}})()"#;

const DOM_SCRIPT: &str = r#"(function(){try{var out=[];var seen={};var cap=80;function add(id,title){if(!id||seen[id]||out.length>=cap)return;if(!/^[A-Za-z0-9_-]{8,80}$/.test(id))return;seen[id]=1;var text=(title||"").replace(/\s+/g," ").trim();if(text.length>300)text=text.slice(0,300);out.push({conversationId:id,title:text});}function fromHref(href){var match=(href||"").match(/^(?:https?:\/\/(?:www\.)?grok\.com)?\/(?:c|chat)\/([A-Za-z0-9_-]{8,80})\/?(?:[?#].*)?$/);return match?match[1]:"";}var labels=document.querySelectorAll("[data-sidebar-item-label]");for(var i=0;i<labels.length&&out.length<cap;i++){var el=labels[i];var link=el.closest("a[href]")||el.querySelector("a[href]");var href=link?(link.getAttribute("href")||""):"";var title=el.getAttribute("data-sidebar-item-label")||(el.textContent||"");add(fromHref(href),title);}var anchors=document.querySelectorAll("a[href]");for(var j=0;j<anchors.length&&out.length<cap;j++){var a=anchors[j];var title2=a.getAttribute("data-sidebar-item-label")||(a.textContent||"");add(fromHref(a.getAttribute("href")||""),title2);}return JSON.stringify(out);}catch(e){return "[]";}})()"#;

const DOM_SCROLL: &str = r#"(function(){try{var root=document.querySelector("[data-sidebar]");if(!root)return "missing";var best=root;var nodes=root.querySelectorAll("*");var n=nodes.length;if(n>2000)n=2000;for(var i=0;i<n;i++){var el=nodes[i];if(el.scrollHeight>el.clientHeight+8&&el.scrollHeight>=best.scrollHeight)best=el;}if(best.scrollHeight<=best.clientHeight+8)return "end";var before=best.scrollTop|0;var step=best.clientHeight>0?Math.floor(best.clientHeight*0.85):160;if(step<80)step=80;best.scrollTop=before+step;if((best.scrollTop|0)===before)return "end";return "moved";}catch(e){return "error";}})()"#;

const PROBE_SCRIPT: &str = r#"(function(){try{var entries=performance.getEntriesByType("resource");var paths=[];var seen={};var conversations=false;var cap=40;for(var i=0;i<entries.length;i++){var name=entries[i]&&entries[i].name?String(entries[i].name):"";var url;try{url=new URL(name,"https://grok.com");}catch(e){continue;}if(url.protocol!=="https:")continue;var host=(url.hostname||"").toLowerCase();if(host!=="grok.com"&&host!=="www.grok.com")continue;var path=url.pathname||"";if(path.indexOf("..")>=0)continue;if(path.slice(0,6)!=="/rest/")continue;if(path==="/rest/app-chat/conversations")conversations=true;if(!seen[path]&&paths.length<cap){seen[path]=1;paths.push(path);}}return JSON.stringify({paths:paths,conversations:conversations});}catch(e){return "{\"paths\":[],\"conversations\":false}";}})()"#;

const INVENTORY_SCRIPT: &str = r#"(function(){try{var nodes=document.querySelectorAll("[data-sidebar-item-label]");var out=[];var cap=80;for(var i=0;i<nodes.length&&i<cap;i++){var el=nodes[i];var label=(el.getAttribute("data-sidebar-item-label")||"").slice(0,80);var href="";var link=el.closest("a[href]")||el.querySelector("a[href]");if(link)href=(link.getAttribute("href")||"").slice(0,300);out.push({index:i,label:label,href:href});}return JSON.stringify(out);}catch(e){return "[]";}})()"#;

const CLICK_HEAD: &str = r#"(function(n){try{var nodes=document.querySelectorAll("[data-sidebar-item-label]");var el=nodes[n];if(!el||typeof el.click!=="function")return "missing";el.click();return "ok";}catch(e){return "error";}})("#;

const CLICK_TAIL: &str = ")";

pub fn safe_grok_url(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 300 {
        return None;
    }
    let absolute = if let Some(rest) = raw.strip_prefix('/') {
        if rest.starts_with('/') || rest.starts_with('\\') {
            return None;
        }
        format!("https://grok.com{raw}")
    } else {
        raw.to_string()
    };
    let url = Url::parse(&absolute).ok()?;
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
    let path = url.path();
    if path.split('/').any(|part| part == "..") || path.contains("//") {
        return None;
    }
    if path.len() > 200 {
        return None;
    }
    if !path
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'-' | b'_' | b'.' | b'~'))
    {
        return None;
    }
    let path = if path.len() > 1 { path.trim_end_matches('/') } else { path };
    Some(format!("https://grok.com{path}"))
}

fn strip_controls(raw: &str) -> String {
    raw.chars().filter(|ch| !ch.is_control()).collect::<String>().trim().to_string()
}

fn clip_chars(raw: &str, max: usize) -> String {
    raw.chars().take(max).collect()
}

fn clean_title(raw: &str) -> String {
    clip_chars(&strip_controls(raw), MAX_TITLE)
}

fn clean_iso(raw: &str) -> String {
    let text = strip_controls(raw);
    if text.is_empty() {
        return String::new();
    }
    if parse_unix(&text).is_some() {
        text
    } else {
        String::new()
    }
}

fn clean_workspace(raw: &str) -> Option<String> {
    if raw.len() > 80 || raw.is_empty() {
        return None;
    }
    if raw
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        Some(raw.to_string())
    } else {
        None
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Reason {
    phase: &'static str,
    http: u16,
}

fn reason_ok() -> Reason {
    Reason { phase: "", http: 0 }
}

fn reason_phase(phase: &'static str) -> Reason {
    Reason { phase, http: 0 }
}

fn reason_http(status: u64) -> Reason {
    let http = if (100..=599).contains(&status) { status as u16 } else { 0 };
    Reason { phase: "http", http }
}

enum Fetch {
    Page(Vec<Conv>, String),
    Empty,
    Fail(Reason),
}

fn validate_pull(raw: &str) -> Fetch {
    if raw.len() > MAX_EVAL {
        return Fetch::Fail(reason_phase("bad shape"));
    }
    let value: Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return Fetch::Fail(reason_phase("bad shape")),
    };
    let state = value.get("state").and_then(|entry| entry.as_str()).unwrap_or("");
    let status = value.get("status").and_then(|entry| entry.as_u64()).unwrap_or(0);
    if state == "http" {
        return Fetch::Fail(reason_http(status));
    }
    if state == "pending" {
        return Fetch::Fail(reason_phase("request pending"));
    }
    if state == "error" || state == "missing" {
        return Fetch::Fail(reason_phase("error"));
    }
    if state != "ok" || status > 599 {
        return Fetch::Fail(reason_phase("bad shape"));
    }
    let Some(payload) = value.get("payload").filter(|entry| entry.is_object()) else {
        return Fetch::Fail(reason_phase("bad shape"));
    };
    let known = match payload.get("known").and_then(|entry| entry.as_bool()) {
        Some(flag) => flag,
        None => {
            payload.get("conversations").is_some_and(|entry| entry.is_array())
                || payload.get("textSearchMatches").is_some_and(|entry| entry.is_array())
        }
    };
    if !known {
        return Fetch::Fail(reason_phase("bad shape"));
    }
    let rows = match payload.get("conversations") {
        None => Vec::new(),
        Some(entry) if entry.is_array() => entry.as_array().cloned().unwrap_or_default(),
        Some(_) => return Fetch::Fail(reason_phase("bad shape")),
    };
    let mut items = Vec::new();
    for row in rows {
        if items.len() >= MAX_PAGE {
            break;
        }
        if let Some(item) = clean_conv(&row) {
            if items.iter().any(|seen: &Conv| seen.id == item.id) {
                continue;
            }
            items.push(item);
        }
    }
    let next = payload
        .get("nextPageToken")
        .and_then(|entry| entry.as_str())
        .map(clean_token)
        .unwrap_or_default();
    if items.is_empty() {
        Fetch::Empty
    } else {
        Fetch::Page(items, next)
    }
}

fn clean_conv(row: &Value) -> Option<Conv> {
    let id = row.get("conversationId").and_then(|entry| entry.as_str())?;
    if !valid_history_id(id) {
        return None;
    }
    let mut workspaces = Vec::new();
    if let Some(list) = row.get("workspaceIds").and_then(|entry| entry.as_array()) {
        for entry in list {
            if workspaces.len() >= MAX_WORKSPACES {
                break;
            }
            let Some(text) = entry.as_str() else { continue };
            if let Some(id) = clean_workspace(text) {
                if !workspaces.contains(&id) {
                    workspaces.push(id);
                }
            }
        }
    }
    Some(Conv {
        id: id.to_string(),
        title: row.get("title").and_then(|entry| entry.as_str()).map(clean_title).unwrap_or_default(),
        starred: row.get("starred").and_then(|entry| entry.as_bool()).unwrap_or(false),
        create_time: row
            .get("createTime")
            .and_then(|entry| entry.as_str())
            .map(clean_iso)
            .unwrap_or_default(),
        modify_time: row
            .get("modifyTime")
            .and_then(|entry| entry.as_str())
            .map(clean_iso)
            .unwrap_or_default(),
        workspace_ids: workspaces,
    })
}

pub fn validate_dom(raw: &str) -> Vec<Conv> {
    if raw.len() > MAX_EVAL {
        return Vec::new();
    }
    let value: Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };
    let Some(rows) = value.as_array() else {
        return Vec::new();
    };
    let mut items: Vec<Conv> = Vec::new();
    for row in rows {
        if items.len() >= MAX_PAGE {
            break;
        }
        let Some(item) = clean_conv(row) else { continue };
        if items.iter().any(|seen| seen.id == item.id) {
            continue;
        }
        items.push(item);
    }
    items
}

pub fn validate_inventory(raw: &str) -> Vec<InventoryEntry> {
    if raw.len() > MAX_EVAL {
        return Vec::new();
    }
    let value: Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };
    let Some(rows) = value.as_array() else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for row in rows {
        if items.len() >= MAX_INVENTORY {
            break;
        }
        let Some(index) = row.get("index").and_then(|entry| entry.as_u64()) else {
            continue;
        };
        if index > CLICK_MAX as u64 {
            continue;
        }
        let label = row.get("label").and_then(|entry| entry.as_str()).map(clean_title).unwrap_or_default();
        let label = clip_chars(&label, MAX_LABEL);
        if label.is_empty() {
            continue;
        }
        let href = row
            .get("href")
            .and_then(|entry| entry.as_str())
            .and_then(safe_grok_url)
            .unwrap_or_default();
        // A conversation link belongs to history, not the entry inventory.
        if href_is_conversation(&href) {
            continue;
        }
        items.push(InventoryEntry {
            index: index as u32,
            label,
            href,
        });
    }
    items
}

fn href_is_conversation(href: &str) -> bool {
    let Some(path) = href.strip_prefix("https://grok.com/") else {
        return false;
    };
    let mut parts = path.split('/');
    let head = parts.next().unwrap_or("");
    let id = parts.next().unwrap_or("");
    (head == "c" || head == "chat") && valid_history_id(id) && parts.next().is_none()
}

fn stamp(item: &Conv) -> i64 {
    parse_unix(&item.modify_time)
        .or_else(|| parse_unix(&item.create_time))
        .unwrap_or(0)
}

fn merge_items(cache: &mut Vec<Conv>, page: Vec<Conv>) {
    for item in page {
        if let Some(existing) = cache.iter_mut().find(|seen| seen.id == item.id) {
            *existing = item;
        } else if cache.len() < MAX_CACHE {
            cache.push(item);
        }
    }
    cache.sort_by(|a, b| stamp(b).cmp(&stamp(a)).then_with(|| a.id.cmp(&b.id)));
    if cache.len() > MAX_CACHE {
        cache.truncate(MAX_CACHE);
    }
}

pub fn group_conversations(items: &[Conv], now_unix: i64, offset_secs: i32) -> Vec<Group> {
    let now_day = civil_day(now_unix, offset_secs);
    let mut buckets: Vec<(String, i64, Vec<String>)> = Vec::new();
    let mut indexed = items.iter().collect::<Vec<_>>();
    indexed.sort_by(|a, b| stamp(b).cmp(&stamp(a)).then_with(|| a.id.cmp(&b.id)));
    for item in indexed {
        let when = parse_unix(&item.modify_time).or_else(|| parse_unix(&item.create_time));
        let key = match when {
            Some(unix) => {
                let day = civil_day(unix, offset_secs);
                let age = now_day - day;
                if age <= 0 {
                    "today".to_string()
                } else if age == 1 {
                    "yesterday".to_string()
                } else if (2..=7).contains(&age) {
                    "week".to_string()
                } else if (8..=30).contains(&age) {
                    "month".to_string()
                } else {
                    let (y, m, _) = civil_ymd(unix, offset_secs);
                    format!("m-{y:04}-{m:02}")
                }
            }
            None => "history".to_string(),
        };
        if let Some(slot) = buckets.iter_mut().find(|bucket| bucket.0 == key) {
            slot.2.push(item.id.clone());
        } else {
            let rank = match key.as_str() {
                "today" => 0,
                "yesterday" => 1,
                "week" => 2,
                "month" => 3,
                "history" => 9_000_000_i64,
                _ => 4,
            };
            // Named months sort after the rolling buckets and newest first.
            let sort = if let Some(rest) = key.strip_prefix("m-") {
                let digits: String = rest.chars().filter(|ch| ch.is_ascii_digit()).collect();
                1_000_000 - digits.parse::<i64>().unwrap_or(0)
            } else {
                rank
            };
            buckets.push((key, sort, vec![item.id.clone()]));
        }
    }
    buckets.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    buckets
        .into_iter()
        .map(|(key, _, ids)| Group {
            id: key.clone(),
            label: group_label(&key),
            ids,
        })
        .collect()
}

fn group_label(id: &str) -> String {
    match id {
        "today" => "Today".into(),
        "yesterday" => "Yesterday".into(),
        "week" => "Previous 7 days".into(),
        "month" => "Previous 30 days".into(),
        "history" => "History".into(),
        _ => {
            if let Some(rest) = id.strip_prefix("m-") {
                let mut parts = rest.split('-');
                let year = parts.next().unwrap_or("");
                let month: usize = parts.next().unwrap_or("0").parse().unwrap_or(0);
                const MONTHS: [&str; 12] = [
                    "January",
                    "February",
                    "March",
                    "April",
                    "May",
                    "June",
                    "July",
                    "August",
                    "September",
                    "October",
                    "November",
                    "December",
                ];
                if (1..=12).contains(&month) && year.len() == 4 {
                    return format!("{} {year}", MONTHS[month - 1]);
                }
            }
            "History".into()
        }
    }
}

fn civil_day(unix: i64, offset_secs: i32) -> i64 {
    let shifted = unix.saturating_add(offset_secs as i64);
    if shifted >= 0 {
        shifted / 86400
    } else {
        (shifted - 86399) / 86400
    }
}

fn civil_ymd(unix: i64, offset_secs: i32) -> (i32, u32, u32) {
    civil_from_days(civil_day(unix, offset_secs))
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy as u64;
    era as i64 * 146097 + doe as i64 - 719468
}

fn civil_from_days(days: i64) -> (i32, u32, u32) {
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y as i32, m as u32, d as u32)
}

fn parse_unix(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    if bytes.len() < 20 {
        return None;
    }
    let year: i32 = std::str::from_utf8(bytes.get(0..4)?).ok()?.parse().ok()?;
    let month: u32 = std::str::from_utf8(bytes.get(5..7)?).ok()?.parse().ok()?;
    let day: u32 = std::str::from_utf8(bytes.get(8..10)?).ok()?.parse().ok()?;
    let hour: u32 = std::str::from_utf8(bytes.get(11..13)?).ok()?.parse().ok()?;
    let minute: u32 = std::str::from_utf8(bytes.get(14..16)?).ok()?.parse().ok()?;
    let second: u32 = std::str::from_utf8(bytes.get(17..19)?).ok()?.parse().ok()?;
    if bytes.get(4) != Some(&b'-')
        || bytes.get(7) != Some(&b'-')
        || bytes.get(10) != Some(&b'T')
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return None;
    }
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let mut index = 19;
    if bytes.get(index) == Some(&b'.') {
        index += 1;
        let start = index;
        while index < bytes.len() && bytes[index].is_ascii_digit() {
            index += 1;
        }
        if index == start || index - start > 9 {
            return None;
        }
    }
    let offset = if bytes.get(index) == Some(&b'Z') && index + 1 == bytes.len() {
        0
    } else if matches!(bytes.get(index), Some(&b'+') | Some(&b'-')) {
        let sign = if bytes[index] == b'-' { -1 } else { 1 };
        if bytes.len() != index + 6 || bytes.get(index + 3) != Some(&b':') {
            return None;
        }
        let oh: i32 = std::str::from_utf8(bytes.get(index + 1..index + 3)?).ok()?.parse().ok()?;
        let om: i32 = std::str::from_utf8(bytes.get(index + 4..index + 6)?).ok()?.parse().ok()?;
        if !(0..=23).contains(&oh) || !(0..=59).contains(&om) {
            return None;
        }
        sign * (oh * 3600 + om * 60)
    } else {
        return None;
    };
    let days = days_from_civil(year, month, day);
    Some(days * 86400 + hour as i64 * 3600 + minute as i64 * 60 + second as i64 - offset as i64)
}

fn conv_json(item: &Conv) -> Value {
    json!({
        "id": item.id,
        "title": item.title,
        "starred": item.starred,
        "createTime": item.create_time,
        "modifyTime": item.modify_time,
        "workspaceIds": item.workspace_ids,
    })
}

fn response(
    status: &str,
    source: &str,
    items: &[Conv],
    next: &str,
    now_unix: i64,
    offset: i32,
    reason: Reason,
) -> String {
    let groups = group_conversations(items, now_unix, offset);
    let http = if reason.phase == "http" { reason.http } else { 0 };
    json!({
        "status": status,
        "source": source,
        "reason": reason.phase,
        "httpStatus": http,
        "conversations": items.iter().map(conv_json).collect::<Vec<_>>(),
        "nextPageToken": next,
        "groups": groups.iter().map(|group| json!({
            "id": group.id,
            "label": group.label,
            "ids": group.ids,
        })).collect::<Vec<_>>(),
    })
    .to_string()
}

fn chat_on_grok(app: &AppHandle) -> bool {
    let Some(webview) = app.get_webview(CHAT) else {
        return false;
    };
    let Ok(url) = webview.url() else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    matches!(url.host_str().map(|host| host.to_ascii_lowercase()).as_deref(), Some("grok.com" | "www.grok.com"))
}

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|dur| dur.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(target_os = "linux")]
fn local_offset_secs(unix: i64) -> i32 {
    let stamp = unix as libc::time_t;
    let mut tm = unsafe { std::mem::zeroed::<libc::tm>() };
    if unsafe { libc::localtime_r(&stamp, &mut tm) }.is_null() {
        return 0;
    }
    tm.tm_gmtoff as i32
}

#[cfg(not(target_os = "linux"))]
fn local_offset_secs(_unix: i64) -> i32 {
    0
}

fn decode_eval(raw: String) -> String {
    if raw.len() > MAX_EVAL {
        return String::new();
    }
    let trimmed = raw.trim();
    if let Some(text) = trimmed.strip_prefix('"') {
        if let Ok(Value::String(decoded)) = serde_json::from_str::<Value>(trimmed) {
            if decoded.len() > MAX_EVAL {
                return String::new();
            }
            return decoded;
        }
        let _ = text;
    }
    trimmed.to_string()
}

fn eval_chat(app: &AppHandle, script: String) -> String {
    let (tx, rx) = std::sync::mpsc::channel();
    let app2 = app.clone();
    if app
        .run_on_main_thread(move || {
            let Some(webview) = app2.get_webview(CHAT) else {
                let _ = tx.send(String::new());
                return;
            };
            let tx_cb = tx.clone();
            let attached = webview.with_webview(move |platform| {
                dispatch_eval(platform, script, tx_cb);
            });
            if attached.is_err() {
                let _ = tx.send(String::new());
            }
        })
        .is_err()
    {
        return String::new();
    }
    decode_eval(rx.recv_timeout(Duration::from_secs(6)).unwrap_or_default())
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn dispatch_eval(platform: tauri::webview::PlatformWebview, script: String, tx: std::sync::mpsc::Sender<String>) {
    use javascriptcore::ValueExt;
    use webkit2gtk::WebViewExt;
    let view = platform.inner();
    view.evaluate_javascript(
        &script,
        None,
        None,
        None::<&webkit2gtk::gio::Cancellable>,
        move |result| {
            let text = match result {
                Ok(js) => js.to_str().to_string(),
                Err(_) => String::new(),
            };
            let _ = tx.send(text);
        },
    );
}

#[cfg(windows)]
fn dispatch_eval(platform: tauri::webview::PlatformWebview, script: String, tx: std::sync::mpsc::Sender<String>) {
    use webview2_com::ExecuteScriptCompletedHandler;
    use windows::core::HSTRING;
    let core = match unsafe { platform.controller().CoreWebView2() } {
        Ok(core) => core,
        Err(_) => {
            let _ = tx.send(String::new());
            return;
        }
    };
    let done = tx.clone();
    let handler = ExecuteScriptCompletedHandler::create(Box::new(move |_error, result| {
        let _ = done.send(result);
        Ok(())
    }));
    if unsafe { core.ExecuteScript(&HSTRING::from(script), &handler) }.is_err() {
        let _ = tx.send(String::new());
    }
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd",
    windows
)))]
fn dispatch_eval(_platform: tauri::webview::PlatformWebview, _script: String, tx: std::sync::mpsc::Sender<String>) {
    let _ = tx.send(String::new());
}

fn note_reason(reason: Reason) {
    let mut slot = cache();
    if reason.phase.is_empty() {
        slot.last_phase.clear();
        slot.last_http = 0;
        return;
    }
    slot.last_phase = reason.phase.to_string();
    slot.last_http = reason.http;
}

fn noted_reason() -> Reason {
    let slot = cache();
    let http = slot.last_http;
    let phase = match slot.last_phase.as_str() {
        "not on grok.com" => "not on grok.com",
        "request pending" => "request pending",
        "http" => "http",
        "error" => "error",
        "bad shape" => "bad shape",
        _ => "",
    };
    Reason {
        phase,
        http: if phase == "http" { http } else { 0 },
    }
}

fn clean_rest_path(raw: &str) -> Option<String> {
    if raw.len() < 7 || raw.len() > 86 {
        return None;
    }
    let rest = raw.strip_prefix("/rest/")?;
    if rest.is_empty() || rest.len() > 80 {
        return None;
    }
    if raw.contains("..")
        || raw.contains('?')
        || raw.contains('#')
        || raw.contains('\\')
        || raw.contains(':')
        || raw.contains('@')
    {
        return None;
    }
    if !raw
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'_' | b'.' | b'-'))
    {
        return None;
    }
    if raw.split('/').skip(1).any(|part| part.is_empty() || part == "." || part == "..") {
        return None;
    }
    Some(raw.to_string())
}

pub fn validate_probe(raw: &str) -> String {
    let fail = json!({"status":"error","paths":[],"conversations":false}).to_string();
    if raw.is_empty() || raw.len() > MAX_EVAL {
        return fail;
    }
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return fail;
    };
    let Some(list) = value.get("paths").and_then(|entry| entry.as_array()) else {
        return fail;
    };
    let mut paths = Vec::new();
    for entry in list {
        if paths.len() >= 40 {
            break;
        }
        let Some(text) = entry.as_str() else { continue };
        let Some(path) = clean_rest_path(text) else { continue };
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    let flagged = value.get("conversations").and_then(|entry| entry.as_bool()).unwrap_or(false);
    let conversations = flagged || paths.iter().any(|path| path == "/rest/app-chat/conversations");
    json!({"status":"ok","paths":paths,"conversations":conversations}).to_string()
}

fn fetch_api(app: &AppHandle, search: &str, token: &str) -> Fetch {
    let started = eval_chat(app, phase1_script(search, token));
    if started != "started" {
        return Fetch::Fail(reason_phase("error"));
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    std::thread::sleep(Duration::from_millis(50));
    while Instant::now() < deadline {
        let body = eval_chat(app, PHASE2.to_string());
        if body.is_empty() {
            return Fetch::Fail(reason_phase("error"));
        }
        let pending = serde_json::from_str::<Value>(&body).ok().and_then(|value| {
            value.get("state").and_then(|entry| entry.as_str()).map(|state| state == "pending")
        }) == Some(true);
        if pending {
            std::thread::sleep(Duration::from_millis(80));
            continue;
        }
        return validate_pull(&body);
    }
    Fetch::Fail(reason_phase("request pending"))
}

fn read_dom(app: &AppHandle) -> Vec<Conv> {
    validate_dom(&eval_chat(app, DOM_SCRIPT.to_string()))
}

fn scroll_dom(app: &AppHandle) -> &'static str {
    match eval_chat(app, DOM_SCROLL.to_string()).trim() {
        "moved" => "moved",
        "end" => "end",
        "missing" => "missing",
        _ => "error",
    }
}

fn collect_dom(app: &AppHandle, steps: usize, retry_empty: bool) -> (Vec<Conv>, bool) {
    let mut items = read_dom(app);
    if items.is_empty() && retry_empty {
        for _ in 0..5 {
            std::thread::sleep(Duration::from_millis(200));
            items = read_dom(app);
            if !items.is_empty() {
                break;
            }
        }
    }
    let mut more = false;
    let mut stale = 0u8;
    for _ in 0..steps {
        if scroll_dom(app) != "moved" {
            more = false;
            break;
        }
        std::thread::sleep(Duration::from_millis(120));
        let page = read_dom(app);
        let before = items.len();
        merge_items(&mut items, page);
        if items.len() >= MAX_CACHE {
            more = false;
            break;
        }
        if items.len() == before {
            stale += 1;
            if stale >= 2 {
                more = false;
                break;
            }
            more = true;
        } else {
            stale = 0;
            more = true;
        }
    }
    (items, more)
}

fn finish(status: &str, source: &str, items: &[Conv], next: &str, reason: Reason) -> String {
    let now = now_unix();
    let offset = local_offset_secs(now);
    response(status, source, items, next, now, offset, reason)
}

fn adopt_dom(app: &AppHandle, steps: usize, retry_empty: bool, reason: Reason) -> String {
    let (page, more) = collect_dom(app, steps, retry_empty);
    let mut slot = cache();
    if !page.is_empty() {
        merge_items(&mut slot.list, page);
        slot.list_kind = "dom".into();
        slot.list_next = if more { "dom".into() } else { String::new() };
    } else if slot.list_kind != "api" {
        slot.list_next = if more { "dom".into() } else { String::new() };
    }
    let items = slot.list.clone();
    let next = if slot.list_kind == "dom" { slot.list_next.clone() } else { String::new() };
    let source = if slot.list_kind == "dom" { "dom" } else { "api" };
    drop(slot);
    if items.is_empty() {
        finish("unavailable", "none", &[], "", reason)
    } else {
        finish("ok", source, &items, &next, reason)
    }
}

fn title_filter_list(reason: Reason) -> String {
    let slot = cache();
    let items = slot.list.clone();
    let next = if slot.list_kind == "dom" { slot.list_next.clone() } else { String::new() };
    drop(slot);
    if items.is_empty() {
        finish("unavailable", "none", &[], "", reason)
    } else {
        finish("ok", "dom", &items, &next, reason)
    }
}

#[tauri::command]
pub fn history_list(app: AppHandle, search: String, page_token: String) -> Result<String, String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    if !chat_on_grok(&app) {
        return Ok(finish(
            "off_host",
            "none",
            &[],
            "",
            reason_phase("not on grok.com"),
        ));
    }
    let search = clean_search(&search);
    let token = clean_token(&page_token);
    // "dom" is our paging word. It is never sent to the list endpoint.
    if token == "dom" {
        return Ok(adopt_dom(&app, 1, false, noted_reason()));
    }
    let fetched = fetch_api(&app, &search, &token);
    match fetched {
        Fetch::Page(items, next) => {
            let next = if next == token || next == "dom" { String::new() } else { next };
            note_reason(reason_ok());
            let mut slot = cache();
            if search.is_empty() {
                merge_items(&mut slot.list, items);
                slot.list_next = next;
                slot.list_kind = "api".into();
                let items = slot.list.clone();
                let next = slot.list_next.clone();
                drop(slot);
                Ok(finish("ok", "api", &items, &next, reason_ok()))
            } else {
                if slot.search_key != search {
                    slot.search_key = search;
                    slot.search.clear();
                }
                merge_items(&mut slot.search, items);
                slot.search_next = next;
                let items = slot.search.clone();
                let next = slot.search_next.clone();
                drop(slot);
                Ok(finish("ok", "api", &items, &next, reason_ok()))
            }
        }
        Fetch::Empty => {
            note_reason(reason_ok());
            let mut slot = cache();
            if search.is_empty() {
                if token.is_empty() && slot.list.is_empty() {
                    drop(slot);
                    return Ok(finish("ok", "api", &[], "", reason_ok()));
                }
                if !token.is_empty() {
                    slot.list_next.clear();
                }
                let items = slot.list.clone();
                let next = slot.list_next.clone();
                let source = if slot.list_kind == "dom" { "dom" } else { "api" };
                drop(slot);
                Ok(finish("ok", source, &items, &next, reason_ok()))
            } else {
                slot.search_key = search;
                slot.search.clear();
                slot.search_next.clear();
                drop(slot);
                Ok(finish("ok", "api", &[], "", reason_ok()))
            }
        }
        Fetch::Fail(reason) => {
            note_reason(reason);
            if !search.is_empty() {
                if !cache().list.is_empty() {
                    return Ok(title_filter_list(reason));
                }
                return Ok(adopt_dom(&app, 6, true, reason));
            }
            let (have, kind) = {
                let slot = cache();
                (!slot.list.is_empty(), slot.list_kind.clone())
            };
            if have && kind == "api" {
                let mut slot = cache();
                slot.list_next.clear();
                let items = slot.list.clone();
                drop(slot);
                return Ok(finish("ok", "api", &items, "", reason));
            }
            if have && kind == "dom" && token.is_empty() {
                let page = read_dom(&app);
                let mut slot = cache();
                if !page.is_empty() {
                    merge_items(&mut slot.list, page);
                }
                let items = slot.list.clone();
                let next = slot.list_next.clone();
                drop(slot);
                return Ok(finish("ok", "dom", &items, &next, reason));
            }
            // REST failed and there is no list yet. Read the hidden sidebar instead of copying request headers.
            Ok(adopt_dom(&app, 6, true, reason))
        }
    }
}

#[tauri::command]
pub fn history_probe(app: AppHandle) -> Result<String, String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    if !chat_on_grok(&app) {
        return Ok(json!({"status":"off_host","paths":[],"conversations":false}).to_string());
    }
    let raw = eval_chat(&app, PROBE_SCRIPT.to_string());
    if raw.is_empty() {
        return Ok(json!({"status":"error","paths":[],"conversations":false}).to_string());
    }
    Ok(validate_probe(&raw))
}

#[tauri::command]
pub fn history_inventory(app: AppHandle) -> Result<String, String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    if !chat_on_grok(&app) {
        return Ok(json!({"status":"off_host","entries":[]}).to_string());
    }
    let entries = validate_inventory(&eval_chat(&app, INVENTORY_SCRIPT.to_string()));
    Ok(json!({
        "status": "ok",
        "entries": entries.iter().map(|entry| json!({
            "index": entry.index,
            "label": entry.label,
            "href": entry.href,
        })).collect::<Vec<_>>(),
    })
    .to_string())
}

#[tauri::command]
pub fn history_click(app: AppHandle, index: u32) -> Result<(), String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    let Some(script) = click_script(index) else {
        return Err("missing sidebar entry".into());
    };
    if !chat_on_grok(&app) {
        return Err("chat pane is not on grok.com".into());
    }
    let result = eval_chat(&app, script);
    if result == "ok" {
        Ok(())
    } else {
        Err("missing sidebar entry".into())
    }
}

#[tauri::command]
pub fn history_open(app: AppHandle, url: String) -> Result<(), String> {
    let canonical = safe_grok_url(&url).ok_or_else(|| "not a grok.com page".to_string())?;
    let target = Url::parse(&canonical).map_err(|_| "not a grok.com page".to_string())?;
    let webview = app
        .get_webview(CHAT)
        .ok_or_else(|| "chat pane is not open".to_string())?;
    webview.navigate(target).map_err(|_| "could not open that page".to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(id: &str, title: &str, modify: &str) -> Conv {
        Conv {
            id: id.into(),
            title: title.into(),
            starred: false,
            create_time: modify.into(),
            modify_time: modify.into(),
            workspace_ids: vec![],
        }
    }

    #[test]
    fn pull_keeps_allowlisted_fields_and_drops_secrets() {
        let raw = r#"{"state":"ok","status":200,"payload":{"conversations":[{"conversationId":"abcd1234","title":"Hello\u0000 <b>there</b>","starred":true,"createTime":"2026-12-03T00:00:00Z","modifyTime":"not-a-time","workspaceIds":["ws_12345678","bad id","ws_12345678"],"cookie":"secret","authorization":"nope"}],"nextPageToken":"tok_123456","set-cookie":"no"}}"#;
        let Fetch::Page(items, next) = validate_pull(raw) else {
            panic!("expected a page");
        };
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "abcd1234");
        assert_eq!(items[0].title, "Hello <b>there</b>");
        assert!(items[0].starred);
        assert_eq!(items[0].create_time, "2026-12-03T00:00:00Z");
        assert_eq!(items[0].modify_time, "");
        assert_eq!(items[0].workspace_ids, vec!["ws_12345678".to_string()]);
        assert_eq!(next, "tok_123456");
        let encoded = serde_json::to_string(&items.iter().map(conv_json).collect::<Vec<_>>()).unwrap();
        assert!(!encoded.contains("secret"));
        assert!(!encoded.contains("nope"));
        assert!(!encoded.contains("set-cookie"));
    }

    #[test]
    fn pull_rejects_short_ids_oversize_bodies_and_http_errors() {
        let bad_id = r#"{"state":"ok","status":200,"payload":{"conversations":[{"conversationId":"short","title":"x"}]}}"#;
        assert!(matches!(validate_pull(bad_id), Fetch::Empty));
        assert!(matches!(
            validate_pull(r#"{"state":"http","status":401,"payload":null}"#),
            Fetch::Fail(Reason { phase: "http", http: 401 })
        ));
        let huge = "x".repeat(MAX_EVAL + 1);
        assert!(matches!(
            validate_pull(&huge),
            Fetch::Fail(Reason { phase: "bad shape", .. })
        ));
        let mut rows = String::from(r#"{"state":"ok","status":200,"payload":{"conversations":["#);
        for i in 0..80 {
            if i > 0 {
                rows.push(',');
            }
            rows.push_str(&format!(r#"{{"conversationId":"item{i:04}xxxx","title":"t"}}"#));
        }
        rows.push_str("]}}");
        let Fetch::Page(items, _) = validate_pull(&rows) else {
            panic!("expected a page");
        };
        assert_eq!(items.len(), MAX_PAGE);
    }

    #[test]
    fn dom_and_inventory_drop_conversation_links_and_bad_hrefs() {
        let dom = validate_dom(
            r#"[{"conversationId":"abcd1234","title":"Plans"},{"conversationId":"nope","title":"x"},{"conversationId":"abcd1234","title":"dup"}]"#,
        );
        assert_eq!(dom.len(), 1);
        assert_eq!(dom[0].title, "Plans");
        let entries = validate_inventory(
            r#"[
                {"index":0,"label":"Projects","href":"https://grok.com/project?token=secret"},
                {"index":1,"label":"Chat","href":"https://grok.com/c/abcd1234"},
                {"index":2,"label":"Help","href":"https://evil.example/help"},
                {"index":3,"label":"Imagine","href":"/imagine"},
                {"index":99,"label":"Too far","href":"/x"}
            ]"#,
        );
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].href, "https://grok.com/project");
        assert!(!entries.iter().any(|entry| entry.href.contains("secret") || entry.href.contains("abcd1234")));
        assert_eq!(entries[1].label, "Help");
        assert_eq!(entries[1].href, "");
        assert_eq!(entries[2].href, "https://grok.com/imagine");
    }

    #[test]
    fn scripts_encode_parameters_as_code_points() {
        let script = phase1_script("hello\";alert(1)", "tok_1234");
        assert!(script.contains("/rest/app-chat/conversations"));
        assert!(script.contains("pageSize"));
        assert!(script.contains("searchQuery"));
        assert!(script.contains("pageToken"));
        assert!(script.contains("conversationId"));
        assert!(script.contains("textSearchMatches"));
        assert!(script.contains("workspaceId"));
        assert!(script.contains("nextPageToken"));
        assert!(script.contains("starred"));
        assert!(script.contains("createTime"));
        assert!(script.contains("modifyTime"));
        assert!(script.contains("104,101,108,108,111"));
        assert!(!script.contains("alert(1)"));
        assert_eq!(PAGE_SIZE, 60);
        assert!(click_script(3).unwrap().ends_with(")(3)"));
        assert!(click_script(80).is_none());
        assert!(safe_grok_url("https://grok.com/project").is_some());
        assert!(safe_grok_url("https://accounts.google.com/").is_none());
        assert!(safe_grok_url("https://grok.com.evil.io/project").is_none());
        assert_eq!(
            safe_grok_url("https://www.grok.com/library?x=secret#frag").as_deref(),
            Some("https://grok.com/library")
        );
    }

    #[test]
    fn grouping_uses_today_yesterday_week_month_and_named_months() {
        let now = parse_unix("2026-12-03T12:00:00Z").unwrap();
        assert_eq!(civil_ymd(now, 0), (2026, 12, 3));
        assert_eq!(
            parse_unix("2026-12-03T07:00:00-05:00"),
            parse_unix("2026-12-03T12:00:00Z")
        );
        let items = vec![
            sample("today111", "Today", "2026-12-03T01:00:00Z"),
            sample("yester11", "Yesterday", "2026-12-02T23:00:00Z"),
            sample("week1111", "Week", "2026-11-30T12:00:00Z"),
            sample("month111", "Month", "2026-11-20T12:00:00Z"),
            sample("older111", "Older", "2026-10-01T12:00:00Z"),
            sample("nodate11", "Plain", ""),
        ];
        let groups = group_conversations(&items, now, 0);
        let labels: Vec<_> = groups.iter().map(|group| group.label.as_str()).collect();
        assert_eq!(
            labels,
            vec![
                "Today",
                "Yesterday",
                "Previous 7 days",
                "Previous 30 days",
                "October 2026",
                "History"
            ]
        );
        assert_eq!(groups[0].ids, vec!["today111".to_string()]);
        assert_eq!(groups[4].id, "m-2026-10");
        assert_eq!(groups[5].ids, vec!["nodate11".to_string()]);
    }

    #[test]
    fn offsets_move_the_local_day_bucket() {
        let now = parse_unix("2026-12-03T02:00:00Z").unwrap();
        let items = vec![sample("late1111", "Late", "2026-12-02T23:30:00Z")];
        let utc = group_conversations(&items, now, 0);
        assert_eq!(utc[0].label, "Yesterday");
        // UTC+14 puts 2026-12-02 23:30 on the local morning of the 3rd, same as "now".
        let ahead = group_conversations(&items, now, 14 * 3600);
        assert_eq!(ahead[0].label, "Today");
    }

    #[test]
    fn reasons_are_phase_words_and_probe_paths_stay_on_rest() {
        assert!(matches!(
            validate_pull(r#"{"state":"ok","status":200,"payload":{"conversations":[],"known":false,"title":"Secret chat"}}"#),
            Fetch::Fail(Reason { phase: "bad shape", .. })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"ok","status":200,"payload":{"conversations":[],"known":true}}"#),
            Fetch::Empty
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"error","status":0,"payload":null}"#),
            Fetch::Fail(Reason { phase: "error", .. })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"missing"}"#),
            Fetch::Fail(Reason { phase: "error", .. })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"pending","status":0}"#),
            Fetch::Fail(Reason { phase: "request pending", .. })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"weird"}"#),
            Fetch::Fail(Reason { phase: "bad shape", .. })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"http","status":99,"payload":null}"#),
            Fetch::Fail(Reason { phase: "http", http: 0 })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"http","status":600,"payload":null}"#),
            Fetch::Fail(Reason { phase: "http", http: 0 })
        ));
        assert!(matches!(
            validate_pull(r#"{"state":"ok","status":200,"payload":{"conversations":{"id":"abcd1234"},"known":true}}"#),
            Fetch::Fail(Reason { phase: "bad shape", .. })
        ));
        let body = finish("unavailable", "none", &[], "", reason_http(401));
        assert!(body.contains("\"reason\":\"http\""));
        assert!(body.contains("\"httpStatus\":401"));
        assert!(!body.contains("Secret"));
        assert!(!body.contains("title"));
        let probe = validate_probe(
            r#"{"paths":["/rest/app-chat/conversations","/rest/app-chat/conversations?x=1","https://grok.com/rest/x","/rest/../secret","/v1/models","/rest/app-chat/conversations/new","/rest/a b","/rest//double"],"conversations":false,"cookie":"nope"}"#,
        );
        let value: Value = serde_json::from_str(&probe).unwrap();
        assert_eq!(value["status"], "ok");
        let texts: Vec<_> = value["paths"].as_array().unwrap().iter().filter_map(|entry| entry.as_str()).collect();
        assert_eq!(
            texts,
            vec!["/rest/app-chat/conversations", "/rest/app-chat/conversations/new"]
        );
        assert_eq!(value["conversations"], true);
        assert!(!probe.contains("nope"));
        assert!(!probe.contains("secret"));
        let flagged: Value = serde_json::from_str(&validate_probe(r#"{"paths":["/rest/other"],"conversations":true}"#)).unwrap();
        assert_eq!(flagged["conversations"], true);
        assert_eq!(flagged["paths"][0], "/rest/other");
        let lying: Value = serde_json::from_str(&validate_probe(r#"{"paths":["/rest/other"],"conversations":"yes"}"#)).unwrap();
        assert_eq!(lying["conversations"], false);
        assert!(PROBE_SCRIPT.contains("getEntriesByType"));
        assert!(PROBE_SCRIPT.contains("/rest/"));
        assert!(DOM_SCROLL.contains("[data-sidebar]"));
        assert!(DOM_SCRIPT.contains("data-sidebar-item-label"));
        assert!(!DOM_SCROLL.contains("statsig"));
        assert!(!PROBE_SCRIPT.contains("statsig"));
    }
}
