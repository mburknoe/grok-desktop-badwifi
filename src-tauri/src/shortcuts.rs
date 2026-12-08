//! Shortcut overrides. Only differences from the defaults are stored.
//! A missing, huge, or corrupt file loads as no overrides and never fails startup.
//! The `ui` webview is the only caller.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

const STORE: &str = "shortcuts.json";
const MAX_BYTES: usize = 32 * 1024;
const MAX_OVERRIDES: usize = 64;

const MODS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Meta"];

pub fn empty_json() -> String {
    r#"{"version":1,"overrides":{}}"#.to_string()
}

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join(STORE))
}

fn ident(part: &str, lead_alpha: bool) -> bool {
    let mut chars = part.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    let lead_ok = if lead_alpha {
        first.is_ascii_lowercase()
    } else {
        first.is_ascii_lowercase() || first.is_ascii_digit()
    };
    lead_ok && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) && part.len() <= 32
}

fn valid_id(id: &str) -> bool {
    if id.len() > 64 {
        return false;
    }
    let mut parts = id.split('.');
    let Some(first) = parts.next() else {
        return false;
    };
    if !ident(first, true) {
        return false;
    }
    let mut rest = 0;
    for part in parts {
        if !ident(part, false) {
            return false;
        }
        rest += 1;
    }
    rest >= 1
}

fn canonical_key(token: &str) -> Option<String> {
    if token.len() == 1 {
        let c = token.chars().next()?;
        if c.is_ascii_alphabetic() {
            return Some(c.to_ascii_uppercase().to_string());
        }
        if c.is_ascii_digit() || matches!(c, ',' | '.' | '/' | '=' | '-' | ';') {
            return Some(c.to_string());
        }
    }
    let lower = token.to_ascii_lowercase();
    let named = match lower.as_str() {
        "esc" | "escape" => "Escape",
        "up" | "arrowup" => "ArrowUp",
        "down" | "arrowdown" => "ArrowDown",
        "left" | "arrowleft" => "ArrowLeft",
        "right" | "arrowright" => "ArrowRight",
        "pgup" | "pageup" => "PageUp",
        "pgdn" | "pagedown" => "PageDown",
        "space" | "spacebar" => "Space",
        "return" | "enter" => "Enter",
        "tab" => "Tab",
        "comma" => ",",
        "slash" => "/",
        "period" => ".",
        "equal" | "equals" => "=",
        "minus" => "-",
        "semicolon" => ";",
        "home" => "Home",
        "end" => "End",
        "backspace" => "Backspace",
        "delete" | "del" => "Delete",
        _ => "",
    };
    if !named.is_empty() {
        return Some(named.to_string());
    }
    let bytes = lower.as_bytes();
    if bytes.len() >= 2 && bytes[0] == b'f' {
        let n: u32 = lower[1..].parse().ok()?;
        if (1..=12).contains(&n) {
            return Some(format!("F{n}"));
        }
    }
    None
}

/// Canonical chord, or None when the text is not a binding we store.
pub fn canonicalize(raw: &str) -> Option<String> {
    let text = raw.trim();
    if text.is_empty() || text.len() > 64 {
        return None;
    }
    let bits: Vec<&str> = text.split('+').map(str::trim).filter(|part| !part.is_empty()).collect();
    if bits.is_empty() || bits.len() > 5 {
        return None;
    }
    let key = canonical_key(bits[bits.len() - 1])?;
    let mut mods: Vec<&str> = Vec::new();
    for bit in &bits[..bits.len() - 1] {
        let found = MODS.iter().find(|mod_name| mod_name.eq_ignore_ascii_case(bit))?;
        if mods.contains(found) {
            return None;
        }
        mods.push(found);
    }
    mods.sort_by_key(|name| MODS.iter().position(|item| item == name).unwrap_or(0));
    if mods.is_empty() {
        Some(key)
    } else {
        Some(format!("{}+{key}", mods.join("+")))
    }
}

pub fn chord_from_parts(ctrl: bool, alt: bool, shift: bool, meta: bool, key: &str) -> Option<String> {
    let key = canonical_key(key)?;
    let mut bits = Vec::new();
    if ctrl {
        bits.push("Ctrl");
    }
    if alt {
        bits.push("Alt");
    }
    if shift {
        bits.push("Shift");
    }
    if meta {
        bits.push("Meta");
    }
    bits.push(key.as_str());
    canonicalize(&bits.join("+"))
}

