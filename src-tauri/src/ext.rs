//! User themes and declarative plugins. Files under the app config dir are untrusted.
//! A bad file becomes a short note. Nothing in here is executed, logged, or sent to grok.com.
//! Validators stay in sync with `src/lib/theme.ts` and `src/lib/plugins.ts`.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const MAX_BYTES: usize = 16 * 1024;
const MAX_THEMES: usize = 32;
const MAX_PLUGINS: usize = 32;
const MAX_THEME_REFS: usize = 8;
const MAX_COMMANDS: usize = 16;
const MAX_NOTES: usize = 24;
const MAX_ENABLED: usize = 32;
const PROMPT_MAX: usize = 400;
const ENABLED_FILE: &str = "plugins-enabled.json";

/// Same ids as `BUILTINS` in `src/lib/theme.ts`.
const BUILTINS: [&str; 16] = [
    "dark",
    "ayu-dark",
    "light",
    "system",
    "dracula",
    "nord",
    "catppuccin-mocha",
    "tokyo-night",
    "gruvbox-dark",
    "one-dark",
    "solarized-dark",
    "github-dark",
    "rose-pine",
    "catppuccin-latte",
    "solarized-light",
    "github-light",
];

/// Action ids from `src/lib/shortcuts.ts`. A plugin command may name one of these, and nothing else.
const ACTIONS: [&str; 34] = [
    "chat.new",
    "chat.search",
    "chat.searchGrok",
    "chat.prev",
    "chat.next",
    "chat.focusInput",
    "chat.find",
    "chat.reload",
    "chat.reloadKey",
    "chat.copyAnswer",
    "chat.copyCode",
    "chat.sendToSession",
    "help.shortcuts",
    "view.chat",
    "view.terminal",
    "view.settings",
    "view.zoomIn",
    "view.zoomOut",
    "view.zoomReset",
    "sidebar.toggle",
    "sidebar.grok",
    "sidebar.focus",
    "sidebar.up",
    "sidebar.down",
    "sidebar.left",
    "sidebar.right",
    "sidebar.open",
    "sidebar.focusInput",
    "terminal.new",
    "terminal.next",
    "terminal.prev",
    "terminal.focus",
    "theme.cycle",
    "usage.toggle",
];

const COLOR_TOKENS: [&str; 31] = [
    "--canvas",
    "--pane",
    "--elevated",
    "--ink",
    "--ink-secondary",
    "--ink-tertiary",
    "--border",
    "--border-strong",
    "--accent",
    "--danger",
    "--success",
    "--warn",
    "--label-blue",
    "--label-green",
    "--label-amber",
    "--label-red",
    "--label-slate",
    "--label-sand",
    "--usage-build",
    "--usage-chat",
    "--usage-imagine",
    "--usage-app",
    "--usage-other",
    "--usage-bot",
    "--usage-total",
    "--avatar-1",
    "--avatar-2",
    "--avatar-3",
    "--avatar-4",
    "--avatar-5",
    "--avatar-6",
];

