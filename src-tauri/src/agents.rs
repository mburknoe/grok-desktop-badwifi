//! Agent registry (F-040): the built-in ACP agents, user manifests in
//! `<config>/agents/*.json`, detection, and how each one is launched.
//!
//! Detection only looks at files. It never starts an agent and never reads an
//! agent's config or credentials. Nothing is installed or downloaded. A launch is
//! a program plus a fixed argv: no shell, nothing built from prompt text. A user
//! manifest runs only after the user approved the exact file (content hash).

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::ext::{ensure_file_inside, read_capped, safe_label, valid_name, NotePayload};
use crate::terminal;

pub const GROK: &str = "grok";
const MANIFEST_DIR: &str = "agents";
const SETTINGS_FILE: &str = "agents.json";
const MAX_MANIFEST: usize = 16 * 1024;
const MAX_SETTINGS: usize = 64 * 1024;
const MAX_AGENTS: usize = 32;
const MAX_ITEMS: usize = 32;
const MAX_NOTES: usize = 24;
const MAX_SHIM: usize = 8 * 1024;

struct Builtin {
    id: &'static str,
    name: &'static str,
    command: &'static str,
    args: &'static [&'static str],
    install: &'static str,
    install_windows: &'static str,
    docs: &'static str,
    sign_in: &'static str,
}

const fn npm(
    id: &'static str,
    name: &'static str,
    command: &'static str,
    args: &'static [&'static str],
    install: &'static str,
    docs: &'static str,
    sign_in: &'static str,
) -> Builtin {
    Builtin { id, name, command, args, install, install_windows: install, docs, sign_in }
}

/// Launches from docs/architecture/agent-hub.md section 2. Do not add
/// auto-approve flags.
const BUILTINS: [Builtin; 10] = [
    Builtin {
        id: GROK,
        name: "Grok Build",
        command: "grok",
        args: &["agent", "--no-leader", "stdio"],
        install: "curl -fsSL https://x.ai/cli/install.sh | bash",
        install_windows: "irm https://x.ai/cli/install.ps1 | iex",
        docs: "https://docs.x.ai/build/overview",
        sign_in: "run `grok login` in a terminal",
    },
    npm(
        "claude",
        "Claude Code",
        "claude-agent-acp",
        &[],
        "npm i -g @agentclientprotocol/claude-agent-acp",
        "https://github.com/agentclientprotocol/claude-agent-acp",
        "run `claude` once in a terminal to sign in",
    ),
    npm(
        "codex",
        "Codex CLI",
        "codex-acp",
        &[],
        "npm i -g @agentclientprotocol/codex-acp",
        "https://github.com/agentclientprotocol/codex-acp",
        "run `codex login` in a terminal",
    ),
    npm(
        "gemini",
        "Gemini CLI",
        "gemini",
        &["--acp"],
        "npm i -g @google/gemini-cli",
        "https://github.com/google-gemini/gemini-cli",
        "run `gemini` once in a terminal to sign in",
    ),
    npm(
        "copilot",
        "GitHub Copilot CLI",
        "copilot",
        &["--acp"],
        "npm i -g @github/copilot",
        "https://docs.github.com/copilot/concepts/agents/about-copilot-cli",
        "run `copilot` in a terminal and use /login",
    ),
    Builtin {
        id: "cursor",
        name: "Cursor CLI",
        command: "cursor-agent",
        args: &["acp"],
        install: "curl https://cursor.com/install -fsS | bash",
        install_windows: "irm 'https://cursor.com/install?win32=true' | iex",
        docs: "https://cursor.com/docs/cli/acp",
        sign_in: "run `cursor-agent login` in a terminal",
    },
    npm(
        "opencode",
        "OpenCode",
        "opencode",
        &["acp"],
        "npm i -g opencode-ai",
        "https://opencode.ai/docs/acp/",
        "run `opencode auth login` in a terminal",
    ),
    npm(
        "goose",
        "goose",
        "goose",
        &["acp"],
        "see goose-docs.ai, Getting started > Installation",
        "https://goose-docs.ai/docs/getting-started/installation",
        "run `goose configure` in a terminal",
    ),
    npm(
        "qwen",
        "Qwen Code",
        "qwen",
        &["--acp"],
        "npm i -g @qwen-code/qwen-code",
        "https://github.com/QwenLM/qwen-code",
        "run `qwen` once in a terminal to sign in",
    ),
    npm(
        "kimi",
        "Kimi Code",
        "kimi",
        &["acp"],
        "npm i -g @moonshot-ai/kimi-code",
        "https://github.com/MoonshotAI/kimi-code",
        "run `kimi login` in a terminal",
    ),
];

