//! Spawn and supervise `grok agent --no-leader stdio`.
//!
//! Rust only moves newline-delimited bytes. ACP (session state, rendering,
//! permission answers) lives in the TypeScript UI. The child is always the
//! `grok` binary with a fixed argument list — never a shell, never a string
//! built from the prompt. `--no-leader` keeps this process off the shared
//! leader socket so it does not attach to another grok already running here.
//! Session resume is `session/load` against the CLI's own on-disk sessions.
//!
//! This module never reads or logs `auth.json` or any credential.

use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

/// Fixed argv. Do not append user input, a shell, or `--always-approve`.
pub const GROK_ARGS: &[&str] = &["agent", "--no-leader", "stdio"];

pub const STORE_NAME: &str = "terminal-sessions.json";
pub const MAX_STORE: usize = 8 * 1024 * 1024;
pub const MAX_LINE: usize = 1_048_576;
/// Agent stderr goes here, never to the UI. One older file is kept.
pub const LOG_NAME: &str = "terminal-debug.log";
pub const MAX_LOG: u64 = 1024 * 1024;
static LOG_LOCK: Mutex<()> = Mutex::new(());

static IDS: AtomicU64 = AtomicU64::new(1);

pub fn grok_file_name() -> &'static str {
    if cfg!(windows) {
        "grok.exe"
    } else {
        "grok"
    }
}

/// Resolve `grok` / `grok.exe` on `PATH`. Shell shims (`grok.cmd`, `grok.bat`)
/// are ignored so Windows never goes through `cmd.exe`.
pub fn find_grok_in_path(path: &OsStr) -> Result<PathBuf, String> {
    let name = grok_file_name();
    for dir in std::env::split_paths(path) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err("grok is not on PATH".into())
}

/// Optional user-chosen grok binary (F-029), kept in the app config dir.
pub const CLI_STORE: &str = "grok-cli.json";
const MAX_CLI_STORE: u64 = 4096;

/// A user-chosen CLI path: absolute, an existing file, and directly executable.
/// On Windows only `.exe` (never a `.cmd`/`.bat` shim, which would go through
/// `cmd.exe`). On Unix the file must carry an execute bit.
pub fn validate_cli_path(raw: &str) -> Result<PathBuf, String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 1024 || raw.chars().any(char::is_control) {
        return Err("Not a usable path.".into());
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err("Use a full path, starting from the drive or /.".into());
    }
    let meta = std::fs::metadata(path).map_err(|_| "No file at that path.".to_string())?;
    if !meta.is_file() {
        return Err("That path is a folder, not the grok program.".into());
    }
    #[cfg(windows)]
    {
        let ext = path.extension().and_then(OsStr::to_str).unwrap_or("").to_ascii_lowercase();
        if ext != "exe" {
            return Err("Pick grok.exe. Script shims (.cmd, .bat) are not run.".into());
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return Err("That file is not executable.".into());
        }
    }
    Ok(path.to_path_buf())
}

fn cli_store(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join(CLI_STORE))
}

/// The saved CLI path, or "" when none is set or the file is unreadable.
pub fn parse_cli_store(body: &str) -> String {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("path").and_then(|p| p.as_str()).map(str::to_string))
        .filter(|p| p.len() <= 1024)
        .unwrap_or_default()
}

fn saved_cli_path(app: &AppHandle) -> String {
    let Some(file) = cli_store(app) else { return String::new() };
    match std::fs::metadata(&file) {
        Ok(meta) if meta.len() <= MAX_CLI_STORE => {}
        _ => return String::new(),
    }
    std::fs::read_to_string(&file).map(|body| parse_cli_store(&body)).unwrap_or_default()
}

/// The saved path when one is set (and still valid), else PATH.
pub fn resolve_grok(app: &AppHandle) -> Result<PathBuf, String> {
    let saved = saved_cli_path(app);
    if saved.is_empty() {
        return find_grok();
    }
    validate_cli_path(&saved).map_err(|_| "grok CLI path in Settings is not usable".to_string())
}