fn split<'a>(chord: &'a str) -> (Vec<&'a str>, &'a str) {
    let bits = chord.split('+');
    let collected: Vec<&str> = bits.collect();
    if collected.is_empty() {
        return (Vec::new(), "");
    }
    let key = collected[collected.len() - 1];
    let mods = collected[..collected.len() - 1].to_vec();
    (mods, key)
}

fn is_typing_key(key: &str) -> bool {
    let c = key.chars().next();
    match c {
        Some(ch) if key.len() == 1 && (ch.is_ascii_alphanumeric() || matches!(ch, ',' | '.' | '/' | '=' | '-' | ';')) => true,
        _ => matches!(key, "Space" | "Backspace" | "Delete"),
    }
}

pub fn is_reserved_typing(chord: &str) -> bool {
    let Some(chord) = canonicalize(chord) else {
        return false;
    };
    let (mods, key) = split(&chord);
    let has = |name: &str| mods.iter().any(|item| *item == name);
    if !has("Ctrl") && !has("Alt") && !has("Meta") {
        if mods.is_empty() && is_typing_key(key) {
            return true;
        }
        if has("Shift") && mods.len() == 1 && (is_typing_key(key) || key == "Enter") {
            return true;
        }
        return false;
    }
    // Ctrl+Shift+C has no editing meaning in a webview, so it stays bindable.
    has("Ctrl") && !has("Alt") && !has("Meta") && matches!(key, "C" | "V" | "X" | "A" | "Z") && !(key == "C" && has("Shift"))
}

fn is_function_key(key: &str) -> bool {
    key.strip_prefix('F').and_then(|n| n.parse::<u32>().ok()).is_some_and(|n| (1..=12).contains(&n))
}

/// Second filter on chords the chat webview may consume. Unmodified Enter never qualifies.
pub fn accept_capture(chord: &str) -> bool {
    let Some(chord) = canonicalize(chord) else {
        return false;
    };
    if is_reserved_typing(&chord) {
        return false;
    }
    let (mods, key) = split(&chord);
    if key == "Enter" && mods.is_empty() {
        return false;
    }
    if mods.iter().any(|item| matches!(*item, "Ctrl" | "Alt" | "Meta")) {
        return true;
    }
    if is_function_key(key) {
        return true;
    }
    matches!(key, "Escape" | "Tab" | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight")
}

fn sanitize_map(overrides: BTreeMap<String, String>) -> BTreeMap<String, String> {
    let mut accepted: BTreeMap<String, String> = BTreeMap::new();
    let mut owner: HashMap<String, String> = HashMap::new();
    for (id, raw) in overrides {
        if accepted.len() >= MAX_OVERRIDES {
            break;
        }
        if !valid_id(&id) {
            continue;
        }
        let Some(chord) = canonicalize(&raw) else {
            continue;
        };
        if is_reserved_typing(&chord) {
            continue;
        }
        if let Some(prev) = owner.get(&chord) {
            if id.as_str() >= prev.as_str() {
                continue;
            }
            accepted.remove(prev);
        }
        owner.insert(chord.clone(), id.clone());
        accepted.insert(id, chord);
    }
    accepted
}

/// Parsed file contents, ignoring anything we do not understand.
pub fn sanitize_json(body: &str) -> BTreeMap<String, String> {
    if body.len() > MAX_BYTES {
        return BTreeMap::new();
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
        return BTreeMap::new();
    };
    let Some(map) = value.get("overrides").and_then(|item| item.as_object()) else {
        return BTreeMap::new();
    };
    let mut raw = BTreeMap::new();
    for (id, chord) in map {
        if let Some(text) = chord.as_str() {
            raw.insert(id.clone(), text.to_string());
        }
    }
    sanitize_map(raw)
}

pub fn to_json(overrides: &BTreeMap<String, String>) -> String {
    let value = serde_json::json!({ "version": 1, "overrides": overrides });
    serde_json::to_string(&value).unwrap_or_else(|_| empty_json())
}

pub fn load_json(app: &AppHandle) -> String {
    let Some(path) = store_path(app) else {
        return empty_json();
    };
    let Ok(body) = std::fs::read_to_string(path) else {
        return empty_json();
    };
    to_json(&sanitize_json(&body))
}

fn write_atomic(path: &std::path::Path, body: &str) -> Result<(), String> {
    let Some(dir) = path.parent() else {
        return Err("config path has no directory".into());
    };
    std::fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|err| err.to_string())?;
    std::fs::rename(&tmp, path).map_err(|err| err.to_string())
}

