//! Pull-only grok.com history bridge.
//!
//! The chat webview has no IPC. On a request from the `ui` webview, Rust
//! evaluates a fixed script in the chat webview and reads back a JSON string.
//! Page text is untrusted: size cap, allowlisted fields, then the `ui` webview.
//! Script parameters are code points or a small integer, never string literals.
//! Nothing from the page is logged.

use serde_json::{json, Value};
use std::sync::{Mutex, OnceLock};
use std::thread::ThreadId;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Url};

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
    /// "bot" when the wire kind is the allowlisted bot enum. Anything else is empty.
    pub kind: String,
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
    /// "bots", "projects", "chats", or empty. Taken from the nearest section header.
    pub section: String,
    /// Bots only (F-074): "working", "attention", "unread", "idle" or "unknown".
    pub status: String,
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

/// Thread that runs Tauri `setup`. `eval_chat` posts work with
/// `run_on_main_thread` and then waits, so a call on this thread never runs.
static MAIN_THREAD: OnceLock<ThreadId> = OnceLock::new();

pub fn note_main_thread() {
    let _ = MAIN_THREAD.set(std::thread::current().id());
}

fn caller_is_main_thread() -> bool {
    thread_is_main(MAIN_THREAD.get().copied(), std::thread::current().id())
}

fn thread_is_main(recorded: Option<ThreadId>, current: ThreadId) -> bool {
    recorded.is_some_and(|id| id == current)
}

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

const PHASE1_HEAD: &str = r####"(function(){var pick=function(body){var out={conversations:[],nextPageToken:"",known:false};if(!body||typeof body!=="object")return out;out.known=Array.isArray(body.conversations)||Array.isArray(body.textSearchMatches);var list=Array.isArray(body.conversations)?body.conversations:[];var matches=Array.isArray(body.textSearchMatches)?body.textSearchMatches:[];var rows=list;if(!rows.length){rows=[];for(var m=0;m<matches.length;m++){var hit=matches[m];if(hit&&hit.conversation)rows.push(hit.conversation);}}var cap=60;for(var i=0;i<rows.length&&out.conversations.length<cap;i++){var row=rows[i];if(!row||typeof row!=="object")continue;var workspaces=[];if(Array.isArray(row.workspaces)){for(var w=0;w<row.workspaces.length&&workspaces.length<8;w++){var ws=row.workspaces[w];if(ws&&typeof ws.workspaceId==="string")workspaces.push(ws.workspaceId);}}out.conversations.push({conversationId:typeof row.conversationId==="string"?row.conversationId:"",title:typeof row.title==="string"?row.title:"",starred:row.starred===true,createTime:typeof row.createTime==="string"?row.createTime:"",modifyTime:typeof row.modifyTime==="string"?row.modifyTime:"",workspaceIds:workspaces,kind:typeof row.kind==="string"?row.kind:""});}if(typeof body.nextPageToken==="string")out.nextPageToken=body.nextPageToken;return out;};try{var root=document.documentElement;if(!root)return "no-root";var search=String.fromCodePoint("####;

const PHASE1_MID: &str = r####");var token=String.fromCodePoint("####;

const PHASE1_TAIL: &str = r####");var params=new URLSearchParams();params.set("pageSize","60");if(search)params.set("searchQuery",search);if(token)params.set("pageToken",token);var href="";try{href=String(location.href||"");}catch(e1){href="";}var origin="";try{origin=String(location.origin||"");}catch(e2){origin="";}var docReady="";try{docReady=String(document.readyState||"");}catch(e3){docReady="";}if(href.indexOf("@")>=0||(origin!=="https://grok.com"&&origin!=="https://www.grok.com")||(docReady!=="interactive"&&docReady!=="complete")){return JSON.stringify({state:"not-ready",errorName:"",errorMessage:""});}var slot={state:"pending",status:0,payload:null,errorName:"",errorMessage:""};root.gdHistoryPullV1=slot;fetch(origin+"/rest/app-chat/conversations?"+params.toString(),{method:"GET",credentials:"same-origin",cache:"no-store"}).then(function(res){slot.status=res.status|0;if(!res.ok){slot.state="http";return null;}return res.json();}).then(function(body){if(slot.state==="http")return;slot.state="ok";slot.payload=pick(body);}).catch(function(err){if(slot.state!=="pending")return;slot.state="error";slot.status=0;slot.errorName=(err&&typeof err.name==="string")?err.name.slice(0,40):"Error";slot.errorMessage=(err&&typeof err.message==="string")?err.message.slice(0,160):"";});return "started";}catch(e){var n=(e&&typeof e.name==="string")?e.name.slice(0,40):"Error";var m=(e&&typeof e.message==="string")?e.message.slice(0,160):"";return JSON.stringify({state:"script",errorName:n,errorMessage:m});}})()"####;

const PHASE2: &str = r#"(function(){try{var root=document.documentElement;var slot=root&&root.gdHistoryPullV1;if(!slot)return "{\"state\":\"missing\",\"status\":0,\"payload\":null,\"errorName\":\"\",\"errorMessage\":\"\"}";if(slot.state==="pending")return "{\"state\":\"pending\",\"status\":0,\"payload\":null,\"errorName\":\"\",\"errorMessage\":\"\"}";var state=slot.state==="ok"||slot.state==="http"||slot.state==="error"?slot.state:"error";var status=slot.status|0;var payload=state==="ok"?slot.payload:null;var name=typeof slot.errorName==="string"?slot.errorName.slice(0,40):"";var msg=typeof slot.errorMessage==="string"?slot.errorMessage.slice(0,160):"";try{delete root.gdHistoryPullV1;}catch(e){}return JSON.stringify({state:state,status:status,payload:payload,errorName:name,errorMessage:msg});}catch(e){var n=(e&&e.name)?String(e.name).slice(0,40):"Error";var m=(e&&e.message)?String(e.message).slice(0,160):"";return JSON.stringify({state:"error",status:0,payload:null,errorName:n,errorMessage:m});}})()"#;

const READY_SCRIPT: &str = r#"(function(){try{var s=document.readyState||"";if(s==="loading"||s==="interactive"||s==="complete")return s;return "missing";}catch(e){return "missing";}})()"#;

const DOM_SCRIPT: &str = r#"(function(){try{var ready="missing";try{var rs=document.readyState||"";if(rs==="loading"||rs==="interactive"||rs==="complete")ready=rs;}catch(e0){}function fromHref(href){var match=(href||"").match(/^(?:https?:\/\/(?:www\.)?grok\.com)?\/(?:c|chat)\/([A-Za-z0-9_-]{8,80})\/?(?:[?#].*)?$/);return match?match[1]:"";}function loose(href){return /\/(?:c|chat)\//.test(href||"");}var root=document.querySelector("[data-sidebar]")||document.querySelector("[data-gd-grok-sidebar]");if(!root){var label=document.querySelector("[data-sidebar-item-label]");if(label)root=label.closest("nav,aside,[role='navigation']")||label.parentElement;}var scope=root||document;var out=[];var seen={};var cap=80;var candidates=0;function add(id,title){if(!id||seen[id]||out.length>=cap)return;if(!/^[A-Za-z0-9_-]{8,80}$/.test(id))return;seen[id]=1;var text=(title||"").replace(/\s+/g," ").trim();if(text.length>300)text=text.slice(0,300);out.push({conversationId:id,title:text});}function scan(node){if(!node||!node.querySelectorAll)return;var anchors=node.querySelectorAll("a[href]");for(var j=0;j<anchors.length;j++){var href=anchors[j].getAttribute("href")||"";if(!loose(href))continue;candidates++;add(fromHref(href),anchors[j].getAttribute("data-sidebar-item-label")||(anchors[j].textContent||""));}}scan(scope);if(root&&candidates===0)scan(document);var step="ok";if(out.length===0){if(!root)step="root";else if(candidates===0)step="links";else step="filtered";}return JSON.stringify({items:out,candidates:candidates,step:step,readyState:ready});}catch(e){return "{\"items\":[],\"candidates\":0,\"step\":\"root\",\"readyState\":\"missing\"}";}})()"#;

const DOM_SCROLL: &str = r#"(function(){try{var root=document.querySelector("[data-sidebar]")||document.querySelector("[data-gd-grok-sidebar]");if(!root){var link=document.querySelector("a[href*='/c/'],a[href*='/chat/']");if(link)root=link.closest("nav,aside,[role='navigation']")||link.parentElement;}if(!root)return "missing";var best=root;var nodes=root.querySelectorAll("*");var n=nodes.length;if(n>2000)n=2000;for(var i=0;i<n;i++){var el=nodes[i];if(el.scrollHeight>el.clientHeight+8&&el.scrollHeight>=best.scrollHeight)best=el;}if(best.scrollHeight<=best.clientHeight+8)return "end";var before=best.scrollTop|0;var step=best.clientHeight>0?Math.floor(best.clientHeight*0.85):160;if(step<80)step=80;best.scrollTop=before+step;if((best.scrollTop|0)===before)return "end";return "moved";}catch(e){return "error";}})()"#;

const PROBE_SCRIPT: &str = r#"(function(){try{var entries=performance.getEntriesByType("resource");var paths=[];var seen={};var conversations=false;var cap=40;for(var i=0;i<entries.length;i++){var name=entries[i]&&entries[i].name?String(entries[i].name):"";var url;try{url=new URL(name,"https://grok.com");}catch(e){continue;}if(url.protocol!=="https:")continue;var host=(url.hostname||"").toLowerCase();if(host!=="grok.com"&&host!=="www.grok.com")continue;var path=url.pathname||"";if(path.indexOf("..")>=0)continue;if(path.slice(0,6)!=="/rest/")continue;if(path==="/rest/app-chat/conversations")conversations=true;if(!seen[path]&&paths.length<cap){seen[path]=1;paths.push(path);}}return JSON.stringify({paths:paths,conversations:conversations});}catch(e){return "{\"paths\":[],\"conversations\":false}";}})()"#;

const INVENTORY_SCRIPT: &str = concat!(
    "(function(){try{",
    include_str!("bot/signals.js"),
    r#"var nodes=document.querySelectorAll("[data-sidebar-item-label]");var out=[];var cap=80;for(var i=0;i<nodes.length&&i<cap;i++){var el=nodes[i];var label=el.getAttribute("data-sidebar-item-label")||"";if(!label){var mq=el.querySelector("[data-sidebar-marquee-text]");label=(mq&&mq.getAttribute("data-sidebar-marquee-text"))||el.textContent||"";}label=label.replace(/\s+/g," ").trim().slice(0,80);var href="";var link=el.closest("a[href]")||el.querySelector("a[href]");if(link)href=(link.getAttribute("href")||"").slice(0,300);var section=/^(?:https:\/\/(?:www\.)?grok\.com)?\/bots?\//.test(href)?"Bots":/^(?:https:\/\/(?:www\.)?grok\.com)?\/project\//.test(href)?"Projects":sectionOf(el);out.push({index:i,label:label,href:href,section:section,status:section==="Bots"?botStatus(botRowOf(el)):""});}var seen={};for(var s=0;s<out.length;s++){if(out[s].href)seen[out[s].href]=1;}var bots=document.querySelectorAll('a[href^="/bot/"],a[href^="https://grok.com/bot/"]');for(var j=0;j<bots.length&&out.length<cap;j++){var a=bots[j];if(inContent(a))continue;var bh=(a.getAttribute("href")||"").slice(0,300);if(!bh||seen[bh])continue;seen[bh]=1;var bm=a.querySelector("[data-sidebar-marquee-text]");var bl=(bm&&bm.getAttribute("data-sidebar-marquee-text"))||a.getAttribute("aria-label")||a.getAttribute("title")||a.textContent||"";bl=bl.replace(/\s+/g," ").trim().slice(0,80);if(!bl)continue;out.push({index:out.length,label:bl,href:bh,section:"Bots",status:botStatus(botRowOf(a))});}return JSON.stringify(out);}catch(e){return "[]";}})()"#,
);

/// F-079: presses "Show more" under Bots in the hidden stock sidebar. See `bot/expand.js`.
const BOT_EXPAND_SCRIPT: &str = concat!(
    "(function(){try{",
    include_str!("bot/signals.js"),
    include_str!("bot/expand.js"),
    "}catch(e){return \"0\";}})()"
);