const FONT_TOKENS: [&str; 2] = ["--font-ui", "--font-mono"];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePayload {
    pub id: String,
    pub name: String,
    pub base: String,
    pub tokens: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct NotePayload {
    pub file: String,
    pub reason: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemesPayload {
    pub dir: String,
    pub themes: Vec<ThemePayload>,
    pub notes: Vec<NotePayload>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandPayload {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub action_id: String,
    pub prompt: String,
}

#[derive(Clone, Serialize)]
pub struct PluginPayload {
    pub id: String,
    pub name: String,
    pub version: String,
    pub enabled: bool,
    pub themes: Vec<ThemePayload>,
    pub commands: Vec<CommandPayload>,
}

#[derive(Serialize)]
pub struct PluginsPayload {
    pub dir: String,
    pub plugins: Vec<PluginPayload>,
    pub notes: Vec<NotePayload>,
}

struct Notes {
    items: Vec<NotePayload>,
}

impl Notes {
    fn new() -> Self {
        Self { items: Vec::new() }
    }

    fn push(&mut self, file: &str, reason: &'static str) {
        if self.items.len() >= MAX_NOTES {
            return;
        }
        self.items.push(NotePayload {
            file: safe_label(file),
            reason: reason.to_string(),
        });
    }
}

pub(crate) fn safe_label(name: &str) -> String {
    if !name.is_empty()
        && name.len() <= 80
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        name.to_string()
    } else {
        "file".to_string()
    }
}

fn builtin(id: &str) -> bool {
    BUILTINS.contains(&id)
}

fn custom_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn banned(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    ["url(", ";", "{", "}", "/*", "expression"].iter().any(|needle| lower.contains(needle))
}

fn byte(part: &str) -> bool {
    if part.is_empty() || part.len() > 3 || !part.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    part.parse::<u16>().map(|n| n <= 255).unwrap_or(false)
}

fn valid_alpha(part: &str) -> bool {
    if let Some(num) = part.strip_suffix('%') {
        return !num.is_empty() && num.len() <= 3 && num.chars().all(|c| c.is_ascii_digit()) && num.parse::<u16>().map(|n| n <= 100).unwrap_or(false);
    }
    if part == "0" || part == "1" {
        return true;
    }
    let Some((whole, frac)) = part.split_once('.') else {
        return false;
    };
    if frac.is_empty() || frac.len() > 6 || !frac.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    if whole.is_empty() || whole == "0" {
        return true;
    }
    whole == "1" && frac.chars().all(|c| c == '0')
}

fn rgb(inner: &str, alpha: bool) -> bool {
    let bits: Vec<&str> = inner.split(',').map(str::trim).collect();
    if bits.len() != if alpha { 4 } else { 3 } {
        return false;
    }
    if !bits[..3].iter().all(|part| byte(part)) {
        return false;
    }
    if alpha {
        valid_alpha(bits[3])
    } else {
        true
    }
}

pub(crate) fn valid_color(value: &str) -> bool {
    if value.len() > 80 || banned(value) {
        return false;
    }
    if let Some(hex) = value.strip_prefix('#') {
        return matches!(hex.len(), 3 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit());
    }
    if let Some(inner) = value.strip_prefix("rgb(").and_then(|rest| rest.strip_suffix(')')) {
        return rgb(inner, false);
    }
    if let Some(inner) = value.strip_prefix("rgba(").and_then(|rest| rest.strip_suffix(')')) {
        return rgb(inner, true);
    }
    false
}

fn valid_font(value: &str) -> bool {
    if value.is_empty() || value.len() > 120 || banned(value) {
        return false;
    }
    let mut letter = false;
    for ch in value.chars() {
        let ok = ch.is_ascii_alphanumeric() || matches!(ch, ' ' | ',' | '.' | '"' | '\'' | '_' | '-');
        if !ok {
            return false;
        }
        if ch.is_ascii_alphabetic() {
            letter = true;
        }
    }
    letter
}

pub(crate) fn valid_name(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 60 || trimmed != value {
        return false;
    }
    if value.chars().any(|ch| ch.is_control() || ch == '<' || ch == '>') || banned(value) {
        return false;
    }
    true
}

fn valid_version(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_alphanumeric() || value.len() > 32 {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '+' | '-'))
}

fn ident(part: &str, lead_alpha: bool) -> bool {
    if part.is_empty() || part.len() > 32 {
        return false;
    }
    let mut chars = part.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    let lead = if lead_alpha {
        first.is_ascii_lowercase()
    } else {
        first.is_ascii_lowercase() || first.is_ascii_digit()
    };
    lead && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit())
}

fn command_id(id: &str) -> bool {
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
        if rest > 3 {
            return false;
        }
    }
    rest >= 1
}

fn known_action(id: &str) -> bool {
    ACTIONS.contains(&id)
}

fn token_kind(name: &str) -> Option<&'static str> {
    if COLOR_TOKENS.contains(&name) {
        Some("color")
    } else if FONT_TOKENS.contains(&name) {
        Some("font")
    } else {
        None
    }
}

fn prompt_ok(value: &str) -> bool {
    !value.is_empty() && value.len() <= PROMPT_MAX && value.chars().all(|ch| !ch.is_control())
}

fn keys_exact(obj: &serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    obj.len() == allowed.len() && obj.keys().all(|key| allowed.contains(&key.as_str()))
}