#[derive(Clone, Debug, Default)]
pub struct AgentDef {
    pub id: String,
    pub name: String,
    pub builtin: bool,
    pub command: String,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
    pub env_passthrough: Vec<String>,
    pub install: String,
    pub docs: String,
    pub sign_in: String,
    /// SHA-256 of the manifest file. Empty for built-ins.
    pub hash: String,
}

pub fn builtins() -> Vec<AgentDef> {
    BUILTINS
        .iter()
        .map(|b| AgentDef {
            id: b.id.into(),
            name: b.name.into(),
            builtin: true,
            command: b.command.into(),
            args: b.args.iter().map(|a| a.to_string()).collect(),
            install: if cfg!(windows) { b.install_windows } else { b.install }.into(),
            docs: b.docs.into(),
            sign_in: b.sign_in.into(),
            ..Default::default()
        })
        .collect()
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn plain_text(value: &str, max: usize) -> bool {
    value.len() <= max && !value.chars().any(|c| c.is_control() || is_bidi(c))
}

/// Characters that reorder or hide text, so an approval would not show what runs.
fn is_bidi(c: char) -> bool {
    matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

/// A bare program name searched on PATH, or an absolute path. Never relative:
/// that would resolve inside the project folder.
fn valid_command(command: &str) -> bool {
    if command.is_empty() || !plain_text(command, 512) {
        return false;
    }
    if Path::new(command).is_absolute() {
        return true;
    }
    !command.starts_with(['-', '.'])
        && command.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'))
}

fn valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && name.len() <= 64
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

const KEYS: [&str; 11] =
    ["schema", "id", "name", "command", "args", "env", "envPassthrough", "icon", "install", "docs", "capabilities"];

fn optional_text(obj: &serde_json::Map<String, Value>, key: &str) -> Result<String, ()> {
    match obj.get(key) {
        None => Ok(String::new()),
        Some(Value::String(s)) if plain_text(s, 300) => Ok(s.clone()),
        Some(_) => Err(()),
    }
}

fn string_list(value: Option<&Value>, ok: impl Fn(&str) -> bool) -> Result<Vec<String>, ()> {
    let Some(value) = value else { return Ok(Vec::new()) };
    let list = value.as_array().ok_or(())?;
    if list.len() > MAX_ITEMS {
        return Err(());
    }
    list.iter().map(|v| v.as_str().filter(|s| ok(s)).map(str::to_string).ok_or(())).collect()
}

pub fn parse_manifest(bytes: &[u8]) -> Result<AgentDef, &'static str> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "not json")?;
    let obj = value.as_object().ok_or("not json")?;
    if !obj.keys().all(|k| KEYS.contains(&k.as_str())) {
        return Err("unknown field");
    }
    if obj.get("schema").and_then(Value::as_u64) != Some(1) {
        return Err("bad schema");
    }
    let id = obj.get("id").and_then(Value::as_str).filter(|id| valid_id(id)).ok_or("bad id")?;
    if BUILTINS.iter().any(|b| b.id == id) {
        return Err("built-in id");
    }
    let name = obj.get("name").and_then(Value::as_str).filter(|n| valid_name(n) && plain_text(n, 60)).ok_or("bad name")?;
    let command = obj.get("command").and_then(Value::as_str).filter(|c| valid_command(c)).ok_or("bad command")?;
    let args = string_list(obj.get("args"), |a| plain_text(a, 1024)).map_err(|_| "bad args")?;
    let mut env = BTreeMap::new();
    if let Some(value) = obj.get("env") {
        let map = value.as_object().filter(|m| m.len() <= MAX_ITEMS).ok_or("bad env")?;
        for (key, entry) in map {
            let text = entry.as_str().filter(|s| plain_text(s, 1024)).ok_or("bad env")?;
            if !valid_env_name(key) {
                return Err("bad env");
            }
            env.insert(key.clone(), text.to_string());
        }
    }
    let env_passthrough = string_list(obj.get("envPassthrough"), valid_env_name).map_err(|_| "bad env")?;
    let install = optional_text(obj, "install").map_err(|_| "bad install hint")?;
    let docs = optional_text(obj, "docs").map_err(|_| "bad link")?;
    if !docs.is_empty() && !(docs.starts_with("https://") && !docs.contains(' ')) {
        return Err("bad link");
    }
    Ok(AgentDef {
        id: id.into(),
        name: name.into(),
        builtin: false,
        command: command.into(),
        args,
        env,
        env_passthrough,
        install,
        docs,
        sign_in: String::new(),
        hash: Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect(),
    })
}

/// User agents in file-name order. A bad file becomes a short note.
pub fn manifests_from_dir(dir: &Path) -> (Vec<AgentDef>, Vec<NotePayload>) {
    let mut agents: Vec<AgentDef> = Vec::new();
    let mut notes = Vec::new();
    let mut note = |file: &str, reason: &str| {
        if notes.len() < MAX_NOTES {
            notes.push(NotePayload { file: safe_label(file), reason: reason.into() });
        }
    };
    let Ok(entries) = fs::read_dir(dir) else { return (agents, notes) };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(OsStr::to_str) == Some("json"))
        .collect();
    files.sort();
    let mut seen = HashSet::new();
    for path in files {
        let file = path.file_name().and_then(OsStr::to_str).unwrap_or("file").to_string();
        let parsed = ensure_file_inside(dir, &path)
            .and_then(|_| read_capped(&path, MAX_MANIFEST))
            .and_then(|bytes| parse_manifest(&bytes));
        match parsed {
            Ok(def) if agents.len() >= MAX_AGENTS => note(&def.id, "too many agents"),
            Ok(def) if !seen.insert(def.id.clone()) => note(&file, "duplicate id"),
            Ok(def) => agents.push(def),
            Err(reason) => note(&file, reason),
        }
    }
    (agents, notes)
}