/// How many "Show more" buttons the expand script pressed. Anything else is zero.
fn parse_expanded(raw: &str) -> u32 {
    raw.trim().parse::<u32>().map(|n| n.min(3)).unwrap_or(0)
}

/// F-079: opens grok.com's own search. See `native_search.js`.
const NATIVE_SEARCH_SCRIPT: &str = concat!(
    "(function(){try{",
    include_str!("bot/signals.js"),
    include_str!("native_search.js"),
    "}catch(e){return \"missing\";}})()"
);

/// The only replies the native search script may give back; anything else is "missing".
fn native_search_outcome(raw: &str) -> &'static str {
    match raw.trim() {
        "click" => "click",
        "key" => "key",
        _ => "missing",
    }
}

/// F-074: the watcher's sample of readyState and the bot rows. See `bot/watch.js`.
const BOT_WATCH_SCRIPT: &str = concat!("(function(){", include_str!("bot/signals.js"), include_str!("bot/watch.js"), "})()");

/// F-074: sanitized bot row markup for Settings > History diagnostics.
const BOT_MARKUP_SCRIPT: &str = concat!(
    "(function(){try{",
    include_str!("bot/signals.js"),
    include_str!("bot/markup.js"),
    r#"var rows=botRows().slice(0,BOT_MARKUP.rows);var out=rows.map(function(r,i){return "<!-- bot row "+(i+1)+" of "+rows.length+", read as "+botStatus(r.row)+" -->\n"+sanitizeRow(r.row);});return JSON.stringify({rows:rows.length,text:out.join("\n\n")});}catch(e){return "";}})()"#,
);

const CLICK_HEAD: &str = r#"(function(n){try{var nodes=document.querySelectorAll("[data-sidebar-item-label]");var el=nodes[n];if(!el||typeof el.click!=="function")return "missing";el.click();return "ok";}catch(e){return "error";}})("#;

const CLICK_TAIL: &str = ")";

const PIN_PAGES: usize = 3;
const MAX_PROJECTS: usize = 50;

/// Starred-list fetch. The page token is code points, never a JS string literal.
/// `filterIsStarred=true` is a fixed enum, not caller input.
const PINNED_HEAD: &str = r####"(function(){var pick=function(body){var out={conversations:[],nextPageToken:"",known:false};if(!body||typeof body!=="object")return out;out.known=Array.isArray(body.conversations)||Array.isArray(body.textSearchMatches);var list=Array.isArray(body.conversations)?body.conversations:[];var matches=Array.isArray(body.textSearchMatches)?body.textSearchMatches:[];var rows=list;if(!rows.length){rows=[];for(var m=0;m<matches.length;m++){var hit=matches[m];if(hit&&hit.conversation)rows.push(hit.conversation);}}var cap=60;for(var i=0;i<rows.length&&out.conversations.length<cap;i++){var row=rows[i];if(!row||typeof row!=="object")continue;var workspaces=[];if(Array.isArray(row.workspaces)){for(var w=0;w<row.workspaces.length&&workspaces.length<8;w++){var ws=row.workspaces[w];if(ws&&typeof ws.workspaceId==="string")workspaces.push(ws.workspaceId);}}out.conversations.push({conversationId:typeof row.conversationId==="string"?row.conversationId:"",title:typeof row.title==="string"?row.title:"",starred:row.starred===true,createTime:typeof row.createTime==="string"?row.createTime:"",modifyTime:typeof row.modifyTime==="string"?row.modifyTime:"",workspaceIds:workspaces,kind:typeof row.kind==="string"?row.kind:""});}if(typeof body.nextPageToken==="string")out.nextPageToken=body.nextPageToken;return out;};try{var root=document.documentElement;if(!root)return "no-root";var token=String.fromCodePoint("####;

const PINNED_TAIL: &str = r####");var params=new URLSearchParams();params.set("pageSize","60");params.set("filterIsStarred","true");if(token)params.set("pageToken",token);var href="";try{href=String(location.href||"");}catch(e1){href="";}var origin="";try{origin=String(location.origin||"");}catch(e2){origin="";}var docReady="";try{docReady=String(document.readyState||"");}catch(e3){docReady="";}if(href.indexOf("@")>=0||(origin!=="https://grok.com"&&origin!=="https://www.grok.com")||(docReady!=="interactive"&&docReady!=="complete")){return JSON.stringify({state:"not-ready",errorName:"",errorMessage:""});}var slot={state:"pending",status:0,payload:null,errorName:"",errorMessage:""};root.gdHistoryStarV1=slot;fetch(origin+"/rest/app-chat/conversations?"+params.toString(),{method:"GET",credentials:"same-origin",cache:"no-store"}).then(function(res){slot.status=res.status|0;if(!res.ok){slot.state="http";return null;}return res.json();}).then(function(body){if(slot.state==="http")return;slot.state="ok";slot.payload=pick(body);}).catch(function(err){if(slot.state!=="pending")return;slot.state="error";slot.status=0;slot.errorName=(err&&typeof err.name==="string")?err.name.slice(0,40):"Error";slot.errorMessage=(err&&typeof err.message==="string")?err.message.slice(0,160):"";});return "started";}catch(e){var n=(e&&typeof e.name==="string")?e.name.slice(0,40):"Error";var m=(e&&typeof e.message==="string")?e.message.slice(0,160):"";return JSON.stringify({state:"script",errorName:n,errorMessage:m});}})()"####;

/// Projects list. The query is a fixed path. Nothing from the caller is interpolated.
const PROJECT_PHASE1: &str = r#"(function(){var pick=function(body){var out={workspaces:[],known:false};if(!body||typeof body!=="object")return out;out.known=Array.isArray(body.workspaces);var list=out.known?body.workspaces:[];var cap=50;for(var i=0;i<list.length&&out.workspaces.length<cap;i++){var row=list[i];if(!row||typeof row!=="object")continue;out.workspaces.push({workspaceId:typeof row.workspaceId==="string"?row.workspaceId:"",name:typeof row.name==="string"?row.name:"",kind:typeof row.kind==="string"?row.kind:"",lastUseTime:typeof row.lastUseTime==="string"?row.lastUseTime:"",icon:typeof row.icon==="string"?row.icon:""});}return out;};try{var root=document.documentElement;if(!root)return "no-root";var href="";try{href=String(location.href||"");}catch(e1){href="";}var origin="";try{origin=String(location.origin||"");}catch(e2){origin="";}var docReady="";try{docReady=String(document.readyState||"");}catch(e3){docReady="";}if(href.indexOf("@")>=0||(origin!=="https://grok.com"&&origin!=="https://www.grok.com")||(docReady!=="interactive"&&docReady!=="complete")){return JSON.stringify({state:"not-ready",errorName:"",errorMessage:""});}var slot={state:"pending",status:0,payload:null,errorName:"",errorMessage:""};root.gdHistoryWorkV1=slot;fetch(origin+"/rest/workspaces?kind=WORKSPACE_KIND_ALL&pageSize=50&orderBy=ORDER_BY_LAST_USE_TIME",{method:"GET",credentials:"same-origin",cache:"no-store"}).then(function(res){slot.status=res.status|0;if(!res.ok){slot.state="http";return null;}return res.json();}).then(function(body){if(slot.state==="http")return;slot.state="ok";slot.payload=pick(body);}).catch(function(err){if(slot.state!=="pending")return;slot.state="error";slot.status=0;slot.errorName=(err&&typeof err.name==="string")?err.name.slice(0,40):"Error";slot.errorMessage=(err&&typeof err.message==="string")?err.message.slice(0,160):"";});return "started";}catch(e){var n=(e&&typeof e.name==="string")?e.name.slice(0,40):"Error";var m=(e&&typeof e.message==="string")?e.message.slice(0,160):"";return JSON.stringify({state:"script",errorName:n,errorMessage:m});}})()"#;

pub fn pinned_script(token: &str) -> String {
    let token = clean_token(token);
    let mut script = String::from(PINNED_HEAD);
    script.push_str(&js_points(&token));
    script.push_str(PINNED_TAIL);
    script
}

fn phase2_script(slot: &str) -> String {
    PHASE2.replace("gdHistoryPullV1", slot)
}

/// The x.ai sign-in page (F-027), the one non-grok.com page the sidebar may open.
pub fn sign_in_url(raw: &str) -> Option<Url> {
    let raw = raw.trim();
    if raw.len() > 300 {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    let clean = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && url.host_str().map(|h| h.to_ascii_lowercase()) == Some("accounts.x.ai".to_string())
        && url.path() == "/sign-in";
    clean.then_some(url)
}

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
    NotReady,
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
        kind: clean_conv_kind(row.get("kind").and_then(|entry| entry.as_str()).unwrap_or("")),
    })
}

/// Only the bot enum is kept. Every other kind, including unknown strings, is dropped.
fn clean_conv_kind(raw: &str) -> String {
    if raw == "CONVERSATION_KIND_BOT" {
        "bot".to_string()
    } else {
        String::new()
    }
}

#[derive(Clone, Debug)]
struct DomReport {
    items: Vec<Conv>,
    candidates: u32,
    step: String,
    ready: String,
}

fn dom_fail() -> DomReport {
    DomReport {
        items: Vec::new(),
        candidates: 0,
        step: "root".into(),
        ready: "missing".into(),
    }
}

fn items_from_rows(rows: &[Value]) -> Vec<Conv> {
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

fn normalize_ready(raw: &str) -> String {
    match raw.trim().trim_matches('"') {
        "loading" | "interactive" | "complete" => raw.trim().trim_matches('"').to_string(),
        _ => "missing".into(),
    }
}

fn normalize_step(raw: &str) -> String {
    match raw {
        "ok" | "links" | "filtered" | "root" => raw.to_string(),
        _ => "root".into(),
    }
}

/// Hidden-sidebar read. An array is the older shape. An object also carries
/// the candidate count and which step found nothing. Ids stay in `items` only.
fn parse_dom(raw: &str) -> DomReport {
    if raw.is_empty() || raw.len() > MAX_EVAL {
        return dom_fail();
    }
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return dom_fail();
    };
    if let Some(rows) = value.as_array() {
        let items = items_from_rows(rows);
        let candidates = rows.len().min(10_000) as u32;
        let step = if !items.is_empty() {
            "ok"
        } else if candidates == 0 {
            "links"
        } else {
            "filtered"
        };
        return DomReport {
            items,
            candidates,
            step: step.into(),
            ready: "missing".into(),
        };
    }
    let Some(obj) = value.as_object() else {
        return dom_fail();
    };
    let rows = obj.get("items").and_then(|entry| entry.as_array()).cloned().unwrap_or_default();
    let items = items_from_rows(&rows);
    let candidates = obj.get("candidates").and_then(|entry| entry.as_u64()).unwrap_or(0).min(10_000) as u32;
    let mut step = normalize_step(obj.get("step").and_then(|entry| entry.as_str()).unwrap_or("root"));
    if !items.is_empty() {
        step = "ok".into();
    } else if step == "ok" {
        step = if candidates == 0 { "links".into() } else { "filtered".into() };
    }
    DomReport {
        items,
        candidates,
        step,
        ready: normalize_ready(obj.get("readyState").and_then(|entry| entry.as_str()).unwrap_or("")),
    }
}

#[cfg(test)]
pub fn validate_dom(raw: &str) -> Vec<Conv> {
    parse_dom(raw).items
}

#[derive(Clone, Debug)]
struct Diag {
    phase: String,
    http: u16,
    phase_set: bool,
    ready: String,
    error_name: String,
    error_message: String,
    dom_candidates: u32,
    dom_step: String,
    dom_ready: String,
    saw_dom: bool,
}

impl Default for Diag {
    fn default() -> Self {
        Self {
            phase: String::new(),
            http: 0,
            phase_set: false,
            ready: String::new(),
            error_name: String::new(),
            error_message: String::new(),
            dom_candidates: 0,
            dom_step: "root".into(),
            dom_ready: "missing".into(),
            saw_dom: false,
        }
    }
}

static DIAG: Mutex<Diag> = Mutex::new(Diag {
    phase: String::new(),
    http: 0,
    phase_set: false,
    ready: String::new(),
    error_name: String::new(),
    error_message: String::new(),
    dom_candidates: 0,
    dom_step: String::new(),
    dom_ready: String::new(),
    saw_dom: false,
});