fn parse_theme(bytes: &[u8], seen: &mut HashSet<String>) -> Result<ThemePayload, &'static str> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "not json")?;
    let obj = value.as_object().ok_or("not json")?;
    if !keys_exact(obj, &["id", "name", "base", "tokens"]) {
        return Err("not json");
    }
    let id = obj.get("id").and_then(Value::as_str).ok_or("bad id")?;
    if !custom_id(id) {
        return Err("bad id");
    }
    if builtin(id) {
        return Err("built-in id");
    }
    let name = obj.get("name").and_then(Value::as_str).ok_or("bad name")?;
    if !valid_name(name) {
        return Err("bad name");
    }
    let base = obj.get("base").and_then(Value::as_str).ok_or("bad base")?;
    if base != "dark" && base != "light" {
        return Err("bad base");
    }
    let tokens_val = obj.get("tokens").and_then(Value::as_object).ok_or("not json")?;
    if tokens_val.len() > COLOR_TOKENS.len() + FONT_TOKENS.len() {
        return Err("unknown token");
    }
    let mut tokens = BTreeMap::new();
    for (key, entry) in tokens_val {
        let kind = token_kind(key).ok_or("unknown token")?;
        let text = entry.as_str().ok_or("rejected value")?.trim();
        if banned(text) {
            return Err("rejected value");
        }
        if kind == "color" && !valid_color(text) {
            return Err("bad color");
        }
        if kind == "font" && !valid_font(text) {
            return Err("bad font");
        }
        tokens.insert(key.clone(), text.to_string());
    }
    if !seen.insert(id.to_string()) {
        return Err("duplicate id");
    }
    Ok(ThemePayload {
        id: id.to_string(),
        name: name.to_string(),
        base: base.to_string(),
        tokens,
    })
}

pub(crate) fn ensure_file_inside(root: &Path, path: &Path) -> Result<(), &'static str> {
    let root_canon = root.canonicalize().map_err(|_| "unreadable")?;
    let canon = path.canonicalize().map_err(|_| "unreadable")?;
    if !canon.starts_with(&root_canon) {
        return Err("path escape");
    }
    if !canon.is_file() {
        return Err("unreadable");
    }
    Ok(())
}

pub(crate) fn read_capped(path: &Path, cap: usize) -> Result<Vec<u8>, &'static str> {
    let meta = fs::metadata(path).map_err(|_| "unreadable")?;
    if !meta.is_file() || meta.len() > cap as u64 {
        return Err(if meta.is_file() { "too large" } else { "unreadable" });
    }
    let bytes = fs::read(path).map_err(|_| "unreadable")?;
    if bytes.len() > cap {
        return Err("too large");
    }
    Ok(bytes)
}

/// Relative path that cannot climb out of `root`. The file does not have to exist yet.
fn lexical_join(root: &Path, rel: &str) -> Result<PathBuf, ()> {
    if rel.is_empty() || rel.len() > 180 || rel.chars().any(|ch| ch == '\\' || ch == ':' || ch == '\0') {
        return Err(());
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err(());
    }
    let mut out = root.to_path_buf();
    let mut depth = 0;
    let mut any = false;
    for comp in rel_path.components() {
        match comp {
            Component::Normal(part) => {
                let text = part.to_string_lossy();
                if text.is_empty()
                    || text.len() > 80
                    || text.starts_with('.')
                    || text.contains("..")
                    || !text.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.')
                {
                    return Err(());
                }
                out.push(part);
                depth += 1;
                any = true;
                if depth > 4 {
                    return Err(());
                }
            }
            Component::CurDir => {}
            _ => return Err(()),
        }
    }
    if !any || !out.starts_with(root) {
        return Err(());
    }
    Ok(out)
}

enum Located {
    Ok(PathBuf),
    Missing,
    Escape,
}

fn locate(root: &Path, rel: &str) -> Located {
    let joined = match lexical_join(root, rel) {
        Ok(path) => path,
        Err(()) => return Located::Escape,
    };
    if !joined.exists() {
        return Located::Missing;
    }
    match ensure_file_inside(root, &joined) {
        Ok(()) => Located::Ok(joined),
        Err("path escape") => Located::Escape,
        Err(_) => Located::Missing,
    }
}