/// The user's choices. Grok's path override stays in `grok-cli.json` (F-029).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub default: String,
    pub off: BTreeSet<String>,
    pub paths: BTreeMap<String, String>,
    /// Manifest id to the content hash the user approved.
    pub approved: BTreeMap<String, String>,
}

pub fn read_settings(config: &Path) -> Settings {
    read_capped(&config.join(SETTINGS_FILE), MAX_SETTINGS)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn write_settings(config: &Path, settings: &Settings) -> Result<(), String> {
    let body = serde_json::to_vec(settings).map_err(|_| "Could not save.".to_string())?;
    if body.len() > MAX_SETTINGS {
        return Err("Could not save.".into());
    }
    let tmp = config.join(format!(".{SETTINGS_FILE}.tmp"));
    fs::create_dir_all(config)
        .and_then(|_| fs::write(&tmp, body))
        .and_then(|_| fs::rename(&tmp, config.join(SETTINGS_FILE)))
        .map_err(|_| "Could not save.".to_string())
}

/// A manifest may run only while its file is byte for byte what was approved.
pub fn approved(def: &AgentDef, settings: &Settings) -> bool {
    def.builtin || settings.approved.get(&def.id) == Some(&def.hash)
}

fn enabled(def: &AgentDef, settings: &Settings) -> bool {
    !settings.off.contains(&def.id) && approved(def, settings)
}

/// The saved default while it is usable, else grok, else the first usable agent.
pub fn effective_default(defs: &[AgentDef], settings: &Settings) -> String {
    let usable = |id: &str| defs.iter().any(|d| d.id == id && enabled(d, settings));
    if usable(&settings.default) {
        return settings.default.clone();
    }
    if usable(GROK) {
        return GROK.into();
    }
    defs.iter().find(|d| enabled(d, settings)).map_or_else(|| GROK.into(), |d| d.id.clone())
}

#[derive(Debug, PartialEq)]
pub enum Unresolved {
    /// Nothing by that name on PATH.
    Missing,
    /// Something is there (or the saved path is wrong) but it cannot be run safely.
    Unusable(String),
}

#[derive(Debug, PartialEq)]
pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The file that was found: the program itself, or the npm shim behind `node`.
    pub found: PathBuf,
}