fn diag() -> std::sync::MutexGuard<'static, Diag> {
    DIAG.lock().unwrap_or_else(|err| err.into_inner())
}

fn reset_diag() {
    *diag() = Diag::default();
}

fn set_diag_phase(phase: &str, http: u16) {
    let mut slot = diag();
    slot.phase = match phase {
        "not on grok.com" | "request pending" | "http" | "error" | "bad shape" | "" => phase.to_string(),
        _ => "error".into(),
    };
    slot.http = if slot.phase == "http" && (100..=599).contains(&http) {
        http
    } else {
        0
    };
    slot.phase_set = true;
}

fn note_error(name: &str, message: &str) {
    let name = clean_error_name(name);
    let message = clip_error_message(message);
    if name.is_empty() && message.is_empty() {
        return;
    }
    let mut slot = diag();
    if slot.error_name.is_empty() {
        slot.error_name = name;
    }
    if slot.error_message.is_empty() {
        slot.error_message = message;
    }
}

fn note_dom(report: &DomReport) {
    let mut slot = diag();
    if !slot.saw_dom || report.candidates > slot.dom_candidates {
        slot.dom_candidates = report.candidates;
    }
    let better = !slot.saw_dom || step_rank(&report.step) > step_rank(&slot.dom_step);
    if better {
        slot.dom_step = report.step.clone();
    }
    if report.ready != "missing" {
        slot.dom_ready = report.ready.clone();
    }
    slot.saw_dom = true;
}

fn step_rank(step: &str) -> u8 {
    match step {
        "ok" => 3,
        "filtered" => 2,
        "links" => 1,
        _ => 0,
    }
}

fn clean_error_name(raw: &str) -> String {
    let text = raw.trim();
    if text.is_empty() || text.len() > 40 {
        return String::new();
    }
    let mut chars = text.chars();
    if !chars.next().is_some_and(|ch| ch.is_ascii_alphabetic()) {
        return String::new();
    }
    if text.chars().all(|ch| ch.is_ascii_alphanumeric()) {
        text.to_string()
    } else {
        String::new()
    }
}

/// Keep a thrown error's text short. Drop URLs and long digit-runs so a
/// message cannot carry a conversation id, a header, or a token.
fn clip_error_message(raw: &str) -> String {
    let clipped = clip_chars(&strip_controls(raw), 120);
    let chars: Vec<char> = clipped.chars().collect();
    let mut out = String::new();
    let mut index = 0;
    while index < chars.len() {
        if starts_with_ignore_ascii(&chars[index..], "https://") || starts_with_ignore_ascii(&chars[index..], "http://") {
            while index < chars.len() && !chars[index].is_whitespace() {
                index += 1;
            }
            continue;
        }
        if starts_with_ignore_ascii(&chars[index..], "bearer ") {
            index += "bearer ".len();
            while index < chars.len() && !chars[index].is_whitespace() {
                index += 1;
            }
            continue;
        }
        let start = index;
        while index < chars.len() && (chars[index].is_ascii_alphanumeric() || chars[index] == '_' || chars[index] == '-') {
            index += 1;
        }
        let run = index - start;
        if run == 0 {
            out.push(chars[index]);
            index += 1;
            continue;
        }
        let has_digit = chars[start..index].iter().any(|ch| ch.is_ascii_digit());
        if run >= 24 || (run >= 8 && has_digit) {
            continue;
        }
        for ch in &chars[start..index] {
            out.push(*ch);
        }
    }
    let out = out.trim().to_string();
    let lower = out.to_ascii_lowercase();
    if lower.contains("cookie") || lower.contains("authorization") || lower.contains("set-cookie") {
        String::new()
    } else {
        out
    }
}

fn starts_with_ignore_ascii(chars: &[char], prefix: &str) -> bool {
    let prefix: Vec<char> = prefix.chars().collect();
    if chars.len() < prefix.len() {
        return false;
    }
    chars[..prefix.len()]
        .iter()
        .zip(prefix.iter())
        .all(|(have, want)| have.to_ascii_lowercase() == *want)
}

fn script_error_fields(raw: &str) -> (String, String) {
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return (String::new(), String::new());
    };
    let name = value.get("errorName").and_then(|entry| entry.as_str()).unwrap_or("");
    let message = value.get("errorMessage").and_then(|entry| entry.as_str()).unwrap_or("");
    (clean_error_name(name), clip_error_message(message))
}

struct DumpFields<'a> {
    phase: &'a str,
    http: u16,
    probe: &'a str,
    paths: &'a [String],
    conversations: &'a str,
    dom_candidates: u32,
    dom_step: &'a str,
    ready: &'a str,
    error_name: &'a str,
    error_message: &'a str,
    retry_in_ms: u64,
}

fn dump_line(fields: &DumpFields<'_>) -> String {
    let paths: Vec<&str> = fields
        .paths
        .iter()
        .filter_map(|path| clean_rest_path(path).map(|_| path.as_str()))
        .take(40)
        .collect();
    let probe = match fields.probe {
        "ok" | "not on grok.com" | "error" => fields.probe,
        _ => "error",
    };
    let conversations = if fields.conversations == "seen" { "seen" } else { "not seen" };
    let step = match fields.dom_step {
        "ok" | "links" | "filtered" | "root" => fields.dom_step,
        _ => "root",
    };
    let ready = match fields.ready {
        "loading" | "interactive" | "complete" => fields.ready,
        _ => "missing",
    };
    json!({
        "phase": fields.phase,
        "http": fields.http,
        "probe": probe,
        "paths": paths,
        "conversations": conversations,
        "domCandidates": fields.dom_candidates,
        "domStep": step,
        "readyState": ready,
        "errorName": fields.error_name,
        "errorMessage": fields.error_message,
        "retryInMs": fields.retry_in_ms,
    })
    .to_string()
}

fn history_dump_path() -> Option<std::path::PathBuf> {
    let raw = std::env::var("GD_HISTORY_DUMP").ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = std::path::PathBuf::from(trimmed);
    if !path.is_absolute() {
        return None;
    }
    if path.components().any(|part| matches!(part, std::path::Component::ParentDir)) {
        return None;
    }
    if let Some(name) = path.file_name().and_then(|name| name.to_str()) {
        if name == "auth.json" {
            return None;
        }
    }
    if let Some(home) = std::env::var_os("HOME") {
        let grok = std::path::PathBuf::from(home).join(".grok");
        if path.starts_with(&grok) {
            return None;
        }
    }
    Some(path)
}