fn plain_name(name: &std::ffi::OsStr) -> Option<String> {
    let text = name.to_str()?;
    if text == "." || text == ".." || text.contains('/') || text.contains('\\') {
        return None;
    }
    if text.len() > 80 || !text.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.') {
        return None;
    }
    Some(text.to_string())
}

pub fn themes_from_dir(dir: &Path) -> (Vec<ThemePayload>, Vec<NotePayload>) {
    let mut notes = Notes::new();
    let mut themes = Vec::new();
    let mut seen = HashSet::new();
    let Ok(rd) = fs::read_dir(dir) else {
        return (themes, notes.items);
    };
    let mut files: Vec<(String, PathBuf)> = Vec::new();
    let mut count = 0;
    for ent in rd {
        count += 1;
        if count > MAX_THEMES {
            notes.push("themes", "too many");
            break;
        }
        let Ok(ent) = ent else { continue };
        let Some(name) = plain_name(&ent.file_name()) else {
            notes.push("theme", "bad id");
            continue;
        };
        if !name.ends_with(".json") || name.starts_with('.') {
            continue;
        }
        files.push((name, ent.path()));
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    for (name, path) in files {
        if let Err(reason) = ensure_file_inside(dir, &path) {
            notes.push(&name, reason);
            continue;
        }
        let bytes = match read_capped(&path, MAX_BYTES) {
            Ok(bytes) => bytes,
            Err(reason) => {
                notes.push(&name, reason);
                continue;
            }
        };
        match parse_theme(&bytes, &mut seen) {
            Ok(theme) => themes.push(theme),
            Err(reason) => notes.push(&name, reason),
        }
    }
    (themes, notes.items)
}

fn parse_command(value: &Value, seen: &mut HashSet<String>) -> Result<CommandPayload, &'static str> {
    let obj = value.as_object().ok_or("bad command")?;
    if !keys_exact(obj, &["id", "label", "action"]) {
        return Err("bad command");
    }
    let id = obj.get("id").and_then(Value::as_str).ok_or("bad command")?;
    if !command_id(id) || known_action(id) || !seen.insert(id.to_string()) {
        return Err("bad command");
    }
    let label = obj.get("label").and_then(Value::as_str).ok_or("bad command")?;
    if !valid_name(label) {
        return Err("bad command");
    }
    let action = obj.get("action").ok_or("bad command")?;
    if let Some(name) = action.as_str() {
        if !known_action(name) {
            return Err("unknown action");
        }
        return Ok(CommandPayload {
            id: id.to_string(),
            label: label.to_string(),
            kind: "registry".to_string(),
            action_id: name.to_string(),
            prompt: String::new(),
        });
    }
    let obj = action.as_object().ok_or("unknown action")?;
    if !keys_exact(obj, &["type", "prompt"]) {
        return Err("unknown action");
    }
    let kind = obj.get("type").and_then(Value::as_str).ok_or("unknown action")?;
    if kind != "terminal.prompt" {
        return Err("unknown action");
    }
    let prompt = obj.get("prompt").and_then(Value::as_str).ok_or("unknown action")?;
    if !prompt_ok(prompt) {
        return Err("unknown action");
    }
    Ok(CommandPayload {
        id: id.to_string(),
        label: label.to_string(),
        kind: "terminal.prompt".to_string(),
        action_id: String::new(),
        prompt: prompt.to_string(),
    })
}