pub fn save_json(app: &AppHandle, body: &str) -> Result<String, String> {
    if body.len() > MAX_BYTES {
        return Err("shortcuts file is too large".into());
    }
    let overrides = sanitize_json(body);
    let Some(path) = store_path(app) else {
        return Err("config directory is unavailable".into());
    };
    if overrides.is_empty() {
        let _ = std::fs::remove_file(&path);
        return Ok(empty_json());
    }
    let json = to_json(&overrides);
    write_atomic(&path, &json)?;
    Ok(json)
}

#[tauri::command]
pub fn shortcuts_load(app: AppHandle) -> String {
    load_json(&app)
}

#[tauri::command]
pub fn shortcuts_save(app: AppHandle, body: String) -> Result<String, String> {
    save_json(&app, &body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_orders_modifiers_and_uppercases_letters() {
        assert_eq!(canonicalize("shift+ctrl+b").as_deref(), Some("Ctrl+Shift+B"));
        assert_eq!(canonicalize("Ctrl+,").as_deref(), Some("Ctrl+,"));
        assert_eq!(canonicalize("esc").as_deref(), Some("Escape"));
        assert_eq!(canonicalize("PgDn").as_deref(), Some("PageDown"));
        assert_eq!(canonicalize("ctrl+ctrl+b"), None);
        assert_eq!(chord_from_parts(true, false, true, false, "b").as_deref(), Some("Ctrl+Shift+B"));
    }

    #[test]
    fn reserved_typing_is_rejected_and_nav_keys_are_kept() {
        assert!(is_reserved_typing("Ctrl+C"));
        assert!(!is_reserved_typing("Ctrl+Shift+C"));
        assert!(is_reserved_typing("/"));
        assert!(is_reserved_typing("Shift+;"));
        assert_eq!(canonicalize("ctrl+shift+;").as_deref(), Some("Ctrl+Shift+;"));
        assert_eq!(canonicalize("Ctrl+-").as_deref(), Some("Ctrl+-"));
        assert!(accept_capture("F5"));
        assert!(accept_capture("Shift+Escape"));
        assert!(accept_capture("Ctrl+/"));
        assert!(!accept_capture("="));
        assert!(is_reserved_typing("Ctrl+Shift+V"));
        assert!(is_reserved_typing("b"));
        assert!(is_reserved_typing("Shift+Enter"));
        assert!(!is_reserved_typing("Escape"));
        assert!(!is_reserved_typing("Ctrl+Shift+B"));
        assert!(!is_reserved_typing("Enter"));
        assert!(!accept_capture("Enter"));
        assert!(accept_capture("Escape"));
        assert!(accept_capture("Ctrl+B"));
        assert!(!accept_capture("Ctrl+C"));
    }

    #[test]
    fn corrupt_and_unknown_entries_fall_back() {
        assert!(sanitize_json("not json").is_empty());
        assert!(sanitize_json(&"x".repeat(MAX_BYTES + 1)).is_empty());
        let parsed = sanitize_json(
            r#"{"version":1,"overrides":{"sidebar.toggle":"Ctrl+Shift+B","nope":"Ctrl+1","view.chat":"Ctrl+C","zzz.later":"Ctrl+Shift+B","aaa.kept":"not a key"}}"#,
        );
        assert_eq!(parsed.get("sidebar.toggle").map(String::as_str), Some("Ctrl+Shift+B"));
        assert!(!parsed.contains_key("nope"));
        assert!(!parsed.contains_key("view.chat"));
        assert!(!parsed.contains_key("zzz.later"));
        assert!(!parsed.contains_key("aaa.kept"));
    }

    #[test]
    fn duplicate_chords_keep_the_smaller_id() {
        let parsed = sanitize_json(
            r#"{"version":1,"overrides":{"sidebar.toggle":"Ctrl+Shift+K","view.chat":"Ctrl+Shift+K"}}"#,
        );
        assert_eq!(parsed.get("sidebar.toggle").map(String::as_str), Some("Ctrl+Shift+K"));
        assert!(!parsed.contains_key("view.chat"));
    }
}