pub fn find_grok() -> Result<PathBuf, String> {
    match std::env::var_os("PATH") {
        Some(path) => find_grok_in_path(&path),
        None => Err("grok is not on PATH".into()),
    }
}

pub fn validate_cwd(cwd: &str) -> Result<PathBuf, String> {
    if cwd.is_empty() || cwd.contains('\0') || cwd.contains('\n') || cwd.contains('\r') {
        return Err("working directory is not a folder".into());
    }
    let path = Path::new(cwd);
    if !path.is_absolute() {
        return Err("working directory must be absolute".into());
    }
    if !path.is_dir() {
        return Err("working directory is not a folder".into());
    }
    Ok(path.to_path_buf())
}

pub fn check_outbound_line(line: &str) -> Result<(), String> {
    if line.is_empty() {
        return Err("empty line".into());
    }
    if line.contains('\n') || line.contains('\r') {
        return Err("terminal write must be one JSON line".into());
    }
    if line.len() > MAX_LINE {
        return Err("terminal write is too large".into());
    }
    Ok(())
}

/// Drop stderr that could carry a credential. Those bytes are not logged.
pub fn redact_stderr(line: &str) -> String {
    let lower = line.to_ascii_lowercase();
    if lower.contains("auth.json")
        || lower.contains("access_token")
        || lower.contains("refresh_token")
        || lower.contains("api_key")
        || lower.contains("api-key")
        || lower.contains("apikey")
        || lower.contains("authorization:")
        || lower.contains("bearer ")
    {
        return "[redacted]".into();
    }
    const CAP: usize = 2_000;
    if line.len() > CAP {
        let mut end = CAP;
        while end > 0 && !line.is_char_boundary(end) {
            end -= 1;
        }
        return format!("{}…", &line[..end]);
    }
    line.to_string()
}

pub fn validate_store_json(body: &str) -> Result<(), String> {
    if body.len() > MAX_STORE {
        return Err("session store is too large".into());
    }
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|_| "session store must be JSON".to_string())?;
    if !value.is_object() {
        return Err("session store must be a JSON object".into());
    }
    Ok(())
}

/// Remove terminal color codes and other control characters from a log line.
fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.next_if_eq(&'[').is_some() {
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
        } else if c == '\t' || !c.is_control() {
            out.push(c);
        }
    }
    out
}

/// Append one scrubbed stderr line to the debug log, rotating at `max` bytes.
pub fn append_log(dir: &Path, session: &str, line: &str, max: u64) -> std::io::Result<()> {
    // Strip color codes first so they cannot split a word the redaction looks for.
    let text = redact_stderr(&plain(line));
    if text.is_empty() {
        return Ok(());
    }
    let _guard = LOG_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let path = dir.join(LOG_NAME);
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() >= max) {
        std::fs::rename(&path, dir.join(format!("{LOG_NAME}.1")))?;
    }
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
    writeln!(file, "{secs} {session} {text}")
}