pub fn plugins_from_dir(dir: &Path, enabled: &BTreeSet<String>, reserved: &HashSet<String>) -> (Vec<PluginPayload>, Vec<NotePayload>) {
    let mut notes = Notes::new();
    let mut plugins = Vec::new();
    let mut theme_ids = reserved.clone();
    let Ok(rd) = fs::read_dir(dir) else {
        return (plugins, notes.items);
    };
    let Some(root_canon) = dir.canonicalize().ok() else {
        return (plugins, notes.items);
    };
    let mut folders: Vec<(String, PathBuf)> = Vec::new();
    let mut count = 0;
    for ent in rd {
        count += 1;
        if count > MAX_PLUGINS {
            notes.push("plugins", "too many");
            break;
        }
        let Ok(ent) = ent else { continue };
        let Some(name) = plain_name(&ent.file_name()) else {
            notes.push("plugin", "bad id");
            continue;
        };
        let ft = match ent.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if ft.is_symlink() {
            notes.push(&name, "path escape");
            continue;
        }
        if !ft.is_dir() {
            continue;
        }
        let child = match ent.path().canonicalize() {
            Ok(path) if path.starts_with(&root_canon) => path,
            Ok(_) => {
                notes.push(&name, "path escape");
                continue;
            }
            Err(_) => {
                notes.push(&name, "unreadable");
                continue;
            }
        };
        let _ = child;
        folders.push((name, ent.path()));
    }
    folders.sort_by(|a, b| a.0.cmp(&b.0));
    for (name, path) in folders {
        let is_on = enabled.contains(&name);
        match load_one(&path, &name, is_on, &mut theme_ids) {
            Ok((plugin, extra)) => {
                for (reason, file) in extra {
                    notes.push(&file, reason);
                }
                plugins.push(plugin);
            }
            Err(reason) => notes.push(&name, reason),
        }
    }
    (plugins, notes.items)
}

fn load_one(
    dir: &Path,
    folder: &str,
    enabled: bool,
    reserved: &mut HashSet<String>,
) -> Result<(PluginPayload, Vec<(&'static str, String)>), &'static str> {
    let manifest = dir.join("plugin.json");
    ensure_file_inside(dir, &manifest)?;
    let bytes = read_capped(&manifest, MAX_BYTES)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "not json")?;
    let obj = value.as_object().ok_or("not json")?;
    if !keys_exact(obj, &["id", "name", "version", "themes", "commands"]) {
        return Err("not json");
    }
    let id = obj.get("id").and_then(Value::as_str).ok_or("bad id")?;
    if id != folder || !custom_id(id) || builtin(id) {
        return Err("bad id");
    }
    let name = obj.get("name").and_then(Value::as_str).ok_or("bad name")?;
    if !valid_name(name) {
        return Err("bad name");
    }
    let version = obj.get("version").and_then(Value::as_str).ok_or("bad version")?;
    if !valid_version(version) {
        return Err("bad version");
    }
    let theme_list = obj.get("themes").and_then(Value::as_array).ok_or("not json")?;
    if theme_list.len() > MAX_THEME_REFS {
        return Err("too many");
    }
    let mut pending: Vec<(String, Result<PathBuf, &'static str>)> = Vec::new();
    for entry in theme_list {
        let rel = entry.as_str().ok_or("not json")?;
        let label = safe_label(Path::new(rel).file_name().and_then(|part| part.to_str()).unwrap_or("theme"));
        match locate(dir, rel) {
            Located::Escape => return Err("path escape"),
            Located::Missing => pending.push((label, Err("unreadable"))),
            Located::Ok(path) => pending.push((label, Ok(path))),
        }
    }
    let command_list = obj.get("commands").and_then(Value::as_array).ok_or("not json")?;
    if command_list.len() > MAX_COMMANDS {
        return Err("too many");
    }
    let mut seen_commands = HashSet::new();
    let mut commands = Vec::new();
    for entry in command_list {
        commands.push(parse_command(entry, &mut seen_commands)?);
    }
    let mut themes = Vec::new();
    let mut extra = Vec::new();
    for (label, located) in pending {
        let path = match located {
            Ok(path) => path,
            Err(reason) => {
                extra.push((reason, label));
                continue;
            }
        };
        let bytes = match read_capped(&path, MAX_BYTES) {
            Ok(bytes) => bytes,
            Err(reason) => {
                extra.push((reason, label));
                continue;
            }
        };
        match parse_theme(&bytes, reserved) {
            Ok(theme) => themes.push(theme),
            Err(reason) => extra.push((reason, label)),
        }
    }
    Ok((
        PluginPayload {
            id: id.to_string(),
            name: name.to_string(),
            version: version.to_string(),
            enabled,
            themes,
            commands,
        },
        extra,
    ))
}

pub fn sanitize_enabled(ids: &[String]) -> BTreeSet<String> {
    let mut set = BTreeSet::new();
    for id in ids {
        if custom_id(id) && !builtin(id) {
            set.insert(id.clone());
        }
        if set.len() >= MAX_ENABLED {
            break;
        }
    }
    set
}

fn read_enabled(config: &Path) -> BTreeSet<String> {
    let path = config.join(ENABLED_FILE);
    let Ok(bytes) = read_capped(&path, MAX_BYTES) else {
        return BTreeSet::new();
    };
    let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
        return BTreeSet::new();
    };
    let Some(list) = value.get("enabled").and_then(Value::as_array) else {
        return BTreeSet::new();
    };
    let ids = list.iter().filter_map(|item| item.as_str().map(str::to_string)).collect::<Vec<_>>();
    sanitize_enabled(&ids)
}

fn write_enabled(config: &Path, ids: &BTreeSet<String>) -> Result<(), String> {
    let body = serde_json::json!({ "version": 1, "enabled": ids });
    let text = serde_json::to_string(&body).map_err(|err| err.to_string())?;
    let path = config.join(ENABLED_FILE);
    let Some(dir) = path.parent() else {
        return Err("config path has no directory".into());
    };
    fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|err| err.to_string())?;
    fs::rename(&tmp, path).map_err(|err| err.to_string())
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|err| err.to_string())
}