fn append_dump_line(path: &std::path::Path, line: &str) {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && std::fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let Ok(mut file) = options.open(path) else {
        return;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    let mut body = line.to_string();
    if !body.ends_with('\n') {
        body.push('\n');
    }
    let _ = std::io::Write::write_all(&mut file, body.as_bytes());
}

fn probe_dump(app: &AppHandle) -> (String, Vec<String>, String) {
    let raw = eval_chat(app, PROBE_SCRIPT.to_string());
    if raw.is_empty() {
        return ("error".into(), Vec::new(), "not seen".into());
    }
    let validated = validate_probe(&raw);
    let Ok(value) = serde_json::from_str::<Value>(&validated) else {
        return ("error".into(), Vec::new(), "not seen".into());
    };
    let probe = if value.get("status").and_then(|entry| entry.as_str()) == Some("ok") {
        "ok"
    } else {
        "error"
    };
    let mut paths = Vec::new();
    if let Some(list) = value.get("paths").and_then(|entry| entry.as_array()) {
        for entry in list {
            if paths.len() >= 40 {
                break;
            }
            let Some(text) = entry.as_str() else { continue };
            if let Some(path) = clean_rest_path(text) {
                paths.push(path);
            }
        }
    }
    let seen = if value.get("conversations").and_then(|entry| entry.as_bool()) == Some(true) {
        "seen"
    } else {
        "not seen"
    };
    (probe.into(), paths, seen.into())
}

fn record_dump(app: &AppHandle, retry_in_ms: u64) {
    let Some(path) = history_dump_path() else {
        return;
    };
    let on_grok = chat_on_grok(app);
    let need_dom = on_grok && !diag().saw_dom;
    if need_dom {
        let _ = read_dom(app);
    }
    let snap = diag().clone();
    let (probe, paths, conversations) = if on_grok {
        probe_dump(app)
    } else {
        ("not on grok.com".into(), Vec::new(), "not seen".into())
    };
    let (phase, http) = if snap.phase_set {
        (snap.phase.clone(), snap.http)
    } else {
        let cached = noted_reason();
        (cached.phase.to_string(), cached.http)
    };
    let ready = if snap.dom_ready != "missing" {
        snap.dom_ready.clone()
    } else if matches!(snap.ready.as_str(), "loading" | "interactive" | "complete") {
        snap.ready.clone()
    } else {
        "missing".into()
    };
    let line = dump_line(&DumpFields {
        phase: &phase,
        http,
        probe: &probe,
        paths: &paths,
        conversations: &conversations,
        dom_candidates: snap.dom_candidates,
        dom_step: &snap.dom_step,
        ready: &ready,
        error_name: &snap.error_name,
        error_message: &snap.error_message,
        retry_in_ms,
    });
    append_dump_line(&path, &line);
}

const BACKOFF_MS: [u64; 5] = [30_000, 60_000, 120_000, 300_000, 600_000];
const NORMAL_MS: u64 = 60_000;
const FOCUS_GAP_MS: u64 = 60_000;
const ARM_MS: u64 = 20_000;
const NOT_READY_MS: u64 = 1_000;
const DOCUMENT_WAIT: Duration = Duration::from_secs(4);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Hold {
    Ok,
    Auth,
    Backoff,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PullKind {
    Startup,
    Timer,
    Route,
    Ready,
    Focus,
    Retry,
    Search,
    Page,
}

impl PullKind {
    fn as_str(self) -> &'static str {
        match self {
            PullKind::Startup => "startup",
            PullKind::Timer => "timer",
            PullKind::Route => "route",
            PullKind::Ready => "ready",
            PullKind::Focus => "focus",
            PullKind::Retry => "retry",
            PullKind::Search => "search",
            PullKind::Page => "page",
        }
    }

    fn parse(raw: &str) -> Option<Self> {
        Some(match raw {
            "startup" => Self::Startup,
            "timer" => Self::Timer,
            "route" => Self::Route,
            "ready" => Self::Ready,
            "focus" => Self::Focus,
            "retry" => Self::Retry,
            "search" => Self::Search,
            "page" => Self::Page,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Flight {
    Idle,
    Armed(PullKind),
    Running(PullKind),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AttemptClass {
    Success,
    Auth,
    Fail,
    Away,
    NotReady,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RetryState {
    hold: Hold,
    step: u8,
    last_ms: u64,
    next_ms: u64,
    flight: Flight,
    armed_at: u64,
    away: bool,
    focused: bool,
    force_reset: bool,
    url: String,
    ready: String,
    pending: Option<PullKind>,
    not_ready_used: bool,
}

fn fresh_retry() -> RetryState {
    RetryState {
        hold: Hold::Ok,
        step: 0,
        last_ms: 0,
        next_ms: u64::MAX,
        flight: Flight::Idle,
        armed_at: 0,
        away: false,
        focused: false,
        force_reset: false,
        url: String::new(),
        ready: String::new(),
        pending: None,
        not_ready_used: false,
    }
}

fn retry_lock() -> std::sync::MutexGuard<'static, RetryState> {
    static SLOT: OnceLock<Mutex<RetryState>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(fresh_retry()))
        .lock()
        .unwrap_or_else(|err| err.into_inner())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|dur| u64::try_from(dur.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn backoff_delay(step: u8) -> u64 {
    BACKOFF_MS[usize::from(step).min(BACKOFF_MS.len() - 1)]
}

fn bump_step(step: u8) -> u8 {
    let cap = (BACKOFF_MS.len() - 1) as u8;
    if step < cap { step + 1 } else { cap }
}

fn timed_due(state: &RetryState, now: u64) -> bool {
    state.hold != Hold::Auth && state.next_ms != u64::MAX && now >= state.next_ms
}

fn clear_schedule(state: &mut RetryState) {
    state.hold = Hold::Ok;
    state.step = 0;
    state.next_ms = u64::MAX;
    state.force_reset = false;
    state.not_ready_used = false;
}

fn expire_arm(state: &mut RetryState, now: u64) {
    if let Flight::Armed(_) = state.flight {
        if now.saturating_sub(state.armed_at) >= ARM_MS {
            state.flight = Flight::Idle;
        }
    }
}

/// One sample of the chat URL and readyState. An empty URL means the pane is
/// off grok.com. Ready edges on the same URL do not pull inside the window.
fn watch_plan(mut state: RetryState, url: &str, ready: &str, now: u64) -> (RetryState, Option<PullKind>) {
    expire_arm(&mut state, now);
    if url.is_empty() {
        if !state.url.is_empty() {
            state.away = true;
        }
        state.url.clear();
        state.ready.clear();
        // A pull that has not started is for a page we just left.
        if state.away && matches!(state.flight, Flight::Armed(_)) {
            state.flight = Flight::Idle;
            state.pending = None;
        }
        return (state, None);
    }
    let returned = state.away;
    let navigated = !state.url.is_empty() && url != state.url;
    state.url = url.to_string();
    let ready_edge = ready != state.ready && (ready == "interactive" || ready == "complete");
    state.ready = ready.to_string();
    state.away = false;
    let kind = if returned || navigated {
        Some(PullKind::Route)
    } else if timed_due(&state, now) {
        Some(if ready_edge { PullKind::Ready } else { PullKind::Timer })
    } else {
        None
    };
    if returned {
        state.force_reset = true;
    }
    let Some(kind) = kind else {
        return (state, None);
    };
    match state.flight {
        Flight::Idle => {
            if state.force_reset {
                clear_schedule(&mut state);
            }
            state.flight = Flight::Armed(kind);
            state.armed_at = now;
            (state, Some(kind))
        }
        Flight::Armed(_) => {
            if kind == PullKind::Route {
                state.pending = Some(PullKind::Route);
            }
            (state, None)
        }
        Flight::Running(PullKind::Startup) if returned && !navigated => {
            state.force_reset = false;
            (state, None)
        }
        Flight::Running(_) => {
            if kind == PullKind::Route {
                state.pending = Some(PullKind::Route);
            }
            (state, None)
        }
    }
}

/// Rising window-focus edge. Signed-out holds pull only after the gap.
fn focus_plan(mut state: RetryState, focused: bool, now: u64) -> (RetryState, Option<PullKind>) {
    expire_arm(&mut state, now);
    let rising = focused && !state.focused;
    state.focused = focused;
    if !rising {
        return (state, None);
    }
    let allow = state.hold == Hold::Auth
        && now.saturating_sub(state.last_ms) >= FOCUS_GAP_MS
        && matches!(state.flight, Flight::Idle);
    if !allow {
        return (state, None);
    }
    state.flight = Flight::Armed(PullKind::Focus);
    state.armed_at = now;
    (state, Some(PullKind::Focus))
}

fn begin_pull(mut state: RetryState, kind: PullKind, now: u64) -> (RetryState, bool) {
    expire_arm(&mut state, now);
    match state.flight {
        Flight::Armed(armed) => {
            let take = kind == armed
                || matches!(
                    kind,
                    PullKind::Retry | PullKind::Route | PullKind::Startup | PullKind::Search | PullKind::Page
                );
            if !take {
                return (state, false);
            }
            if kind == PullKind::Retry || (kind == PullKind::Route && state.force_reset) {
                clear_schedule(&mut state);
            }
            if kind == PullKind::Route {
                state.not_ready_used = false;
            }
            state.flight = Flight::Running(kind);
            (state, true)
        }
        Flight::Running(_) => {
            if kind == PullKind::Retry {
                state.pending = Some(PullKind::Retry);
                state.force_reset = true;
            } else if kind == PullKind::Route && state.pending != Some(PullKind::Retry) {
                state.pending = Some(PullKind::Route);
            }
            (state, false)
        }
        Flight::Idle => {
            let allow = match kind {
                PullKind::Retry => {
                    clear_schedule(&mut state);
                    true
                }
                PullKind::Route => {
                    state.not_ready_used = false;
                    if state.away || state.force_reset {
                        state.away = false;
                        clear_schedule(&mut state);
                    }
                    true
                }
                PullKind::Focus => state.hold == Hold::Auth && now.saturating_sub(state.last_ms) >= FOCUS_GAP_MS,
                PullKind::Startup | PullKind::Search | PullKind::Page => true,
                PullKind::Timer | PullKind::Ready => timed_due(&state, now),
            };
            if !allow {
                return (state, false);
            }
            state.flight = Flight::Running(kind);
            (state, true)
        }
    }
}

fn finish_attempt(mut state: RetryState, class: AttemptClass, now: u64) -> (RetryState, u64, Option<PullKind>) {
    let ran = match state.flight {
        Flight::Running(kind) => Some(kind),
        _ => None,
    };
    state.flight = Flight::Idle;
    if class == AttemptClass::NotReady {
        let pending = match state.pending.take() {
            Some(PullKind::Retry) => Some(PullKind::Retry),
            Some(PullKind::Route) => Some(PullKind::Route),
            _ => None,
        };
        if let Some(kind) = pending {
            if kind == PullKind::Retry || state.force_reset {
                clear_schedule(&mut state);
            } else {
                state.force_reset = false;
            }
            if kind == PullKind::Route {
                state.not_ready_used = false;
            }
            state.flight = Flight::Armed(kind);
            state.armed_at = now;
            return (state, 0, Some(kind));
        }
        if state.not_ready_used {
            return (state, 0, None);
        }
        state.not_ready_used = true;
        if let Some(kind) = ran {
            state.flight = Flight::Armed(kind);
            state.armed_at = now;
            return (state, NOT_READY_MS, Some(kind));
        }
        return (state, 0, None);
    }
    state.not_ready_used = false;
    state.last_ms = now;
    let mut retry_in = match class {
        AttemptClass::Success => {
            state.hold = Hold::Ok;
            state.step = 0;
            state.away = false;
            state.force_reset = false;
            state.next_ms = now.saturating_add(NORMAL_MS);
            NORMAL_MS
        }
        AttemptClass::Auth => {
            state.hold = Hold::Auth;
            state.step = 0;
            state.next_ms = u64::MAX;
            0
        }
        AttemptClass::Fail => {
            let delay = backoff_delay(state.step);
            state.step = bump_step(state.step);
            state.hold = Hold::Backoff;
            state.away = false;
            state.next_ms = now.saturating_add(delay);
            delay
        }
        AttemptClass::Away => {
            state.away = true;
            state.url.clear();
            state.next_ms = u64::MAX;
            0
        }
        AttemptClass::NotReady => 0,
    };
    let follow = match state.pending.take() {
        Some(PullKind::Retry) => Some(PullKind::Retry),
        Some(PullKind::Route) => Some(PullKind::Route),
        _ => None,
    };
    match follow {
        Some(kind) => {
            if kind == PullKind::Retry || state.force_reset {
                clear_schedule(&mut state);
            } else {
                state.force_reset = false;
            }
            state.flight = Flight::Armed(kind);
            state.armed_at = now;
            retry_in = 0;
        }
        None => state.force_reset = false,
    }
    (state, retry_in, follow)
}

fn classify_body(body: &str) -> AttemptClass {
    let Ok(value) = serde_json::from_str::<Value>(body) else {
        return AttemptClass::Fail;
    };
    match value.get("status").and_then(|entry| entry.as_str()).unwrap_or("") {
        "ok" => AttemptClass::Success,
        "off_host" => AttemptClass::Away,
        "not_ready" => AttemptClass::NotReady,
        _ => {
            if value.get("reason").and_then(|entry| entry.as_str()) == Some("not ready") {
                return AttemptClass::NotReady;
            }
            let reason = value.get("reason").and_then(|entry| entry.as_str()).unwrap_or("");
            let http = value.get("httpStatus").and_then(|entry| entry.as_u64()).unwrap_or(0);
            if reason == "http" && (http == 401 || http == 403) {
                AttemptClass::Auth
            } else {
                AttemptClass::Fail
            }
        }
    }
}

struct FlightGuard;

impl Drop for FlightGuard {
    fn drop(&mut self) {
        let mut slot = retry_lock();
        if matches!(slot.flight, Flight::Running(_)) {
            let (next, _, _) = finish_attempt(slot.clone(), AttemptClass::Fail, now_ms());
            *slot = next;
        }
    }
}

pub fn note_focus(app: &AppHandle, focused: bool) {
    let pull = {
        let mut slot = retry_lock();
        let (next, pull) = focus_plan(slot.clone(), focused, now_ms());
        *slot = next;
        pull
    };
    if let Some(kind) = pull {
        let _ = app.emit_to(crate::layout::UI, "gd-history-retry", kind.as_str());
    }
}

/// Poll the chat URL and document.readyState. Emits at most one pull, and
/// only when the retry policy allows it. F-074: the same tick samples the bot
/// rows; `bot/watch.js` leaves an observer and a flag in the page, which cannot
/// call us.
pub fn start_watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut watching_bots = false;
        loop {
            crate::pace::wait(&app, Duration::from_millis(1500));
            let url = chat_location(&app).unwrap_or_default();
            let sample = if url.is_empty() { String::new() } else { eval_chat(&app, BOT_WATCH_SCRIPT.to_string()) };
            let (ready, watching, changed) = split_watch(&sample);
            // F-074: also once when the rows are gone, so no status stays behind.
            if changed || (watching_bots && !watching) {
                let _ = app.emit_to(crate::layout::UI, "gd-bot-status", ());
            }
            watching_bots = watching;
            let pull = {
                let mut slot = retry_lock();
                let (next, pull) = watch_plan(slot.clone(), &url, &ready, now_ms());
                *slot = next;
                pull
            };
            if let Some(kind) = pull {
                let _ = app.emit_to(crate::layout::UI, "gd-history-retry", kind.as_str());
            }
        }
    });
}

/// The watch sample as (readyState, watching bot rows, rows changed).
fn split_watch(raw: &str) -> (String, bool, bool) {
    let (ready, flag) = raw.split_once('|').unwrap_or((raw, ""));
    let ready = if ready.is_empty() { String::new() } else { normalize_ready(ready) };
    (ready, flag == "watch" || flag == "bots", flag == "bots")
}

fn chat_location(app: &AppHandle) -> Option<String> {
    let webview = app.get_webview(CHAT)?;
    let url = webview.url().ok()?;
    if url.scheme() != "https" {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    if host != "grok.com" && host != "www.grok.com" {
        return None;
    }
    Some(format!("{host}{}", url.path()))
}

fn read_ready(app: &AppHandle) -> String {
    normalize_ready(&eval_chat(app, READY_SCRIPT.to_string()))
}

fn wait_until_ready(app: &AppHandle) -> String {
    let mut state = read_ready(app);
    for _ in 0..8 {
        if state == "interactive" || state == "complete" {
            let mut slot = diag();
            slot.ready = state.clone();
            return state;
        }
        std::thread::sleep(Duration::from_millis(250));
        state = read_ready(app);
    }
    let mut slot = diag();
    slot.ready = state.clone();
    state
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
        let section = clean_section(row.get("section").and_then(|entry| entry.as_str()).unwrap_or(""));
        let status = if section == "bots" {
            clean_status(row.get("status").and_then(|entry| entry.as_str()).unwrap_or(""))
        } else {
            String::new()
        };
        items.push(InventoryEntry {
            index: index as u32,
            label,
            href,
            section,
            status,
        });
    }
    items
}

/// F-074: the status words are a fixed set. Anything else is "unknown".
fn clean_status(raw: &str) -> String {
    match raw {
        "working" | "attention" | "unread" | "idle" => raw.to_string(),
        _ => "unknown".to_string(),
    }
}

fn clean_section(raw: &str) -> String {
    match raw.trim() {
        "Bots" => "bots".to_string(),
        "Projects" => "projects".to_string(),
        "Chats" => "chats".to_string(),
        _ => String::new(),
    }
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
        if item.kind == "bot" {
            continue;
        }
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
        "kind": item.kind,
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

/// A list fetch is allowed only on a ready https://grok.com document.
/// Userinfo in the URL is rejected. `about:blank` and a loading document are not ready.
fn document_ready(url: &str, ready: &str) -> bool {
    if ready != "interactive" && ready != "complete" {
        return false;
    }
    let url = url.trim();
    if url.is_empty() || url.len() > 300 || url.contains('@') || url.contains('\\') {
        return false;
    }
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    if rest.starts_with('/') || rest.starts_with('.') {
        return false;
    }
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains(':') {
        return false;
    }
    let host = host.to_ascii_lowercase();
    host == "grok.com" || host == "www.grok.com"
}

fn not_ready_body() -> String {
    json!({
        "status": "not_ready",
        "source": "none",
        "reason": "not ready",
        "httpStatus": 0,
        "conversations": [],
        "nextPageToken": "",
        "groups": [],
    })
    .to_string()
}

const PAGE_SCRIPT: &str = r#"(function(){try{var href="";try{href=String(location.href||"");}catch(e1){href="";}var ready="";try{ready=String(document.readyState||"");}catch(e2){ready="";}if(href.length>300)href=href.slice(0,300);if(ready!=="loading"&&ready!=="interactive"&&ready!=="complete")ready="missing";return JSON.stringify({href:href,readyState:ready});}catch(e){return "{\"href\":\"\",\"readyState\":\"missing\"}";}})()"#;

fn pull_state(raw: &str) -> Option<&str> {
    let value: Value = serde_json::from_str(raw).ok()?;
    let state = value.get("state")?.as_str()?;
    Some(match state {
        "not-ready" => "not-ready",
        "pending" => "pending",
        "ok" => "ok",
        "http" => "http",
        "error" => "error",
        "script" => "script",
        "missing" => "missing",
        _ => "",
    })
    .filter(|state| !state.is_empty())
}

enum ChatHost {
    Blank,
    Grok,
    Other,
}

enum Gate {
    Ready,
    NotReady,
    OffHost,
}

fn chat_host(app: &AppHandle) -> ChatHost {
    let Some(webview) = app.get_webview(CHAT) else {
        return ChatHost::Blank;
    };
    let Ok(url) = webview.url() else {
        return ChatHost::Blank;
    };
    if url.scheme() != "https" {
        return ChatHost::Blank;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return ChatHost::Other;
    }
    match url.host_str().map(|host| host.to_ascii_lowercase()).as_deref() {
        Some("grok.com" | "www.grok.com") => ChatHost::Grok,
        Some(_) => ChatHost::Other,
        None => ChatHost::Blank,
    }
}

fn in_page_ready(app: &AppHandle) -> bool {
    let raw = eval_chat(app, PAGE_SCRIPT.to_string());
    let Ok(value) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    let href = value.get("href").and_then(|entry| entry.as_str()).unwrap_or("");
    let ready = normalize_ready(value.get("readyState").and_then(|entry| entry.as_str()).unwrap_or(""));
    document_ready(href, &ready)
}

/// Wait until the chat document is https://grok.com and ready. A different
/// https host is off-site immediately. A blank pane is not a failure yet.
fn gate_document(app: &AppHandle) -> Gate {
    let deadline = Instant::now() + DOCUMENT_WAIT;
    loop {
        match chat_host(app) {
            ChatHost::Other => return Gate::OffHost,
            ChatHost::Grok if in_page_ready(app) => return Gate::Ready,
            ChatHost::Blank | ChatHost::Grok => {}
        }
        if Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    match chat_host(app) {
        ChatHost::Other => Gate::OffHost,
        ChatHost::Grok if in_page_ready(app) => Gate::Ready,
        _ => Gate::NotReady,
    }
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

fn decode_eval(raw: String, max: usize) -> String {
    if raw.len() > max {
        return String::new();
    }
    let trimmed = raw.trim();
    if let Some(text) = trimmed.strip_prefix('"') {
        if let Ok(Value::String(decoded)) = serde_json::from_str::<Value>(trimmed) {
            if decoded.len() > max {
                return String::new();
            }
            return decoded;
        }
        let _ = text;
    }
    trimmed.to_string()
}

fn eval_chat(app: &AppHandle, script: String) -> String {
    eval_chat_capped(app, script, MAX_EVAL)
}

/// Run a constant script in the chat pane and return its string result, at most
/// `max` bytes. Worker threads only: on the main thread it returns empty.
pub(crate) fn eval_chat_capped(app: &AppHandle, script: String, max: usize) -> String {
    // A main-thread caller would block in recv_timeout while the eval waits
    // for that same thread. Return empty at once instead of freezing the UI.
    if caller_is_main_thread() {
        return String::new();
    }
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
    decode_eval(rx.recv_timeout(Duration::from_secs(6)).unwrap_or_default(), max)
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
    } else {
        slot.last_phase = reason.phase.to_string();
        slot.last_http = reason.http;
    }
    drop(slot);
    set_diag_phase(reason.phase, reason.http);
    if reason.phase.is_empty() {
        let mut diag_slot = diag();
        diag_slot.error_name.clear();
        diag_slot.error_message.clear();
    }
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

enum Polled {
    Body(String),
    NotReady,
    Fail(Reason),
}

/// One fixed-script pull. `record` writes the list diagnostic. Extra fetches leave it alone.
fn poll_raw(app: &AppHandle, start: String, phase2: &str, record: bool) -> Polled {
    let started = eval_chat(app, start);
    if started != "started" {
        if pull_state(&started) == Some("not-ready") {
            return Polled::NotReady;
        }
        if record {
            let (name, message) = script_error_fields(&started);
            note_error(&name, &message);
        }
        return Polled::Fail(reason_phase("error"));
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    std::thread::sleep(Duration::from_millis(50));
    while Instant::now() < deadline {
        let body = eval_chat(app, phase2.to_string());
        if body.is_empty() {
            if record {
                note_error("Error", "");
            }
            return Polled::Fail(reason_phase("error"));
        }
        let pending = serde_json::from_str::<Value>(&body).ok().and_then(|value| {
            value.get("state").and_then(|entry| entry.as_str()).map(|state| state == "pending")
        }) == Some(true);
        if pending {
            std::thread::sleep(Duration::from_millis(80));
            continue;
        }
        if record {
            let (name, message) = script_error_fields(&body);
            note_error(&name, &message);
        }
        return Polled::Body(body);
    }
    Polled::Fail(reason_phase("request pending"))
}

fn fetch_api(app: &AppHandle, search: &str, token: &str) -> Fetch {
    match poll_raw(app, phase1_script(search, token), PHASE2, true) {
        Polled::Body(body) => validate_pull(&body),
        Polled::NotReady => Fetch::NotReady,
        Polled::Fail(reason) => Fetch::Fail(reason),
    }
}

fn read_dom(app: &AppHandle) -> Vec<Conv> {
    let report = parse_dom(&eval_chat(app, DOM_SCRIPT.to_string()));
    note_dom(&report);
    report.items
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
pub async fn history_list(app: AppHandle, search: String, page_token: String, reason: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || history_list_blocking(app, search, page_token, reason))
        .await
        .unwrap_or_else(|_| Err("history pull failed".into()))
}

fn history_list_blocking(app: AppHandle, search: String, page_token: String, reason: String) -> Result<String, String> {
    let Some(kind) = PullKind::parse(reason.trim()) else {
        return Ok(String::new());
    };
    let admitted = {
        let mut slot = retry_lock();
        let (next, ok) = begin_pull(slot.clone(), kind, now_ms());
        *slot = next;
        ok
    };
    if !admitted {
        return Ok(String::new());
    }
    let _guard = FlightGuard;
    let result = history_list_inner(app.clone(), search, page_token);
    let class = match &result {
        Ok(body) => classify_body(body),
        Err(_) => AttemptClass::Fail,
    };
    let (retry_in, follow) = {
        let mut slot = retry_lock();
        let (next, retry_in, follow) = finish_attempt(slot.clone(), class, now_ms());
        *slot = next;
        (retry_in, follow)
    };
    if class == AttemptClass::NotReady {
        if let Some(follow) = follow {
            std::thread::sleep(Duration::from_millis(retry_in));
            let _ = app.emit_to(crate::layout::UI, "gd-history-retry", follow.as_str());
        }
        return Ok(String::new());
    }
    record_dump(&app, retry_in);
    if let Some(follow) = follow {
        let _ = app.emit_to(crate::layout::UI, "gd-history-retry", follow.as_str());
    }
    result
}

fn history_list_inner(app: AppHandle, search: String, page_token: String) -> Result<String, String> {
    let _pull = PULL.lock().unwrap_or_else(|err| err.into_inner());
    reset_diag();
    match gate_document(&app) {
        Gate::OffHost => {
            set_diag_phase("not on grok.com", 0);
            return Ok(finish(
                "off_host",
                "none",
                &[],
                "",
                reason_phase("not on grok.com"),
            ));
        }
        Gate::NotReady => return Ok(not_ready_body()),
        Gate::Ready => {}
    }
    wait_until_ready(&app);
    let search = clean_search(&search);
    let token = clean_token(&page_token);
    // "dom" is our paging word. It is never sent to the list endpoint.
    if token == "dom" {
        return Ok(adopt_dom(&app, 1, false, noted_reason()));
    }
    let mut fetched = fetch_api(&app, &search, &token);
    if matches!(fetched, Fetch::Fail(Reason { phase: "error", .. })) {
        let ready = diag().ready.clone();
        if ready == "loading" || ready == "missing" {
            let again = wait_until_ready(&app);
            if again == "interactive" || again == "complete" {
                fetched = fetch_api(&app, &search, &token);
            }
        }
    }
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
        Fetch::NotReady => Ok(not_ready_body()),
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

/// "Reload and clear app cache" (F-070): forget the pulled lists and reload
/// grok.com. Returns when the page is back, so the old one is not read again.
/// Cookies and the sign-in are untouched.
#[tauri::command]
pub async fn history_reset(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        {
            // Wait out a running pull, so it cannot refill what is cleared.
            let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
            reset_cache(&mut cache());
        }
        crate::chat_load::reload_and_wait(&app, Duration::from_secs(20))
    })
    .await
    .unwrap_or_else(|_| Err("history reset failed".into()))
}

fn reset_cache(slot: &mut Cache) {
    slot.list.clear();
    slot.list_next.clear();
    slot.list_kind.clear();
    slot.search_key.clear();
    slot.search.clear();
    slot.search_next.clear();
}

#[tauri::command]
pub async fn history_probe(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || history_probe_blocking(app))
        .await
        .unwrap_or_else(|_| Err("history pull failed".into()))
}

fn history_probe_blocking(app: AppHandle) -> Result<String, String> {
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

/// F-074: copy the sanitized markup of the bot rows. Returns how many rows.
#[tauri::command]
pub async fn history_bot_markup(app: AppHandle) -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(move || history_bot_markup_blocking(app))
        .await
        .unwrap_or_else(|_| Err("copy failed".into()))
}

fn history_bot_markup_blocking(app: AppHandle) -> Result<u32, String> {
    if !chat_on_grok(&app) {
        return Err("chat pane is not on grok.com".into());
    }
    let raw = eval_chat(&app, BOT_MARKUP_SCRIPT.to_string());
    let Some((rows, text)) = parse_bot_markup(&raw) else {
        return Err("could not read the page".into());
    };
    if rows > 0 {
        crate::chat_tools::set_clipboard(&app, text)?;
    }
    Ok(rows)
}

fn parse_bot_markup(raw: &str) -> Option<(u32, String)> {
    if raw.len() > MAX_EVAL {
        return None;
    }
    let value: Value = serde_json::from_str(raw).ok()?;
    let rows = u32::try_from(value.get("rows")?.as_u64()?).ok()?;
    let text: String = value.get("text")?.as_str()?.chars().filter(|ch| *ch != '\0').collect();
    Some((rows, text))
}

#[tauri::command]
pub async fn history_inventory(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || history_inventory_blocking(app))
        .await
        .unwrap_or_else(|_| Err("history pull failed".into()))
}

fn history_inventory_blocking(app: AppHandle) -> Result<String, String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    if !chat_on_grok(&app) {
        return Ok(json!({"status":"off_host","entries":[]}).to_string());
    }
    // F-079: bots behind grok.com's "Show more" are not in the page until it is pressed. Two rounds
    // at most, once per read, and only while our layout hides the stock sidebar.
    for _ in 0..2 {
        if parse_expanded(&eval_chat(&app, BOT_EXPAND_SCRIPT.to_string())) == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(350));
    }
    let entries = validate_inventory(&eval_chat(&app, INVENTORY_SCRIPT.to_string()));
    Ok(json!({
        "status": "ok",
        "entries": entries.iter().map(|entry| json!({
            "index": entry.index,
            "label": entry.label,
            "href": entry.href,
            "section": entry.section,
            "status": entry.status,
        })).collect::<Vec<_>>(),
    })
    .to_string())
}

#[tauri::command]
pub async fn history_click(app: AppHandle, index: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || history_click_blocking(app, index))
        .await
        .unwrap_or_else(|_| Err("history pull failed".into()))
}

fn history_click_blocking(app: AppHandle, index: u32) -> Result<(), String> {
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

/// F-079: open grok.com's own search in the chat pane. Returns "click", "key" or "missing".
#[tauri::command]
pub async fn history_native_search(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
        if !chat_on_grok(&app) {
            return "missing".to_string();
        }
        native_search_outcome(&eval_chat(&app, NATIVE_SEARCH_SCRIPT.to_string())).to_string()
    })
    .await
    .map_err(|_| "history pull failed".to_string())
}

#[tauri::command]
pub fn history_open(app: AppHandle, url: String) -> Result<(), String> {
    let (target, soft) = match (settings_url(&url), safe_grok_url(&url)) {
        (Some(settings), _) => (settings, false),
        (None, Some(canonical)) => (Url::parse(&canonical).map_err(|_| "not a grok.com page".to_string())?, true),
        (None, None) => (sign_in_url(&url).ok_or_else(|| "not a grok.com page".to_string())?, false),
    };
    let webview = app
        .get_webview(CHAT)
        .ok_or_else(|| "chat pane is not open".to_string())?;
    // F-053: grok.com pages route inside the app; settings and sign-in load fully.
    if soft {
        crate::chat_switch::open(&webview, &target).map_err(|_| "could not open that page".to_string())?;
    } else {
        webview.navigate(target).map_err(|_| "could not open that page".to_string())?;
    }
    Ok(())
}

/// grok.com opens its settings dialog on a tab from `?_s=<tab>` (F-032: the
/// usage bar opens Usage). Only these exact URLs keep their query.
const SETTINGS_URLS: &[&str] = &["https://grok.com/?_s=usage"];

fn settings_url(raw: &str) -> Option<Url> {
    SETTINGS_URLS.iter().find(|allowed| **allowed == raw).and_then(|allowed| Url::parse(allowed).ok())
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Workspace {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub last_use: String,
    pub icon: String,
    pub color: String,
}

const ICON_COLORS: &[&str] = &[
    "orange", "green", "blue", "red", "yellow", "purple", "pink", "gray", "grey", "slate", "amber", "sand",
];

fn clean_project_kind(raw: &str) -> String {
    if raw == "WORKSPACE_KIND_IMAGINE" {
        "imagine".to_string()
    } else {
        String::new()
    }
}

/// `l:<lucide-name>:<colour>`. The name and colour are allowlisted. Anything else is dropped.
fn clean_icon(raw: &str) -> (String, String) {
    let mut parts = raw.split(':');
    let Some(tag) = parts.next() else {
        return (String::new(), String::new());
    };
    let Some(name) = parts.next() else {
        return (String::new(), String::new());
    };
    let color = parts.next().unwrap_or("");
    if parts.next().is_some() || tag != "l" {
        return (String::new(), String::new());
    }
    let name_ok = !name.is_empty()
        && name.len() <= 40
        && name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    if !name_ok {
        return (String::new(), String::new());
    }
    let color = if ICON_COLORS.contains(&color) { color } else { "" };
    (name.to_string(), color.to_string())
}

fn clean_workspace_row(row: &Value) -> Option<Workspace> {
    let id = row.get("workspaceId").and_then(|entry| entry.as_str())?;
    let id = clean_workspace(id)?;
    let (icon, color) = row
        .get("icon")
        .and_then(|entry| entry.as_str())
        .map(clean_icon)
        .unwrap_or_else(|| (String::new(), String::new()));
    Some(Workspace {
        id,
        name: row.get("name").and_then(|entry| entry.as_str()).map(clean_title).unwrap_or_default(),
        kind: clean_project_kind(row.get("kind").and_then(|entry| entry.as_str()).unwrap_or("")),
        last_use: row
            .get("lastUseTime")
            .and_then(|entry| entry.as_str())
            .map(clean_iso)
            .unwrap_or_default(),
        icon,
        color,
    })
}

fn pull_reason(value: &Value) -> Result<&Value, Reason> {
    let state = value.get("state").and_then(|entry| entry.as_str()).unwrap_or("");
    let status = value.get("status").and_then(|entry| entry.as_u64()).unwrap_or(0);
    if state == "http" {
        return Err(reason_http(status));
    }
    if state == "pending" {
        return Err(reason_phase("request pending"));
    }
    if state == "error" || state == "missing" {
        return Err(reason_phase("error"));
    }
    if state != "ok" || status > 599 {
        return Err(reason_phase("bad shape"));
    }
    value
        .get("payload")
        .filter(|entry| entry.is_object())
        .ok_or_else(|| reason_phase("bad shape"))
}

fn validate_workspaces(raw: &str) -> Result<Vec<Workspace>, Reason> {
    if raw.len() > MAX_EVAL {
        return Err(reason_phase("bad shape"));
    }
    let value: Value = serde_json::from_str(raw).map_err(|_| reason_phase("bad shape"))?;
    let payload = pull_reason(&value)?;
    let known = payload.get("known").and_then(|entry| entry.as_bool()).unwrap_or(false);
    if !known {
        return Err(reason_phase("bad shape"));
    }
    let rows = match payload.get("workspaces") {
        None => Vec::new(),
        Some(entry) if entry.is_array() => entry.as_array().cloned().unwrap_or_default(),
        Some(_) => return Err(reason_phase("bad shape")),
    };
    let mut items = Vec::new();
    for row in rows {
        if items.len() >= MAX_PROJECTS {
            break;
        }
        let Some(item) = clean_workspace_row(&row) else { continue };
        if items.iter().any(|seen: &Workspace| seen.id == item.id) {
            continue;
        }
        items.push(item);
    }
    Ok(items)
}

fn workspace_json(item: &Workspace) -> Value {
    json!({
        "id": item.id,
        "name": item.name,
        "kind": item.kind,
        "lastUseTime": item.last_use,
        "icon": item.icon,
        "color": item.color,
    })
}

fn pinned_body(status: &str, reason: Reason, items: &[Conv]) -> String {
    let http = if reason.phase == "http" { reason.http } else { 0 };
    json!({
        "status": status,
        "reason": reason.phase,
        "httpStatus": http,
        "conversations": items.iter().map(conv_json).collect::<Vec<_>>(),
    })
    .to_string()
}

fn projects_body(status: &str, reason: Reason, items: &[Workspace]) -> String {
    let http = if reason.phase == "http" { reason.http } else { 0 };
    json!({
        "status": status,
        "reason": reason.phase,
        "httpStatus": http,
        "projects": items.iter().map(workspace_json).collect::<Vec<_>>(),
    })
    .to_string()
}

fn gate_extra(app: &AppHandle) -> Result<(), String> {
    match gate_document(app) {
        Gate::OffHost => Err("off_host".into()),
        Gate::NotReady => Err("not_ready".into()),
        Gate::Ready => Ok(()),
    }
}

#[tauri::command]
pub async fn history_pinned(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || history_pinned_blocking(app))
        .await
        .unwrap_or_else(|_| Err("history pull failed".into()))
}

fn history_pinned_blocking(app: AppHandle) -> Result<String, String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    if let Err(kind) = gate_extra(&app) {
        let status = if kind == "off_host" { "off_host" } else { "unavailable" };
        return Ok(pinned_body(status, reason_ok(), &[]));
    }
    let mut token = String::new();
    let mut all = Vec::new();
    let mut last_fail: Option<Reason> = None;
    for _ in 0..PIN_PAGES {
        if all.len() >= PIN_PAGES * MAX_PAGE {
            break;
        }
        let fetched = match poll_raw(&app, pinned_script(&token), &phase2_script("gdHistoryStarV1"), false) {
            Polled::Body(body) => validate_pull(&body),
            Polled::NotReady => return Ok(pinned_body("unavailable", reason_ok(), &[])),
            Polled::Fail(reason) => Fetch::Fail(reason),
        };
        match fetched {
            Fetch::Page(items, next) => {
                for item in items {
                    if all.len() >= PIN_PAGES * MAX_PAGE {
                        break;
                    }
                    if all.iter().any(|seen: &Conv| seen.id == item.id) {
                        continue;
                    }
                    all.push(item);
                }
                let next = clean_token(&next);
                if next.is_empty() || next == token {
                    break;
                }
                token = next;
            }
            Fetch::Empty => break,
            Fetch::NotReady => return Ok(pinned_body("unavailable", reason_ok(), &[])),
            Fetch::Fail(reason) => {
                last_fail = Some(reason);
                break;
            }
        }
    }
    if all.is_empty() {
        if let Some(reason) = last_fail {
            return Ok(pinned_body("unavailable", reason, &[]));
        }
    }
    Ok(pinned_body("ok", reason_ok(), &all))
}