/// The saved body, or an empty list. A file that cannot be understood is moved
/// aside, so the next save does not destroy it.
pub fn read_store(dir: &Path) -> Result<String, String> {
    const EMPTY: &str = r#"{"version":1,"sessions":[]}"#;
    let path = store_path(dir);
    match std::fs::read(&path) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(body) if validate_store_json(&body).is_ok() => Ok(body),
            _ => {
                std::fs::rename(&path, dir.join(format!("{STORE_NAME}.bad"))).map_err(|e| e.to_string())?;
                Ok(EMPTY.into())
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(EMPTY.into()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn store_path(data_dir: &Path) -> PathBuf {
    data_dir.join(STORE_NAME)
}

enum ReadLine {
    Line(Vec<u8>),
    Overflow,
    Eof,
}

fn read_line_capped(reader: &mut impl BufRead, cap: usize) -> std::io::Result<ReadLine> {
    let mut buf = Vec::new();
    let mut overflow = false;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if overflow {
                return Ok(ReadLine::Overflow);
            }
            if buf.is_empty() {
                return Ok(ReadLine::Eof);
            }
            return Ok(ReadLine::Line(buf));
        }
        if let Some(i) = available.iter().position(|b| *b == b'\n') {
            if overflow || buf.len().saturating_add(i) > cap {
                reader.consume(i + 1);
                return Ok(ReadLine::Overflow);
            }
            buf.extend_from_slice(&available[..i]);
            reader.consume(i + 1);
            return Ok(ReadLine::Line(buf));
        }
        if overflow || buf.len().saturating_add(available.len()) > cap {
            overflow = true;
            buf.clear();
            let n = available.len();
            reader.consume(n);
            continue;
        }
        buf.extend_from_slice(available);
        let n = available.len();
        reader.consume(n);
    }
}

fn line_to_string(bytes: Vec<u8>) -> String {
    let mut s = String::from_utf8_lossy(&bytes).into_owned();
    if s.ends_with('\r') {
        s.pop();
    }
    s
}

fn new_id() -> String {
    let t = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let n = IDS.fetch_add(1, Ordering::Relaxed);
    format!("t{t}-{n}")
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalEvent {
    id: String,
    kind: String,
    line: Option<String>,
    code: Option<i32>,
}

fn emit(app: &AppHandle, event: TerminalEvent) {
    let _ = app.emit("terminal-output", event);
}

struct Proc {
    pid: u32,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
}

#[derive(Default)]
pub struct Supervisor {
    procs: Mutex<HashMap<String, Proc>>,
}

impl Supervisor {
    fn insert(&self, id: String, proc: Proc) {
        self.procs.lock().unwrap_or_else(|p| p.into_inner()).insert(id, proc);
    }

    fn remove(&self, id: &str) -> Option<Proc> {
        self.procs.lock().unwrap_or_else(|p| p.into_inner()).remove(id)
    }

    fn kill_all(&self) {
        let procs: Vec<Proc> = self.procs.lock().unwrap_or_else(|p| p.into_inner()).drain().map(|(_, p)| p).collect();
        for proc in procs {
            drop_stdin(&proc);
            signal_tree(proc.pid);
        }
    }
}

fn drop_stdin(proc: &Proc) {
    let mut slot = proc.stdin.lock().unwrap_or_else(|p| p.into_inner());
    slot.take();
}

fn signal_tree(pid: u32) {
    if pid <= 1 {
        return;
    }
    #[cfg(unix)]
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW, so closing a session does not flash a console.
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x0800_0000)
            .status();
    }
}

pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<Supervisor>() {
        state.kill_all();
    }
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn home_dir() -> Result<String, String> {
    let raw = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "no home directory".to_string())?;
    let path = validate_cwd(&raw)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Whether the grok CLI is on PATH, so the Terminal can say so before the first Send.
#[tauri::command]
pub fn terminal_cli_found(app: AppHandle) -> bool {
    resolve_grok(&app).is_ok()
}

/// Settings > Terminal: the saved grok CLI path ("" = search PATH).
#[tauri::command]
pub fn terminal_cli_path_get(app: AppHandle) -> String {
    saved_cli_path(&app)
}

/// Save or clear the grok CLI path. Returns the stored value, or a short reason.
#[tauri::command]
pub fn terminal_cli_path_set(app: AppHandle, path: String) -> Result<String, String> {
    let trimmed = path.trim();
    let value = if trimmed.is_empty() {
        String::new()
    } else {
        validate_cli_path(trimmed)?.to_string_lossy().into_owned()
    };
    let file = cli_store(&app).ok_or_else(|| "No settings folder.".to_string())?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|_| "Could not save.".to_string())?;
    }
    let body = serde_json::json!({ "path": value }).to_string();
    std::fs::write(&file, body).map_err(|_| "Could not save.".to_string())?;
    Ok(value)
}

#[tauri::command]
pub fn terminal_default_cwd() -> Result<String, String> {
    home_dir()
}