fn child_dir(app: &AppHandle, child: &str) -> Result<PathBuf, String> {
    let dir = config_dir(app)?.join(child);
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    Ok(dir)
}

fn themes_payload(app: &AppHandle) -> ThemesPayload {
    let Ok(dir) = child_dir(app, "themes") else {
        return ThemesPayload {
            dir: String::new(),
            themes: Vec::new(),
            notes: vec![NotePayload { file: "themes".into(), reason: "unreadable".into() }],
        };
    };
    let (themes, notes) = themes_from_dir(&dir);
    ThemesPayload {
        dir: dir.to_string_lossy().into_owned(),
        themes,
        notes,
    }
}

fn plugins_payload(app: &AppHandle) -> PluginsPayload {
    let Ok(config) = config_dir(app) else {
        return PluginsPayload {
            dir: String::new(),
            plugins: Vec::new(),
            notes: vec![NotePayload { file: "plugins".into(), reason: "unreadable".into() }],
        };
    };
    let dir = match child_dir(app, "plugins") {
        Ok(dir) => dir,
        Err(_) => {
            return PluginsPayload {
                dir: String::new(),
                plugins: Vec::new(),
                notes: vec![NotePayload { file: "plugins".into(), reason: "unreadable".into() }],
            };
        }
    };
    let themes_dir = config.join("themes");
    let reserved = themes_from_dir(&themes_dir).0.into_iter().map(|theme| theme.id).collect();
    let enabled = read_enabled(&config);
    let (plugins, notes) = plugins_from_dir(&dir, &enabled, &reserved);
    PluginsPayload {
        dir: dir.to_string_lossy().into_owned(),
        plugins,
        notes,
    }
}

