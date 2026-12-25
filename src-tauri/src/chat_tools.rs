//! Keyboard helpers for the grok.com pane: find in page, zoom, and copy the
//! last answer or code block.
//!
//! The scripts are constants. The only value passed in is the find text, as a
//! JSON string literal. Page text read back by the copy actions goes to the
//! system clipboard and nowhere else: not to the `ui` webview, not to disk.
//! "Send to session…" (`handoff.rs`) reuses the answer reader and does show its
//! result in the `ui` webview, when the person asks for that.

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::layout::CHAT;

const MAX_COPY_CHARS: usize = 1_000_000;
const MAX_COPY_BYTES: usize = 8 * 1024 * 1024;
const MAX_FIND: usize = 200;

/// Zoom steps, as in common browsers.
pub const ZOOM_MIN: f64 = 0.5;
pub const ZOOM_MAX: f64 = 2.0;

/// Clamp a requested zoom factor. Non-finite values reset to 100%.
pub fn clamp_zoom(factor: f64) -> f64 {
    if !factor.is_finite() {
        return 1.0;
    }
    factor.clamp(ZOOM_MIN, ZOOM_MAX)
}

/// Trimmed, length-capped find text, without control characters.
pub fn clean_find(raw: &str) -> String {
    raw.chars().filter(|c| !c.is_control()).take(MAX_FIND).collect::<String>()
}

/// One find step, skipping matches that are not visible. `window.find` only moves the selection, and WebKitGTK does
/// not paint a selection in an unfocused webview (focus stays in the find bar,
/// which is in the `ui` webview). So the match is also painted as a CSS custom
/// highlight. The sheet makes `user-select: none` text selectable while find is
/// open, or a match there has an empty range. A constructed sheet is not
/// subject to the page's style CSP.
const FIND_STEP: &str = r#"(function(q,back,restart){try{
var sel=window.getSelection&&window.getSelection();
gdFindPaint(null);
if(!q){if(sel)sel.removeAllRanges();return "false";}
if(restart&&sel)sel.removeAllRanges();
try{if(!window.__gdFindSheet){var sheet=new CSSStyleSheet();sheet.replaceSync("*{-webkit-user-select:text!important;user-select:text!important}::highlight(gd-find){background-color:#ffd54a;color:#111}::selection{background-color:#ffd54a;color:#111}button[data-gd-find]{background-color:#ffd54a!important;color:#111!important}");document.adoptedStyleSheets=[].concat(Array.from(document.adoptedStyleSheets),sheet);window.__gdFindSheet=sheet;}}catch(e){}
var hit=gdFindStep(q,back,true);
if(hit&&sel&&sel.rangeCount)gdFindPaint(sel.getRangeAt(0).cloneRange());
return hit?"true":"false";}catch(e){return "false";}})"#;

/// The visibility-checked `window.find` step, shared with Settings find.
const FIND_VISIBLE: &str = include_str!("../../src/lib/findStep.js");

/// Script for one find step. `restart` collapses the selection first so a
/// changed query starts from the top of the page.
pub fn find_script(text: &str, backwards: bool, restart: bool) -> String {
    let literal = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    let step = FIND_VISIBLE.replace("export function", "function");
    format!("(function(){{{step}\nreturn {FIND_STEP}({literal},{backwards},{restart});}})()")
}

/// Drop the highlight, the selection and the find style sheet.
pub const FIND_CLEAR: &str = r#"(function(){try{
if(window.CSS&&CSS.highlights)CSS.highlights.delete("gd-find");
document.querySelectorAll("[data-gd-find]").forEach(function(el){el.removeAttribute("data-gd-find");});
var sel=window.getSelection&&window.getSelection();if(sel)sel.removeAllRanges();
var sheet=window.__gdFindSheet;if(sheet){document.adoptedStyleSheets=Array.from(document.adoptedStyleSheets).filter(function(s){return s!==sheet;});delete window.__gdFindSheet;}
}catch(e){}return "ok";})()"#;

/// What to copy from the page.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CopyKind {
    Answer,
    Code,
}

impl CopyKind {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "answer" => Some(Self::Answer),
            "code" => Some(Self::Code),
            _ => None,
        }
    }
}

/// Reads the last assistant answer or code block. grok.com's markup changes, so
/// the answer lookup tries several shapes, newest first, and skips user bubbles.
pub fn copy_script(kind: CopyKind) -> String {
    let which = match kind {
        CopyKind::Answer => "answer",
        CopyKind::Code => "code",
    };
    format!(
        r#"(function(kind,cap){{try{{var text=function(el){{if(!el)return "";var t=el.innerText;if(typeof t!=="string"||!t)t=el.textContent||"";return String(t).replace(/ /g," ").trim();}};var last=function(sel,root){{try{{var list=(root||document).querySelectorAll(sel);return list.length?list[list.length-1]:null;}}catch(e){{return null;}}}};var mine=function(el){{return !!(el&&el.closest&&el.closest(".items-end,[data-message-author-role='user'],[data-testid='user-message']"));}};var scope=document.querySelector("main")||document.body;var out="";if(kind==="code"){{var pres=scope.querySelectorAll("pre");for(var p=pres.length-1;p>=0&&!out;p--){{var code=pres[p].querySelector("code");out=text(code||pres[p]);}}}}else{{var shapes=[".response-content-markdown","[data-testid='assistant-message']","[data-message-author-role='assistant']","[id^='response-'] .message-bubble",".message-bubble"];for(var i=0;i<shapes.length&&!out;i++){{var list;try{{list=scope.querySelectorAll(shapes[i]);}}catch(e){{continue;}}for(var j=list.length-1;j>=0;j--){{if(mine(list[j]))continue;out=text(list[j]);if(out)break;}}}}}}return JSON.stringify({{found:!!out,text:out.slice(0,cap)}});}}catch(e){{return JSON.stringify({{found:false,text:""}});}}}})("{which}",{cap})"#,
        which = which,
        cap = MAX_COPY_CHARS,
    )
}