#[tauri::command]
pub fn terminal_open(app: AppHandle, state: tauri::State<Supervisor>, cwd: String) -> Result<String, String> {
    let dir = validate_cwd(&cwd)?;
    let bin = resolve_grok(&app)?;
    let mut cmd = Command::new(&bin);
    cmd.args(GROK_ARGS);
    cmd.current_dir(&dir);
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    // A new process group so closing the session kills grok and anything it spawned.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW. The program is grok.exe, not a console shell.
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "grok is not on PATH".to_string()
        } else {
            format!("couldn't start grok ({e})")
        }
    })?;
    let pid = child.id();
    let stdin = child.stdin.take().ok_or_else(|| "grok stdin was not piped".to_string())?;
    let stdout = child.stdout.take().ok_or_else(|| "grok stdout was not piped".to_string())?;
    let stderr = child.stderr.take().ok_or_else(|| "grok stderr was not piped".to_string())?;

    let id = new_id();
    state.insert(
        id.clone(),
        Proc { pid, stdin: Arc::new(Mutex::new(Some(stdin))) },
    );

    let app_out = app.clone();
    let id_out = id.clone();
    thread::Builder::new()
        .name("grok-stdout".into())
        .spawn(move || read_stdout(app_out, id_out, stdout))
        .map_err(|e| e.to_string())?;

    let app_err = app.clone();
    let id_err = id.clone();
    thread::Builder::new()
        .name("grok-stderr".into())
        .spawn(move || read_stderr(app_err, id_err, stderr))
        .map_err(|e| e.to_string())?;

    // The wait thread owns the Child so the process is reaped. Kill goes to the process group.
    let app_wait = app.clone();
    let id_wait = id.clone();
    thread::Builder::new()
        .name("grok-wait".into())
        .spawn(move || wait_child(app_wait, id_wait, child))
        .map_err(|e| e.to_string())?;

    Ok(id)
}

fn read_stdout(app: AppHandle, id: String, stdout: impl Read) {
    let mut reader = BufReader::new(stdout);
    loop {
        match read_line_capped(&mut reader, MAX_LINE) {
            Ok(ReadLine::Line(bytes)) => {
                let line = line_to_string(bytes);
                if line.is_empty() {
                    continue;
                }
                emit(&app, TerminalEvent { id: id.clone(), kind: "stdout".into(), line: Some(line), code: None });
            }
            Ok(ReadLine::Overflow) => {
                emit(
                    &app,
                    TerminalEvent {
                        id: id.clone(),
                        kind: "error".into(),
                        line: Some("a CLI line was too large and was dropped".into()),
                        code: None,
                    },
                );
            }
            Ok(ReadLine::Eof) => break,
            Err(_) => break,
        }
    }
}

fn read_stderr(app: AppHandle, id: String, stderr: impl Read) {
    let dir = data_dir(&app).ok();
    let mut reader = BufReader::new(stderr);
    loop {
        let line = match read_line_capped(&mut reader, MAX_LINE) {
            Ok(ReadLine::Line(bytes)) => line_to_string(bytes),
            Ok(ReadLine::Overflow) => "[a line was too large and was dropped]".to_string(),
            Ok(ReadLine::Eof) => break,
            Err(_) => break,
        };
        // Keep draining the pipe even when the log cannot be written.
        if let Some(dir) = &dir {
            let _ = append_log(dir, &id, &line, MAX_LOG);
        }
    }
}

fn wait_child(app: AppHandle, id: String, mut child: Child) {
    let code = child.wait().ok().and_then(|s| s.code());
    if let Some(state) = app.try_state::<Supervisor>() {
        if let Some(proc) = state.remove(&id) {
            drop_stdin(&proc);
        }
    }
    emit(&app, TerminalEvent { id, kind: "exit".into(), line: None, code });
}

#[tauri::command]
pub fn terminal_write(state: tauri::State<Supervisor>, id: String, line: String) -> Result<(), String> {
    check_outbound_line(&line)?;
    // Copy the stdin handle out of the map before writing so a full pipe cannot
    // hold the process map (and block terminal_close) while grok catches up.
    let stdin = {
        let procs = state.procs.lock().unwrap_or_else(|p| p.into_inner());
        let proc = procs.get(&id).ok_or_else(|| "session ended".to_string())?;
        Arc::clone(&proc.stdin)
    };
    let mut slot = stdin.lock().unwrap_or_else(|p| p.into_inner());
    let pipe = slot.as_mut().ok_or_else(|| "session ended".to_string())?;
    pipe.write_all(line.as_bytes()).map_err(|_| "session ended".to_string())?;
    pipe.write_all(b"\n").map_err(|_| "session ended".to_string())?;
    pipe.flush().map_err(|_| "session ended".to_string())?;
    Ok(())
}