fn open_child(app: &AppHandle, child: &str) -> Result<(), String> {
    let dir = child_dir(app, child)?;
    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn themes_load(app: AppHandle) -> ThemesPayload {
    themes_payload(&app)
}

#[tauri::command]
pub fn plugins_load(app: AppHandle) -> PluginsPayload {
    plugins_payload(&app)
}

#[tauri::command]
pub fn plugins_set_enabled(app: AppHandle, enabled: Vec<String>) -> Result<PluginsPayload, String> {
    let config = config_dir(&app)?;
    write_enabled(&config, &sanitize_enabled(&enabled))?;
    Ok(plugins_payload(&app))
}

#[tauri::command]
pub fn themes_open_folder(app: AppHandle) -> Result<(), String> {
    open_child(&app, "themes")
}

#[tauri::command]
pub fn plugins_open_folder(app: AppHandle) -> Result<(), String> {
    open_child(&app, "plugins")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn scratch() -> PathBuf {
        static N: AtomicU64 = AtomicU64::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("gd-f007-ext-{t}-{n}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn theme(id: &str, tokens: &[(&str, &str)]) -> String {
        let mut map = serde_json::Map::new();
        for (key, value) in tokens {
            map.insert((*key).to_string(), Value::String((*value).to_string()));
        }
        serde_json::json!({
            "id": id,
            "name": "Sample",
            "base": "dark",
            "tokens": Value::Object(map),
        })
        .to_string()
    }

    #[test]
    fn builtin_ids_match_the_ui_and_are_reserved() {
        let ui = include_str!("../../src/lib/theme.ts");
        let list = ui.split("export const BUILTINS = [").nth(1).unwrap().split("] as const").next().unwrap();
        let ids: Vec<&str> = list.split("id: \"").skip(1).filter_map(|part| part.split('"').next()).collect();
        assert_eq!(ids, BUILTINS);
        let dir = scratch();
        for id in BUILTINS {
            fs::write(dir.join(format!("{id}.json")), theme(id, &[("--canvas", "#112233")])).unwrap();
        }
        let (themes, notes) = themes_from_dir(&dir);
        assert!(themes.is_empty());
        assert_eq!(notes.iter().filter(|n| n.reason == "built-in id").count(), BUILTINS.len());
    }

    #[test]
    fn partial_theme_keeps_only_known_tokens() {
        let root = scratch();
        let dir = root.join("themes");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("dusk.json"),
            theme("dusk", &[("--canvas", "#112233"), ("--ink", "rgba(230, 229, 227, 0.65)")]),
        )
        .unwrap();
        let (themes, notes) = themes_from_dir(&dir);
        assert!(notes.is_empty(), "{notes:?}");
        assert_eq!(themes.len(), 1);
        assert_eq!(themes[0].id, "dusk");
        assert_eq!(themes[0].tokens.get("--canvas").map(String::as_str), Some("#112233"));
        assert!(!themes[0].tokens.contains_key("--pane"));
        assert!(!themes[0].tokens.contains_key("--font-ui"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn hostile_theme_values_are_notes_without_the_body() {
        let root = scratch();
        let dir = root.join("themes");
        fs::create_dir_all(&dir).unwrap();
        let marker = "ZZHOSTILEMARKER";
        let evil = format!("expression({marker})");
        fs::write(dir.join("evil.json"), theme("evil", &[("--canvas", evil.as_str())])).unwrap();
        fs::write(dir.join("semi.json"), theme("semi", &[("--ink", "#fff; color:red")])).unwrap();
        fs::write(dir.join("brace.json"), theme("brace", &[("--ink", "#fff{}")])).unwrap();
        fs::write(dir.join("comment.json"), theme("comment", &[("--accent", "#fff/*x*/")])).unwrap();
        fs::write(dir.join("url.json"), theme("url", &[("--font-ui", "url(https://evil)")])).unwrap();
        fs::write(dir.join("dark.json"), theme("dark", &[("--canvas", "#112233")])).unwrap();
        fs::write(dir.join("big.json"), "x".repeat(MAX_BYTES + 8)).unwrap();
        let (themes, notes) = themes_from_dir(&dir);
        assert!(themes.is_empty());
        let blob = notes.iter().map(|n| format!("{} {}", n.file, n.reason)).collect::<Vec<_>>().join("\n");
        assert!(!blob.contains(marker));
        assert!(!blob.contains("color:red"));
        assert!(notes.iter().any(|n| n.file == "evil.json" && n.reason == "rejected value"));
        assert!(notes.iter().any(|n| n.file == "semi.json" && n.reason == "rejected value"));
        assert!(notes.iter().any(|n| n.file == "brace.json" && n.reason == "rejected value"));
        assert!(notes.iter().any(|n| n.file == "comment.json" && n.reason == "rejected value"));
        assert!(notes.iter().any(|n| n.file == "url.json" && n.reason == "rejected value"));
        assert!(notes.iter().any(|n| n.file == "dark.json" && n.reason == "built-in id"));
        assert!(notes.iter().any(|n| n.file == "big.json" && n.reason == "too large"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn path_escape_and_unknown_action_reject_the_plugin() {
        let root = scratch();
        let plugins = root.join("plugins");
        let sample = plugins.join("sample");
        let outside = root.join("secret.json");
        fs::create_dir_all(&sample).unwrap();
        fs::write(&outside, theme("secret", &[("--canvas", "#112233")])).unwrap();
        fs::write(
            sample.join("plugin.json"),
            r#"{"id":"sample","name":"Sample","version":"1.0.0","themes":["../secret.json"],"commands":[{"id":"sample.hello","label":"Say hello","action":{"type":"terminal.prompt","prompt":"Hello"}}]}"#,
        )
        .unwrap();
        let (loaded, notes) = plugins_from_dir(&plugins, &BTreeSet::new(), &HashSet::new());
        assert!(loaded.is_empty());
        assert!(notes.iter().any(|n| n.file == "sample" && n.reason == "path escape"));

        let bad = plugins.join("badact");
        fs::create_dir_all(&bad).unwrap();
        fs::write(
            bad.join("plugin.json"),
            r#"{"id":"badact","name":"Bad","version":"1.0.0","themes":[],"commands":[{"id":"badact.run","label":"Run","action":"nope.missing"}]}"#,
        )
        .unwrap();
        let (loaded, notes) = plugins_from_dir(&plugins, &BTreeSet::new(), &HashSet::new());
        assert!(loaded.iter().all(|p| p.id != "badact"));
        assert!(notes.iter().any(|n| n.file == "badact" && n.reason == "unknown action"));

        let ok = plugins.join("sampleok");
        fs::create_dir_all(ok.join("nested")).unwrap();
        fs::write(ok.join("nested").join("tone.json"), theme("sample-dusk", &[("--accent", "#abc")])).unwrap();
        fs::write(
            ok.join("plugin.json"),
            r#"{"id":"sampleok","name":"Sample Ok","version":"1.0.0","themes":["nested/tone.json"],"commands":[{"id":"sampleok.hello","label":"Say hello","action":{"type":"terminal.prompt","prompt":"Say hello in one sentence."}},{"id":"sampleok.chat","label":"Open Chat","action":"view.chat"}]}"#,
        )
        .unwrap();
        let mut enabled = BTreeSet::new();
        enabled.insert("sampleok".to_string());
        let (loaded, notes) = plugins_from_dir(&plugins, &enabled, &HashSet::new());
        assert!(notes.iter().all(|n| n.file != "sampleok"), "{notes:?}");
        let plugin = loaded.iter().find(|p| p.id == "sampleok").expect("sampleok");
        assert!(plugin.enabled);
        assert_eq!(plugin.commands.len(), 2);
        assert_eq!(plugin.commands[0].kind, "terminal.prompt");
        assert_eq!(plugin.commands[1].action_id, "view.chat");
        assert_eq!(plugin.themes[0].id, "sample-dusk");
        assert!(!plugin.themes[0].tokens.contains_key("--canvas"));
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_out_of_the_themes_folder_is_rejected() {
        let root = scratch();
        let themes = root.join("themes");
        fs::create_dir_all(&themes).unwrap();
        let outside = root.join("secret.json");
        fs::write(&outside, theme("secret", &[("--canvas", "#112233")])).unwrap();
        std::os::unix::fs::symlink(&outside, themes.join("linked.json")).unwrap();
        let (loaded, notes) = themes_from_dir(&themes);
        assert!(loaded.is_empty());
        assert!(notes.iter().any(|n| n.file == "linked.json" && n.reason == "path escape"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn absolute_and_parent_paths_do_not_resolve() {
        let root = scratch();
        assert!(lexical_join(&root, "../secret.json").is_err());
        assert!(lexical_join(&root, "/tmp/secret.json").is_err());
        assert!(lexical_join(&root, "nested/../../secret.json").is_err());
        assert!(lexical_join(&root, "nested/tone.json").is_ok());
        let ids = vec!["Ok".into(), "sample".into(), "dark".into(), "also-ok".into()];
        let clean = sanitize_enabled(&ids);
        assert!(clean.contains("sample"));
        assert!(clean.contains("also-ok"));
        assert!(!clean.contains("dark"));
        assert!(!clean.contains("Ok"));
        let _ = fs::remove_dir_all(root);
    }
}