fn extension(path: &Path) -> String {
    path.extension().and_then(OsStr::to_str).unwrap_or("").to_ascii_lowercase()
}

fn executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        true
    }
}

/// Absolute PATH entries only. A relative one would mean a different folder for
/// the app and for the agent, which starts inside the project.
fn path_dirs(path: &OsStr) -> impl Iterator<Item = PathBuf> + '_ {
    std::env::split_paths(path).filter(|dir| dir.is_absolute())
}

/// Files on PATH that could be `command`, best first.
fn candidates(command: &str, path: &OsStr, windows: bool) -> Vec<PathBuf> {
    if !windows {
        return path_dirs(path).map(|d| d.join(command)).filter(|p| p.is_file() && executable(p)).collect();
    }
    let has_ext = matches!(extension(Path::new(command)).as_str(), "exe" | "cmd" | "bat");
    let names: Vec<String> =
        if has_ext { vec![command.into()] } else { ["exe", "cmd", "bat"].iter().map(|e| format!("{command}.{e}")).collect() };
    let mut found: Vec<PathBuf> =
        path_dirs(path).flat_map(|d| names.iter().map(move |n| d.join(n))).filter(|p| p.is_file()).collect();
    // F-029: a real grok.exe anywhere on PATH wins over a script shim.
    if command == GROK {
        found.sort_by_key(|p| extension(p) != "exe");
    }
    found
}

fn find_node(shim_dir: &Path, path: &OsStr, windows: bool) -> Option<PathBuf> {
    let name = if windows { "node.exe" } else { "node" };
    std::iter::once(shim_dir.to_path_buf()).chain(path_dirs(path)).map(|d| d.join(name)).find(|p| p.is_file())
}

/// Every line npm's `cmd-shim` writes around the one that starts the script
/// (current and older layouts), lower-cased and without a leading `@`.
const SHIM_LINES: [&str; 17] = [
    "echo off",
    "goto start",
    ":find_dp0",
    "set dp0=%~dp0",
    "exit /b",
    ":start",
    "setlocal",
    "call :find_dp0",
    "if exist \"%dp0%\\node.exe\" (",
    "set \"_prog=%dp0%\\node.exe\"",
    ") else (",
    "set \"_prog=node\"",
    // cmd-shim writes ;.JS;=;% ; the form without the last ; is kept for good measure.
    "set pathext=%pathext:;.js;=;%",
    "set pathext=%pathext:;.js;=%",
    ")",
    "if exist \"%~dp0\\node.exe\" (",
    "",
];

/// How those start lines begin; what follows is `[flags] "<dp0>\script" %*`.
const SHIM_RUN: [&str; 5] = [
    // cmd-shim 7 and later (npm 11).
    // cmd-shim 9.0.2 and later move PATHEXT onto the start line.
    "endlocal & goto #_undefined_# 2>nul || title %comspec% & set pathext=%pathext:;.js;=;% & \"%_prog%\"",
    "endlocal & goto #_undefined_# 2>nul || title %comspec% & set pathext=%pathext:;.js;=% & \"%_prog%\"",
    "endlocal & goto #_undefined_# 2>nul || title %comspec% & \"%_prog%\"",
    "\"%~dp0\\node.exe\"",
    "node ",
];

/// `(node flags, script path relative to the shim)` from one start line.
fn run_line(rest: &str) -> Option<(Vec<String>, Vec<String>)> {
    let rest = rest.trim().strip_suffix("%*")?.trim_end().strip_suffix('"')?;
    let (flags, script) = rest.rsplit_once('"')?;
    let flags: Vec<String> = flags.split_whitespace().map(str::to_string).collect();
    let plain_flag = |f: &String| {
        f.starts_with('-') && f.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '=' | '_' | '.' | ',' | ':'))
    };
    if !flags.iter().all(plain_flag) {
        return None;
    }
    let lower = script.to_ascii_lowercase();
    let prefix = ["%dp0%\\", "%~dp0\\"].into_iter().find(|p| lower.starts_with(p))?;
    let parts: Vec<String> = script[prefix.len()..].split(['\\', '/']).map(str::to_string).collect();
    let safe = |p: &String| !p.is_empty() && p != "." && p != ".." && plain_text(p, 255) && !p.contains(['%', ':', '"']);
    parts.iter().all(safe).then_some((flags, parts))
}