#[tauri::command]
pub async fn history_projects(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || history_projects_blocking(app))
        .await
        .unwrap_or_else(|_| Err("history pull failed".into()))
}

fn history_projects_blocking(app: AppHandle) -> Result<String, String> {
    let _guard = PULL.lock().unwrap_or_else(|err| err.into_inner());
    if let Err(kind) = gate_extra(&app) {
        let status = if kind == "off_host" { "off_host" } else { "unavailable" };
        return Ok(projects_body(status, reason_ok(), &[]));
    }
    match poll_raw(&app, PROJECT_PHASE1.to_string(), &phase2_script("gdHistoryWorkV1"), false) {
        Polled::Body(body) => match validate_workspaces(&body) {
            Ok(items) => Ok(projects_body("ok", reason_ok(), &items)),
            Err(reason) => Ok(projects_body("unavailable", reason, &[])),
        },
        Polled::NotReady => Ok(projects_body("unavailable", reason_ok(), &[])),
        Polled::Fail(reason) => Ok(projects_body("unavailable", reason, &[])),
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn reset_forgets_every_pulled_list() {
        let row = items_from_rows(&[json!({"conversationId": "conv00001", "title": "Talk"})]);
        assert_eq!(row.len(), 1);
        let mut slot = Cache {
            list: row.clone(),
            list_next: "next".into(),
            list_kind: "api".into(),
            search_key: "talk".into(),
            search: row,
            search_next: "more".into(),
            last_phase: String::new(),
            last_http: 0,
        };
        reset_cache(&mut slot);
        assert!(slot.list.is_empty() && slot.search.is_empty());
        assert!(slot.list_next.is_empty() && slot.list_kind.is_empty());
        assert!(slot.search_key.is_empty() && slot.search_next.is_empty());
    }

    #[test]
    fn sign_in_url_allows_only_the_x_ai_sign_in_page() {
        assert!(sign_in_url("https://accounts.x.ai/sign-in?redirect=grok-com").is_some());
        assert!(sign_in_url("https://accounts.x.ai/sign-in").is_some());
        assert!(sign_in_url("http://accounts.x.ai/sign-in").is_none());
        assert!(sign_in_url("https://accounts.x.ai/account").is_none());
        assert!(sign_in_url("https://evil.example/sign-in").is_none());
        assert!(sign_in_url("https://accounts.x.ai.evil.example/sign-in").is_none());
        assert!(sign_in_url("https://user@accounts.x.ai/sign-in").is_none());
        assert!(sign_in_url("https://accounts.x.ai:8443/sign-in").is_none());
        assert!(sign_in_url("javascript:alert(1)").is_none());
    }

    use super::*;

    fn sample(id: &str, title: &str, modify: &str) -> Conv {
        Conv {
            id: id.into(),
            title: title.into(),
            starred: false,
            create_time: modify.into(),
            modify_time: modify.into(),
            workspace_ids: vec![],
            kind: String::new(),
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
        assert_eq!(entries[0].section, "");
    }

    #[test]
    fn scripts_encode_parameters_as_code_points() {
        let script = phase1_script("hello\";alert(1)", "tok_1234");
        assert!(script.contains("/rest/app-chat/conversations"));
        assert!(script.contains("not-ready"));
        assert!(script.contains("https://grok.com"));
        assert!(!script.contains("fetch(\"/rest/"));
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
        assert!(script.contains("kind"));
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
        assert!(DOM_SCRIPT.contains("candidates"));
        assert!(DOM_SCRIPT.contains("readyState"));
        assert!(READY_SCRIPT.contains("readyState"));
        assert!(!DOM_SCRIPT.contains("addEventListener"));
        assert!(!READY_SCRIPT.contains("addEventListener"));
        assert!(!DOM_SCROLL.contains("addEventListener"));
        assert!(!PHASE1_TAIL.contains("addEventListener"));
        assert!(!PHASE1_TAIL.contains("headers"));
        assert!(!PHASE1_TAIL.contains("authorization"));
        assert!(!PHASE1_TAIL.contains("document.cookie"));
        assert!(!DOM_SCROLL.contains("statsig"));
        assert!(!PROBE_SCRIPT.contains("statsig"));
    }

    #[test]
    fn dom_report_names_the_step_and_keeps_ids_out_of_the_count() {
        let root = parse_dom(r#"{"items":[],"candidates":0,"step":"root","readyState":"loading"}"#);
        assert!(root.items.is_empty());
        assert_eq!(root.step, "root");
        assert_eq!(root.candidates, 0);
        assert_eq!(root.ready, "loading");
        let filtered = parse_dom(
            r#"{"items":[{"conversationId":"short","title":"Secret chat"}],"candidates":4,"step":"ok","readyState":"complete","cookie":"nope"}"#,
        );
        assert!(filtered.items.is_empty());
        assert_eq!(filtered.step, "filtered");
        assert_eq!(filtered.candidates, 4);
        let kept = parse_dom(
            r#"{"items":[{"conversationId":"abcd1234","title":"Plans"}],"candidates":1,"step":"links","readyState":"complete"}"#,
        );
        assert_eq!(kept.items.len(), 1);
        assert_eq!(kept.step, "ok");
        let legacy = validate_dom(r#"[{"conversationId":"abcd1234","title":"Plans"}]"#);
        assert_eq!(legacy.len(), 1);
    }

    #[test]
    fn dump_line_is_counts_and_phases_only() {
        let message = clip_error_message("Failed to fetch https://grok.com/c/abcd1234efgh?token=secret bearer abcdefghijklmnop");
        assert!(message.contains("Failed to fetch"));
        assert!(!message.contains("abcd1234"));
        assert!(!message.contains("secret"));
        assert!(!message.contains("https://"));
        assert!(!message.contains("bearer"));
        assert_eq!(clip_error_message("cookie=session"), "");
        assert_eq!(clean_error_name("TypeError"), "TypeError");
        assert_eq!(clean_error_name("Bad Name"), "");
        let paths = vec!["/rest/app-chat/conversations".to_string(), "/rest/../secret".to_string()];
        let line = dump_line(&DumpFields {
            phase: "error",
            http: 0,
            probe: "ok",
            paths: &paths,
            conversations: "seen",
            dom_candidates: 3,
            dom_step: "links",
            ready: "complete",
            error_name: "TypeError",
            error_message: &message,
            retry_in_ms: 30_000,
        });
        let value: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(value["phase"], "error");
        assert_eq!(value["http"], 0);
        assert_eq!(value["probe"], "ok");
        assert_eq!(value["paths"][0], "/rest/app-chat/conversations");
        assert_eq!(value["paths"].as_array().unwrap().len(), 1);
        assert_eq!(value["conversations"], "seen");
        assert_eq!(value["domCandidates"], 3);
        assert_eq!(value["domStep"], "links");
        assert_eq!(value["readyState"], "complete");
        assert_eq!(value["errorName"], "TypeError");
        assert_eq!(value["retryInMs"], 30_000);
        assert!(value.get("title").is_none());
        assert!(value.get("conversationId").is_none());
        assert!(value.get("cookie").is_none());
        assert!(!line.contains("abcd1234"));
        assert!(!line.contains("secret"));
    }

    #[test]
    fn retry_schedule_backs_off_and_caps_at_ten_minutes() {
        let mut state = fresh_retry();
        let (next, ok) = begin_pull(state, PullKind::Startup, 0);
        assert!(ok);
        state = next;
        let expected = [30_000_u64, 60_000, 120_000, 300_000, 600_000, 600_000];
        let mut now = 0_u64;
        for delay in expected {
            let (next, retry_in, follow) = finish_attempt(state, AttemptClass::Fail, now);
            assert_eq!(retry_in, delay);
            assert!(follow.is_none());
            assert_eq!(next.hold, Hold::Backoff);
            assert_eq!(next.next_ms, now + delay);
            state = next;
            let (seen, pull) = watch_plan(state, "grok.com/", "complete", now + 1);
            assert!(pull.is_none());
            assert!(matches!(seen.flight, Flight::Idle));
            let (early, pull) = watch_plan(seen, "grok.com/", "interactive", now + delay - 1);
            assert!(pull.is_none());
            let (due, pull) = watch_plan(early, "grok.com/", "interactive", now + delay);
            assert_eq!(pull, Some(PullKind::Timer));
            assert!(matches!(due.flight, Flight::Armed(PullKind::Timer)));
            let (held, pull) = watch_plan(due.clone(), "grok.com/", "complete", now + delay);
            assert!(pull.is_none());
            assert!(matches!(held.flight, Flight::Armed(PullKind::Timer)));
            let (running, ok) = begin_pull(due, PullKind::Timer, now + delay);
            assert!(ok);
            state = running;
            now += delay;
        }
    }

    #[test]
    fn retry_auth_has_no_timer_and_collapses_ready_bursts() {
        assert!(PullKind::parse("").is_none());
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"http","httpStatus":401}"#),
            AttemptClass::Auth
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"http","httpStatus":403}"#),
            AttemptClass::Auth
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"http","httpStatus":500}"#),
            AttemptClass::Fail
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"error","httpStatus":0}"#),
            AttemptClass::Fail
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"bad shape","httpStatus":0}"#),
            AttemptClass::Fail
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"request pending","httpStatus":0}"#),
            AttemptClass::Fail
        );
        assert_eq!(
            classify_body(r#"{"status":"ok","reason":"http","httpStatus":401}"#),
            AttemptClass::Success
        );
        assert_eq!(classify_body(r#"{"status":"off_host"}"#), AttemptClass::Away);

        let (state, ok) = begin_pull(fresh_retry(), PullKind::Startup, 0);
        assert!(ok);
        let mut pulls = 0;
        let mut state = state;
        for step in 0..8 {
            let ready = if step % 2 == 0 { "loading" } else { "complete" };
            let (next, pull) = watch_plan(state, "grok.com/", ready, step * 1_500);
            if pull.is_some() {
                pulls += 1;
            }
            state = next;
        }
        assert_eq!(pulls, 0);
        assert!(state.pending.is_none());
        let (denied, ok) = begin_pull(state.clone(), PullKind::Ready, 2_000);
        assert!(!ok);
        assert!(matches!(denied.flight, Flight::Running(PullKind::Startup)));

        let (state, retry_in, follow) = finish_attempt(state, AttemptClass::Auth, 2_000);
        assert_eq!(retry_in, 0);
        assert!(follow.is_none());
        assert_eq!(state.hold, Hold::Auth);
        assert_eq!(state.next_ms, u64::MAX);

        let mut state = state;
        for step in 0..40 {
            let ready = if step % 2 == 0 { "interactive" } else { "complete" };
            let (next, pull) = watch_plan(state, "grok.com/", ready, 2_000 + step * 1_500);
            assert!(pull.is_none());
            state = next;
        }
        let (too_soon, pull) = focus_plan(state, true, 30_000);
        assert!(pull.is_none());
        let (still, ok) = begin_pull(too_soon, PullKind::Focus, 50_000);
        assert!(!ok);
        let (ignored, pull) = focus_plan(still, true, 80_000);
        assert!(pull.is_none());
        let (blurred, pull) = focus_plan(ignored, false, 90_000);
        assert!(pull.is_none());
        let (armed, pull) = focus_plan(blurred, true, 62_000);
        assert_eq!(pull, Some(PullKind::Focus));
        let (running, ok) = begin_pull(armed, PullKind::Focus, 62_000);
        assert!(ok);
        assert!(matches!(running.flight, Flight::Running(PullKind::Focus)));

        let (state, _, _) = finish_attempt(running, AttemptClass::Auth, 62_000);
        let (route, pull) = watch_plan(state, "grok.com/c/abcd1234wxyz", "complete", 70_000);
        assert_eq!(pull, Some(PullKind::Route));
        assert_eq!(route.hold, Hold::Auth);
        let (back, _) = watch_plan(route, "", "", 71_000);
        assert!(back.away);
        let (returned, pull) = watch_plan(back, "grok.com/", "complete", 72_000);
        assert_eq!(pull, Some(PullKind::Route));
        assert_eq!(returned.hold, Hold::Ok);
        assert_eq!(returned.step, 0);
    }

    #[test]
    fn retry_resets_on_success_user_retry_and_return() {
        let (mut state, _) = begin_pull(fresh_retry(), PullKind::Startup, 0);
        let mut now = 0_u64;
        for _ in 0..3 {
            let (next, _, _) = finish_attempt(state, AttemptClass::Fail, now);
            let (due, pull) = watch_plan(next, "grok.com/", "complete", now + 1);
            assert!(pull.is_none());
            let wait = due.next_ms - now;
            let (armed, pull) = watch_plan(due, "grok.com/", "complete", now + wait);
            assert_eq!(pull, Some(PullKind::Timer));
            let (running, ok) = begin_pull(armed, PullKind::Timer, now + wait);
            assert!(ok);
            state = running;
            now += wait;
        }
        assert!(state.step >= 2);
        let (reset, ok) = begin_pull(
            {
                let (idle, _, _) = finish_attempt(state, AttemptClass::Fail, now);
                idle
            },
            PullKind::Retry,
            now + 1,
        );
        assert!(ok);
        assert_eq!(reset.step, 0);
        assert_eq!(reset.hold, Hold::Ok);
        let (failed, delay, _) = finish_attempt(reset, AttemptClass::Fail, now + 1);
        assert_eq!(delay, 30_000);
        let (ok_state, delay, _) = finish_attempt(failed, AttemptClass::Success, now + 2);
        assert_eq!(delay, NORMAL_MS);
        assert_eq!(ok_state.hold, Hold::Ok);
        assert_eq!(ok_state.step, 0);

        let (busy, ok) = begin_pull(ok_state, PullKind::Search, now + 3);
        assert!(ok);
        let (queued, _) = watch_plan(busy, "grok.com/project", "complete", now + 4);
        assert_eq!(queued.pending, Some(PullKind::Route));
        let (followed, retry_in, follow) = finish_attempt(queued, AttemptClass::Success, now + 5);
        assert_eq!(follow, Some(PullKind::Route));
        assert_eq!(retry_in, 0);
        assert!(matches!(followed.flight, Flight::Armed(PullKind::Route)));
        let (again, ok) = begin_pull(followed, PullKind::Ready, now + 6);
        assert!(!ok);
        let (ran, ok) = begin_pull(again, PullKind::Route, now + 6);
        assert!(ok);
        assert!(matches!(ran.flight, Flight::Running(PullKind::Route)));
    }

    #[test]
    fn main_thread_guard_blocks_only_the_recorded_thread() {
        let here = std::thread::current().id();
        assert!(!thread_is_main(None, here));
        assert!(thread_is_main(Some(here), here));
        let other = std::thread::spawn(|| std::thread::current().id()).join().unwrap();
        assert_ne!(here, other);
        assert!(!thread_is_main(Some(here), other));
        assert!(thread_is_main(Some(other), other));
    }

    #[test]
    fn not_ready_is_not_a_backoff_failure() {
        assert!(document_ready("https://grok.com/", "complete"));
        assert!(document_ready("https://www.grok.com/c/abcd1234", "interactive"));
        assert!(!document_ready("about:blank", "complete"));
        assert!(!document_ready("https://user:pass@grok.com/", "complete"));
        assert!(!document_ready("https://grok.com/", "loading"));
        assert!(!document_ready("http://grok.com/", "complete"));
        assert!(!document_ready("https://evilgrok.com/", "complete"));
        assert!(!document_ready("https://grok.com.evil/", "complete"));
        assert_eq!(
            classify_body(r#"{"status":"not_ready","reason":"not ready","httpStatus":0}"#),
            AttemptClass::NotReady
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"not ready","httpStatus":0}"#),
            AttemptClass::NotReady
        );
        assert_eq!(
            classify_body(r#"{"status":"unavailable","reason":"error","errorName":"TypeError"}"#),
            AttemptClass::Fail
        );

        let (state, ok) = begin_pull(fresh_retry(), PullKind::Startup, 0);
        assert!(ok);
        let (once, retry_in, follow) = finish_attempt(state, AttemptClass::NotReady, 500);
        assert_eq!(retry_in, NOT_READY_MS);
        assert_eq!(follow, Some(PullKind::Startup));
        assert_eq!(once.step, 0);
        assert_eq!(once.hold, Hold::Ok);
        assert_eq!(once.next_ms, u64::MAX);
        assert!(once.not_ready_used);
        assert!(matches!(once.flight, Flight::Armed(PullKind::Startup)));

        let (again, ok) = begin_pull(once, PullKind::Startup, 1_500);
        assert!(ok);
        let (twice, retry_in, follow) = finish_attempt(again, AttemptClass::NotReady, 1_500);
        assert_eq!(retry_in, 0);
        assert!(follow.is_none());
        assert_eq!(twice.step, 0);
        assert_eq!(twice.hold, Hold::Ok);
        assert_eq!(twice.next_ms, u64::MAX);
        assert!(matches!(twice.flight, Flight::Idle));

        let (running, ok) = begin_pull(twice, PullKind::Startup, 2_000);
        assert!(ok);
        let (failed, delay, follow) = finish_attempt(running, AttemptClass::Fail, 2_000);
        assert_eq!(delay, 30_000);
        assert!(follow.is_none());
        assert_eq!(failed.step, 1);
        assert!(!failed.not_ready_used);
    }

    #[test]
    fn only_the_listed_settings_url_keeps_its_query() {
        assert_eq!(settings_url("https://grok.com/?_s=usage").map(|u| u.to_string()).as_deref(), Some("https://grok.com/?_s=usage"));
        assert!(settings_url("https://grok.com/?_s=usage&x=1").is_none());
        assert!(settings_url("https://evil.example/?_s=usage").is_none());
    }

    #[test]
    fn bot_kind_is_allowlisted_and_left_out_of_chat_groups() {
        let raw = r#"{"state":"ok","status":200,"payload":{"known":true,"conversations":[{"conversationId":"bot123456","title":"James","kind":"CONVERSATION_KIND_BOT","starred":true,"cookie":"secret"},{"conversationId":"chat12345","title":"Hello","kind":"CONVERSATION_KIND_OTHER","authorization":"nope"}]}}"#;
        let Fetch::Page(items, _) = validate_pull(raw) else {
            panic!("expected a page");
        };
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].kind, "bot");
        assert_eq!(items[1].kind, "");
        let encoded = serde_json::to_string(&items.iter().map(conv_json).collect::<Vec<_>>()).unwrap();
        assert!(!encoded.contains("secret"));
        assert!(!encoded.contains("nope"));
        assert!(!encoded.contains("CONVERSATION_KIND"));
        let now = parse_unix("2026-12-03T12:00:00Z").unwrap();
        let groups = group_conversations(&items, now, 0);
        let ids: Vec<_> = groups.iter().flat_map(|group| group.ids.iter().cloned()).collect();
        assert_eq!(ids, vec!["chat12345".to_string()]);
    }

    #[test]
    fn pinned_and_project_scripts_are_fixed_and_responses_drop_secrets() {
        let script = pinned_script("tok_1234");
        assert!(script.contains("/rest/app-chat/conversations"));
        assert!(script.contains("filterIsStarred"));
        assert!(script.contains("\"true\""));
        assert!(script.contains("gdHistoryStarV1"));
        assert!(script.contains("pageSize"));
        assert!(!script.contains("tok_1234"));
        assert!(script.contains(&js_points("tok_1234")));
        assert!(!script.contains("authorization"));
        assert!(!script.contains("document.cookie"));
        assert!(!script.contains("addEventListener"));
        assert_eq!(PIN_PAGES, 3);

        assert!(PROJECT_PHASE1.contains("/rest/workspaces"));
        assert!(PROJECT_PHASE1.contains("WORKSPACE_KIND_ALL"));
        assert!(PROJECT_PHASE1.contains("ORDER_BY_LAST_USE_TIME"));
        assert!(PROJECT_PHASE1.contains("pageSize=50") || PROJECT_PHASE1.contains("pageSize\",\"50\"") || PROJECT_PHASE1.contains("pageSize=50"));
        assert!(PROJECT_PHASE1.contains("gdHistoryWorkV1"));
        assert!(!PROJECT_PHASE1.contains("authorization"));
        assert!(!PROJECT_PHASE1.contains("document.cookie"));
        assert!(!PROJECT_PHASE1.contains("addEventListener"));
        let phase2 = phase2_script("gdHistoryWorkV1");
        assert!(phase2.contains("gdHistoryWorkV1"));
        assert!(!phase2.contains("gdHistoryPullV1"));

        let raw = r#"{"state":"ok","status":200,"payload":{"known":true,"workspaces":[{"workspaceId":"ws_12345678","name":"Coding","kind":"WORKSPACE_KIND_UNSPECIFIED","lastUseTime":"2026-12-03T00:00:00Z","icon":"l:scale:orange","cookie":"secret"},{"workspaceId":"bad id","name":"Nope"},{"workspaceId":"im_12345678","name":"Art","kind":"WORKSPACE_KIND_IMAGINE","icon":"l:not ok:blue","token":"abc"},{"workspaceId":"ws_12345678","name":"Dup"}]}}"#;
        let items = validate_workspaces(raw).expect("projects");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].id, "ws_12345678");
        assert_eq!(items[0].name, "Coding");
        assert_eq!(items[0].kind, "");
        assert_eq!(items[0].icon, "scale");
        assert_eq!(items[0].color, "orange");
        assert_eq!(items[0].last_use, "2026-12-03T00:00:00Z");
        assert_eq!(items[1].kind, "imagine");
        assert_eq!(items[1].icon, "");
        assert_eq!(items[1].color, "");
        let encoded = projects_body("ok", reason_ok(), &items);
        assert!(!encoded.contains("secret"));
        assert!(!encoded.contains("token"));
        assert!(!encoded.contains("WORKSPACE_KIND"));
        assert!(matches!(
            validate_workspaces(r#"{"state":"http","status":401,"payload":null}"#),
            Err(Reason { phase: "http", http: 401 })
        ));
        assert!(matches!(
            validate_workspaces(r#"{"state":"ok","status":200,"payload":{"known":false,"name":"Secret project"}}"#),
            Err(Reason { phase: "bad shape", .. })
        ));
        let mut rows = String::from(r#"{"state":"ok","status":200,"payload":{"known":true,"workspaces":["#);
        for i in 0..60 {
            if i > 0 {
                rows.push(',');
            }
            rows.push_str(&format!(r#"{{"workspaceId":"ws{i:04}xxxx","name":"P"}}"#));
        }
        rows.push_str("]}}");
        assert_eq!(validate_workspaces(&rows).expect("cap").len(), MAX_PROJECTS);

        let entries = validate_inventory(
            r#"[
                {"index":0,"label":"James","href":"","section":"Bots"},
                {"index":1,"label":"Coding","href":"/project/ws_12345678","section":"Projects"},
                {"index":2,"label":"Show more","href":"","section":"Chats"},
                {"index":3,"label":"Evil","href":"","section":"Bots<script>"}
            ]"#,
        );
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].section, "bots");
        assert_eq!(entries[1].section, "projects");
        assert_eq!(entries[1].href, "https://grok.com/project/ws_12345678");
        assert_eq!(entries[2].section, "chats");
        assert_eq!(entries[3].section, "");
        // A collapsed section has no data-panel-open, and still heads its rows (F-070).
        assert!(INVENTORY_SCRIPT.contains(r#"querySelectorAll("button")"#));
        assert!(INVENTORY_SCRIPT.contains("data-panel-open"));
        assert!(INVENTORY_SCRIPT.contains("Bots"));
        // grok.com now leaves the attribute empty and puts the label in the text (F-032).
        assert!(INVENTORY_SCRIPT.contains("textContent"));
        assert!(INVENTORY_SCRIPT.contains("data-sidebar-marquee-text"));
        assert!(!INVENTORY_SCRIPT.contains("addEventListener"));
        // A /bot/ link inside a conversation is not part of the sidebar's bots (F-046).
        assert!(INVENTORY_SCRIPT.contains(r#"el.closest("main,article")"#) && INVENTORY_SCRIPT.contains("if(inContent(a))continue;"));
    }

    #[test]
    fn bot_expand_script_is_fixed_and_its_reply_is_a_small_count() {
        assert_eq!(parse_expanded("2"), 2);
        assert_eq!(parse_expanded("99"), 3);
        assert_eq!(parse_expanded("visible"), 0);
        assert_eq!(parse_expanded(""), 0);
        assert!(BOT_EXPAND_SCRIPT.contains("data-gd-hide-sidebar"));
        for word in ["document.cookie", "localStorage", "sessionStorage", "fetch(", "XMLHttpRequest", "addEventListener", "setInterval", "setTimeout"] {
            assert!(!BOT_EXPAND_SCRIPT.contains(word), "{word}");
        }
    }

    #[test]
    fn native_search_script_is_fixed_and_its_reply_is_one_of_three_words() {
        assert_eq!(native_search_outcome("click"), "click");
        assert_eq!(native_search_outcome(" key\n"), "key");
        assert_eq!(native_search_outcome("<script>"), "missing");
        assert_eq!(native_search_outcome(""), "missing");
        for word in ["document.cookie", "localStorage", "sessionStorage", "fetch(", "XMLHttpRequest", "addEventListener", "setInterval", "setTimeout", "textContent=", "innerHTML"] {
            assert!(!NATIVE_SEARCH_SCRIPT.contains(word), "{word}");
        }
    }

    #[test]
    fn bot_status_is_a_fixed_set_and_only_bots_carry_it() {
        let entries = validate_inventory(
            r#"[
                {"index":0,"label":"A","section":"Bots","status":"working"},
                {"index":1,"label":"B","section":"Bots","status":"attention"},
                {"index":2,"label":"C","section":"Bots","status":"unread"},
                {"index":3,"label":"D","section":"Bots","status":"idle"},
                {"index":4,"label":"E","section":"Bots","status":"<img>"},
                {"index":5,"label":"F","section":"Bots"},
                {"index":6,"label":"G","section":"Chats","status":"working"}
            ]"#,
        );
        let got: Vec<&str> = entries.iter().map(|entry| entry.status.as_str()).collect();
        assert_eq!(got, ["working", "attention", "unread", "idle", "unknown", "unknown", ""]);
    }

    #[test]
    fn watch_samples_split_into_ready_state_and_bot_flags() {
        assert_eq!(split_watch("complete"), ("complete".to_string(), false, false));
        assert_eq!(split_watch("complete|watch"), ("complete".to_string(), true, false));
        assert_eq!(split_watch("interactive|bots"), ("interactive".to_string(), true, true));
        assert_eq!(split_watch(""), (String::new(), false, false));
        assert_eq!(split_watch("junk|nope"), ("missing".to_string(), false, false));
        assert!(!BOT_WATCH_SCRIPT.contains("setInterval") && !BOT_WATCH_SCRIPT.contains("setTimeout"));
    }

    #[test]
    fn bot_markup_reply_is_parsed_strictly() {
        assert_eq!(parse_bot_markup(r#"{"rows":2,"text":"<a></a>"}"#), Some((2, "<a></a>".to_string())));
        assert_eq!(parse_bot_markup(""), None);
        assert_eq!(parse_bot_markup(r#"{"rows":-1,"text":""}"#), None);
        for word in ["document.cookie", "localStorage", "sessionStorage", "fetch(", "XMLHttpRequest"] {
            assert!(!BOT_MARKUP_SCRIPT.contains(word), "{word}");
        }
    }
}