/// The text from a copy script's result, or None when nothing was found.
pub fn copied_text(raw: &str) -> Option<String> {
    let value: Value = serde_json::from_str(raw).ok()?;
    if value.get("found").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let text = value.get("text").and_then(Value::as_str)?.trim();
    if text.is_empty() {
        return None;
    }
    Some(text.chars().take(MAX_COPY_CHARS).collect())
}

fn chat(app: &AppHandle) -> Option<tauri::Webview> {
    app.get_webview(CHAT)
}

pub fn find(app: &AppHandle, text: &str, backwards: bool, restart: bool) -> bool {
    let text = clean_find(text);
    let out = crate::history::eval_chat_capped(app, find_script(&text, backwards, restart), 64);
    out.trim() == "true"
}

pub fn find_clear(app: &AppHandle) {
    if let Some(view) = chat(app) {
        let _ = view.eval(FIND_CLEAR);
    }
}

pub fn set_zoom(app: &AppHandle, factor: f64) -> Result<f64, String> {
    let factor = clamp_zoom(factor);
    if let Some(view) = chat(app) {
        view.set_zoom(factor).map_err(|e| e.to_string())?;
    }
    Ok(factor)
}

/// Copy the last answer or code block to the clipboard. Returns the number of
/// characters copied, or 0 when the page has none.
pub fn copy_last(app: &AppHandle, kind: CopyKind) -> Result<usize, String> {
    let raw = crate::history::eval_chat_capped(app, copy_script(kind), MAX_COPY_BYTES);
    let Some(text) = copied_text(&raw) else {
        return Ok(0);
    };
    let count = text.chars().count();
    set_clipboard(app, text)?;
    Ok(count)
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
pub(crate) fn set_clipboard(app: &AppHandle, text: String) -> Result<(), String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let board = gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD);
        board.set_text(&text);
        board.store();
        let _ = tx.send(());
    })
    .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(3)).map_err(|_| "clipboard timed out".to_string())
}

#[cfg(windows)]
pub(crate) fn set_clipboard(_app: &AppHandle, text: String) -> Result<(), String> {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(owner: *mut c_void) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, mem: *mut c_void) -> *mut c_void;
        fn CloseClipboard() -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalLock(mem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(mem: *mut c_void) -> i32;
        fn GlobalFree(mem: *mut c_void) -> *mut c_void;
    }
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = wide.len() * std::mem::size_of::<u16>();
    // Another app may hold the clipboard for a moment; try a few times.
    let mut opened = false;
    for _ in 0..10 {
        if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
            opened = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    if !opened {
        return Err("clipboard busy".into());
    }
    let result = unsafe {
        let mem = GlobalAlloc(GMEM_MOVEABLE, bytes);
        if mem.is_null() {
            Err("out of memory".to_string())
        } else {
            let dst = GlobalLock(mem) as *mut u16;
            if dst.is_null() {
                GlobalFree(mem);
                Err("clipboard lock failed".to_string())
            } else {
                std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
                GlobalUnlock(mem);
                EmptyClipboard();
                if SetClipboardData(CF_UNICODETEXT, mem).is_null() {
                    GlobalFree(mem);
                    Err("clipboard write failed".to_string())
                } else {
                    Ok(())
                }
            }
        }
    };
    unsafe {
        CloseClipboard();
    }
    result
}

#[cfg(not(any(
    windows,
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
)))]
pub(crate) fn set_clipboard(_app: &AppHandle, _text: String) -> Result<(), String> {
    Err("clipboard not supported".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zoom_is_clamped() {
        assert_eq!(clamp_zoom(5.0), ZOOM_MAX);
        assert_eq!(clamp_zoom(0.1), ZOOM_MIN);
        assert_eq!(clamp_zoom(f64::NAN), 1.0);
        assert_eq!(clamp_zoom(1.25), 1.25);
    }

    #[test]
    fn find_text_is_a_json_literal() {
        let script = find_script("a\"); alert(1); (\"", false, true);
        assert!(script.contains(r#"("a\"); alert(1); (\"",false,true)"#));
        assert!(script.contains("function gdFindStep(") && !script.contains("export "));
        assert_eq!(clean_find("ab\u{0}\ncd"), "abcd");
        assert_eq!(clean_find(&"x".repeat(500)).len(), MAX_FIND);
    }

    #[test]
    fn copy_kind_and_result_parsing() {
        assert_eq!(CopyKind::parse("answer"), Some(CopyKind::Answer));
        assert_eq!(CopyKind::parse("code"), Some(CopyKind::Code));
        assert_eq!(CopyKind::parse("cookies"), None);
        assert!(copy_script(CopyKind::Code).contains(r#"("code","#));
        assert_eq!(copied_text(r#"{"found":true,"text":"  hi  "}"#).as_deref(), Some("hi"));
        assert_eq!(copied_text(r#"{"found":false,"text":"x"}"#), None);
        assert_eq!(copied_text(r#"{"found":true,"text":""}"#), None);
        assert_eq!(copied_text("not json"), None);
    }
}