/// Read an npm `.cmd`/`.bat` shim and return the `node <flags> <script>` it would
/// run. The shim itself is never executed. Anything that is not exactly npm's
/// layout is refused, so no `cmd.exe` and no unexpected extra step.
pub fn resolve_shim(shim: &Path, path: &OsStr, windows: bool) -> Result<Launch, String> {
    let name = shim.file_name().and_then(OsStr::to_str).unwrap_or("script");
    let refuse = || {
        format!("{name} is not a standard npm shim, so it is not run. Set a path to the program itself in Settings > Terminal & Agents.")
    };
    let bytes = read_capped(shim, MAX_SHIM).map_err(|_| refuse())?;
    let body = std::str::from_utf8(&bytes).map_err(|_| refuse())?;
    let mut target: Option<(Vec<String>, Vec<String>)> = None;
    for line in body.lines() {
        let line = line.trim();
        let line = line.strip_prefix('@').unwrap_or(line);
        // ASCII lower-casing keeps byte offsets, so `rest` is cut from the original.
        let lower = line.to_ascii_lowercase();
        if SHIM_LINES.contains(&lower.as_str()) {
            continue;
        }
        let start = SHIM_RUN.iter().find(|s| lower.starts_with(*s)).ok_or_else(refuse)?;
        let run = run_line(&line[start.len()..]).ok_or_else(refuse)?;
        if target.as_ref().is_some_and(|t| *t != run) {
            return Err(refuse());
        }
        target = Some(run);
    }
    let (mut args, parts) = target.ok_or_else(refuse)?;
    let dir = shim.parent().ok_or_else(refuse)?;
    let script = parts.iter().fold(dir.to_path_buf(), |p, part| p.join(part));
    if !script.is_file() || matches!(extension(&script).as_str(), "exe" | "cmd" | "bat") {
        return Err(refuse());
    }
    let node = find_node(dir, path, windows)
        .ok_or_else(|| format!("{name} needs Node.js, and node was not found on PATH."))?;
    args.push(script.to_string_lossy().into_owned());
    Ok(Launch { program: node, args, found: shim.to_path_buf() })
}

/// Turn one file into a launch (without the agent's own arguments).
fn launch_file(file: &Path, path: &OsStr, windows: bool) -> Result<Launch, String> {
    if !windows {
        return Ok(Launch { program: file.to_path_buf(), args: Vec::new(), found: file.to_path_buf() });
    }
    match extension(file).as_str() {
        "exe" => Ok(Launch { program: file.to_path_buf(), args: Vec::new(), found: file.to_path_buf() }),
        "cmd" | "bat" => resolve_shim(file, path, windows),
        _ => Err("Pick a program (.exe) or an npm shim (.cmd).".into()),
    }
}

/// A path the user typed: absolute, an existing file, and something we can run.
pub fn validate_program(raw: &str, path: &OsStr, windows: bool) -> Result<PathBuf, String> {
    let raw = raw.trim();
    if raw.is_empty() || !plain_text(raw, 1024) {
        return Err("Not a usable path.".into());
    }
    let file = Path::new(raw);
    if !file.is_absolute() {
        return Err("Use a full path, starting from the drive or /.".into());
    }
    let meta = fs::metadata(file).map_err(|_| "No file at that path.".to_string())?;
    if !meta.is_file() {
        return Err("That path is a folder, not a program.".into());
    }
    if !windows && !executable(file) {
        return Err("That file is not executable.".into());
    }
    launch_file(file, path, windows)?;
    Ok(file.to_path_buf())
}

/// Program and argv for one agent: the saved path override when there is one
/// (never a silent fallback), else the command on PATH.
pub fn resolve(def: &AgentDef, override_path: &str, path: &OsStr, windows: bool) -> Result<Launch, Unresolved> {
    let fixed = if !override_path.is_empty() {
        Some(override_path)
    } else {
        Path::new(&def.command).is_absolute().then_some(def.command.as_str())
    };
    let mut launch = match fixed {
        Some(raw) => validate_program(raw, path, windows)
            .and_then(|file| launch_file(&file, path, windows))
            .map_err(Unresolved::Unusable)?,
        None => {
            let mut first_problem = None;
            let found = candidates(&def.command, path, windows).iter().find_map(|file| {
                launch_file(file, path, windows).map_err(|e| first_problem.get_or_insert(e).clone()).ok()
            });
            found.ok_or_else(|| first_problem.map_or(Unresolved::Missing, Unresolved::Unusable))?
        }
    };
    launch.args.extend(def.args.iter().cloned());
    Ok(launch)
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|_| "No settings folder.".to_string())
}