#[tauri::command]
pub fn terminal_close(state: tauri::State<Supervisor>, id: String) -> Result<(), String> {
    if let Some(proc) = state.remove(&id) {
        drop_stdin(&proc);
        signal_tree(proc.pid);
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_store_load(app: AppHandle) -> Result<String, String> {
    read_store(&data_dir(&app)?)
}

#[tauri::command]
pub fn terminal_store_save(app: AppHandle, body: String) -> Result<(), String> {
    validate_store_json(&body)?;
    let dir = data_dir(&app)?;
    let path = store_path(&dir);
    let tmp = dir.join(format!(".{STORE_NAME}.tmp"));
    std::fs::write(&tmp, body.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn argv_is_fixed_and_does_not_auto_approve() {
        assert_eq!(GROK_ARGS, ["agent", "--no-leader", "stdio"]);
        let joined = GROK_ARGS.join(" ");
        assert!(!joined.contains("always-approve"));
        assert!(!joined.contains("yolo"));
        assert!(!joined.contains("sh"));
        assert!(!joined.contains("cmd"));
    }

    #[test]
    fn find_grok_skips_shell_shims() {
        let dir = std::env::temp_dir().join(format!("gd-f002-path-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("grok.cmd"), b"@echo off\r\n").unwrap();
        std::fs::write(dir.join("grok.bat"), b"@echo off\r\n").unwrap();
        let real = dir.join(grok_file_name());
        std::fs::write(&real, b"#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&real).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&real, perms).unwrap();
        }
        let found = find_grok_in_path(dir.as_os_str()).unwrap();
        assert_eq!(found, real);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cli_path_must_be_an_absolute_executable_file() {
        let dir = std::env::temp_dir().join(format!("gd-f029-cli-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(validate_cli_path("").is_err());
        assert!(validate_cli_path("grok").is_err());
        assert!(validate_cli_path("/bin/gr\nok").is_err());
        assert!(validate_cli_path(&format!("{}\n", dir.display())).is_err());
        assert!(validate_cli_path(&dir.to_string_lossy()).is_err());
        assert!(validate_cli_path(&dir.join("missing").to_string_lossy()).is_err());
        let shim = dir.join("grok.cmd");
        std::fs::write(&shim, b"@echo off\r\n").unwrap();
        #[cfg(windows)]
        assert!(validate_cli_path(&shim.to_string_lossy()).is_err());
        let real = dir.join(grok_file_name());
        std::fs::write(&real, b"#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert!(validate_cli_path(&real.to_string_lossy()).is_err(), "no exec bit");
            let mut perms = std::fs::metadata(&real).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&real, perms).unwrap();
        }
        assert_eq!(validate_cli_path(&format!("  {}  ", real.display())).unwrap(), real);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cli_store_parses_only_a_path_string() {
        assert_eq!(parse_cli_store(r#"{"path":"/opt/grok"}"#), "/opt/grok");
        assert_eq!(parse_cli_store(r#"{"path":7}"#), "");
        assert_eq!(parse_cli_store("not json"), "");
        assert_eq!(parse_cli_store(&format!(r#"{{"path":"{}"}}"#, "a".repeat(2000))), "");
    }

    #[test]
    fn missing_grok_is_a_plain_error() {
        let dir = std::env::temp_dir().join(format!("gd-f002-empty-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let err = find_grok_in_path(dir.as_os_str()).unwrap_err();
        assert_eq!(err, "grok is not on PATH");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cwd_must_be_an_absolute_directory() {
        let dir = std::env::temp_dir().join(format!("gd-f002-cwd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert!(validate_cwd(&dir.to_string_lossy()).is_ok());
        assert!(validate_cwd("relative").is_err());
        assert!(validate_cwd("has\nnewline").is_err());
        let file = dir.join("file");
        std::fs::write(&file, b"x").unwrap();
        assert!(validate_cwd(&file.to_string_lossy()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn outbound_line_is_a_single_json_line() {
        assert!(check_outbound_line(r#"{"jsonrpc":"2.0","method":"ping"}"#).is_ok());
        assert!(check_outbound_line("").is_err());
        assert!(check_outbound_line("{\"a\":1}\n{\"b\":2}").is_err());
        assert!(check_outbound_line("{\"a\":1}\r").is_err());
    }

    #[test]
    fn stderr_redacts_credentials_and_keeps_ordinary_text() {
        assert_eq!(redact_stderr("open /home/x/.grok/auth.json"), "[redacted]");
        assert_eq!(redact_stderr("Authorization: Bearer abc"), "[redacted]");
        assert_eq!(redact_stderr("model grok-4.7"), "model grok-4.7");
    }

    #[test]
    fn store_json_must_be_a_bounded_object() {
        assert!(validate_store_json(r#"{"version":1,"sessions":[]}"#).is_ok());
        assert!(validate_store_json("[]").is_err());
        assert!(validate_store_json("not json").is_err());
        let huge = format!("{{\"a\":\"{}\"}}", "x".repeat(MAX_STORE));
        assert!(validate_store_json(&huge).is_err());
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gd-f036-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn stderr_goes_to_a_scrubbed_rotating_log() {
        let dir = scratch("log");
        append_log(&dir, "t1", "\u{1b}[31mERROR\u{1b}[0m Skipping MCP tool", MAX_LOG).unwrap();
        append_log(&dir, "t1", "x-api-key: abc123", MAX_LOG).unwrap();
        append_log(&dir, "t1", "access_\u{1b}[0mtoken=abc123", MAX_LOG).unwrap();
        let log = std::fs::read_to_string(dir.join(LOG_NAME)).unwrap();
        assert!(log.contains("t1 ERROR Skipping MCP tool"));
        assert!(!log.contains("abc123"));
        assert!(!log.contains('\u{1b}'));
        append_log(&dir, "t2", "after rotation", 10).unwrap();
        let rotated = std::fs::read_to_string(dir.join(format!("{LOG_NAME}.1"))).unwrap();
        assert!(rotated.contains("Skipping"));
        assert!(!std::fs::read_to_string(dir.join(LOG_NAME)).unwrap().contains("Skipping"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn store_round_trips_and_a_bad_file_is_kept_aside() {
        let dir = scratch("store");
        assert_eq!(read_store(&dir).unwrap(), r#"{"version":1,"sessions":[]}"#);
        let body = r#"{"version":1,"activeId":"a","sessions":[{"id":"a"}]}"#;
        std::fs::write(store_path(&dir), body).unwrap();
        assert_eq!(read_store(&dir).unwrap(), body);
        std::fs::write(store_path(&dir), "{half a fi").unwrap();
        assert_eq!(read_store(&dir).unwrap(), r#"{"version":1,"sessions":[]}"#);
        let kept = std::fs::read_to_string(dir.join(format!("{STORE_NAME}.bad"))).unwrap();
        assert_eq!(kept, "{half a fi");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn store_path_is_the_fixed_file() {
        let path = store_path(Path::new("/tmp/grok-desktop-data"));
        assert!(path.ends_with(STORE_NAME));
        assert!(!path.to_string_lossy().contains("auth.json"));
    }

    #[test]
    fn capped_reader_splits_lines_and_drops_overflow() {
        let mut cur = Cursor::new(&b"one\r\ntwo\n"[..]);
        match read_line_capped(&mut cur, 100).unwrap() {
            ReadLine::Line(b) => assert_eq!(line_to_string(b), "one"),
            _ => panic!("expected line"),
        }
        match read_line_capped(&mut cur, 100).unwrap() {
            ReadLine::Line(b) => assert_eq!(line_to_string(b), "two"),
            _ => panic!("expected line"),
        }
        assert!(matches!(read_line_capped(&mut cur, 100).unwrap(), ReadLine::Eof));

        let mut big = Cursor::new(&b"abcdefghij\n"[..]);
        assert!(matches!(read_line_capped(&mut big, 4).unwrap(), ReadLine::Overflow));
    }
}