fn current_path() -> std::ffi::OsString {
    std::env::var_os("PATH").unwrap_or_default()
}

struct Registry {
    defs: Vec<AgentDef>,
    notes: Vec<NotePayload>,
    settings: Settings,
}

fn load(config: &Path) -> Registry {
    let (user, notes) = manifests_from_dir(&config.join(MANIFEST_DIR));
    let mut defs = builtins();
    defs.extend(user);
    Registry { defs, notes, settings: read_settings(config) }
}

fn override_for(app: &AppHandle, id: &str, settings: &Settings) -> String {
    if id == GROK {
        terminal::saved_cli_path(app)
    } else {
        settings.paths.get(id).cloned().unwrap_or_default()
    }
}

/// What `terminal_open` runs.
pub struct Prepared {
    pub name: String,
    pub launch: Launch,
    pub env: BTreeMap<String, String>,
    pub env_passthrough: Vec<String>,
}

fn prepare_from(config: &Path, id: &str, override_path: Option<&str>, path: &OsStr, windows: bool) -> Result<Prepared, String> {
    let registry = load(config);
    let def = registry.defs.iter().find(|d| d.id == id).ok_or_else(|| {
        "That agent is not set up any more. Check Settings > Terminal & Agents.".to_string()
    })?;
    if !approved(def, &registry.settings) {
        return Err(format!("{} is waiting for your approval in Settings > Terminal & Agents.", def.name));
    }
    let saved = registry.settings.paths.get(id).map_or("", String::as_str);
    let launch = resolve(def, override_path.unwrap_or(saved), path, windows).map_err(|e| match e {
        Unresolved::Missing => {
            let hint = if def.install.is_empty() { String::new() } else { format!(" Install: {}", def.install) };
            format!("{} is not installed ({} is not on PATH).{hint}", def.name, def.command)
        }
        Unresolved::Unusable(reason) => format!("{} cannot start. {reason}", def.name),
    })?;
    Ok(Prepared {
        name: def.name.clone(),
        launch,
        env: def.env.clone(),
        env_passthrough: def.env_passthrough.clone(),
    })
}

pub fn prepare(app: &AppHandle, id: &str) -> Result<Prepared, String> {
    let grok = (id == GROK).then(|| terminal::saved_cli_path(app));
    // F-029: the grok path setting never accepts a script shim, even if edited by hand.
    if grok.as_deref().is_some_and(|p| !p.is_empty() && terminal::validate_cli_path(p).is_err()) {
        return Err("The grok CLI path in Settings is not usable. Fix or clear it.".into());
    }
    prepare_from(&config_dir(app)?, id, grok.as_deref(), &current_path(), cfg!(windows))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    id: String,
    name: String,
    builtin: bool,
    command: String,
    args: Vec<String>,
    env: Vec<String>,
    env_passthrough: Vec<String>,
    found: bool,
    /// The file that would run.
    resolved: String,
    problem: String,
    enabled: bool,
    approved: bool,
    path: String,
    install: String,
    docs: String,
    sign_in: String,
    hash: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentsPayload {
    default: String,
    agents: Vec<AgentInfo>,
    notes: Vec<NotePayload>,
}

fn describe(def: &AgentDef, settings: &Settings, override_path: String, path: &OsStr, windows: bool) -> AgentInfo {
    let (found, resolved, problem) = match resolve(def, &override_path, path, windows) {
        Ok(launch) => (true, launch.found.to_string_lossy().into_owned(), String::new()),
        Err(Unresolved::Missing) => (false, String::new(), String::new()),
        Err(Unresolved::Unusable(reason)) => (false, String::new(), reason),
    };
    AgentInfo {
        id: def.id.clone(),
        name: def.name.clone(),
        builtin: def.builtin,
        command: def.command.clone(),
        args: def.args.clone(),
        env: def.env.iter().map(|(k, v)| format!("{k}={v}")).collect(),
        env_passthrough: def.env_passthrough.clone(),
        found,
        resolved,
        problem,
        enabled: enabled(def, settings),
        approved: approved(def, settings),
        path: override_path,
        install: def.install.clone(),
        docs: def.docs.clone(),
        sign_in: def.sign_in.clone(),
        hash: def.hash.clone(),
    }
}

fn payload(app: &AppHandle) -> Result<AgentsPayload, String> {
    let registry = load(&config_dir(app)?);
    let path = current_path();
    let agents = registry
        .defs
        .iter()
        .map(|def| {
            let saved = override_for(app, &def.id, &registry.settings);
            describe(def, &registry.settings, saved, &path, cfg!(windows))
        })
        .collect();
    Ok(AgentsPayload { default: effective_default(&registry.defs, &registry.settings), agents, notes: registry.notes })
}

/// Load, change the user's choices for a known agent, save, and report the result.
fn change(
    app: &AppHandle,
    id: &str,
    edit: impl FnOnce(&AgentDef, &mut Settings) -> Result<(), String>,
) -> Result<AgentsPayload, String> {
    let config = config_dir(app)?;
    let mut registry = load(&config);
    let def = registry.defs.iter().find(|d| d.id == id).ok_or_else(|| "No such agent.".to_string())?;
    edit(def, &mut registry.settings)?;
    write_settings(&config, &registry.settings)?;
    payload(app)
}

#[tauri::command]
pub fn agents_list(app: AppHandle) -> Result<AgentsPayload, String> {
    payload(&app)
}

#[tauri::command]
pub fn agents_set_default(app: AppHandle, id: String) -> Result<AgentsPayload, String> {
    change(&app, &id, |def, settings| {
        if !enabled(def, settings) {
            return Err("Turn the agent on first.".into());
        }
        settings.default = def.id.clone();
        Ok(())
    })
}

#[tauri::command]
pub fn agents_set_enabled(app: AppHandle, id: String, enabled: bool) -> Result<AgentsPayload, String> {
    change(&app, &id, |def, settings| {
        if enabled {
            settings.off.remove(&def.id);
        } else {
            settings.off.insert(def.id.clone());
        }
        Ok(())
    })
}

#[tauri::command]
pub fn agents_set_path(app: AppHandle, id: String, path: String) -> Result<AgentsPayload, String> {
    if id == GROK {
        terminal::terminal_cli_path_set(app.clone(), path)?;
        return payload(&app);
    }
    change(&app, &id, |def, settings| {
        if path.trim().is_empty() {
            settings.paths.remove(&def.id);
        } else {
            let file = validate_program(&path, &current_path(), cfg!(windows))?;
            settings.paths.insert(def.id.clone(), file.to_string_lossy().into_owned());
        }
        Ok(())
    })
}

/// `hash` is what the confirm dialog showed. A file edited since then is refused.
fn approve(def: &AgentDef, settings: &mut Settings, hash: &str) -> Result<(), String> {
    if def.builtin || def.hash != hash {
        return Err("The file changed. Check the command again.".into());
    }
    settings.approved.insert(def.id.clone(), def.hash.clone());
    settings.off.remove(&def.id);
    Ok(())
}

#[tauri::command]
pub fn agents_approve(app: AppHandle, id: String, hash: String) -> Result<AgentsPayload, String> {
    change(&app, &id, |def, settings| approve(def, settings, &hash))
}

#[tauri::command]
pub fn agents_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = config_dir(&app)?.join(MANIFEST_DIR);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy().to_string(), None::<&str>).map_err(|e| e.to_string())
}

/// Opens the agent's docs page. The UI names an agent, never a URL.
#[tauri::command]
pub fn agents_open_docs(app: AppHandle, id: String) -> Result<(), String> {
    let registry = load(&config_dir(&app)?);
    let docs = registry.defs.iter().find(|d| d.id == id).map(|d| d.docs.clone()).unwrap_or_default();
    if !docs.starts_with("https://") {
        return Err("No docs link.".into());
    }
    app.opener().open_url(docs, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "agents_tests.rs"]
mod tests;
