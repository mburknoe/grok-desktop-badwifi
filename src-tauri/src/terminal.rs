//! Spawn and supervise an ACP agent on stdio (grok, Claude Code, and the rest
//! of the registry in `agents.rs`).
//!
//! This module only moves newline-delimited bytes. ACP is spoken by the session
//! hub (`hub/`), and rendering stays in the TypeScript UI. The child is a resolved
//! program with a fixed argument list — never a shell, never a string built from
//! the prompt. Grok keeps `--no-leader` so it does not attach to another grok
//! already running here. Session resume is `session/load` against the agent's
//! own sessions.
//!
//! This module never reads or logs `auth.json` or any credential.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

use crate::agents;

pub const STORE_NAME: &str = "terminal-sessions.json";
pub const MAX_STORE: usize = 8 * 1024 * 1024;
pub const MAX_LINE: usize = 1_048_576;
/// Agent stderr goes here, never to the UI. One older file is kept.
pub const LOG_NAME: &str = "terminal-debug.log";
pub const MAX_LOG: u64 = 1024 * 1024;
static LOG_LOCK: Mutex<()> = Mutex::new(());

static IDS: AtomicU64 = AtomicU64::new(1);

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
        let ext = path.extension().and_then(std::ffi::OsStr::to_str).unwrap_or("").to_ascii_lowercase();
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

pub(crate) fn saved_cli_path(app: &AppHandle) -> String {
    let Some(file) = cli_store(app) else { return String::new() };
    match std::fs::metadata(&file) {
        Ok(meta) if meta.len() <= MAX_CLI_STORE => {}
        _ => return String::new(),
    }
    std::fs::read_to_string(&file).map(|body| parse_cli_store(&body)).unwrap_or_default()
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

/// What a running agent does.
pub enum ProcEvent {
    /// One line of its stdout.
    Line(String),
    /// The app's own notice about it.
    Notice(String),
    Exit(Option<i32>),
}

pub type ProcSink = Arc<dyn Fn(ProcEvent) + Send + Sync>;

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

    /// Start an agent. `logs` is where its stderr goes, scrubbed.
    pub fn open(
        self: &Arc<Self>,
        prepared: &agents::Prepared,
        dir: &Path,
        logs: Option<PathBuf>,
        sink: ProcSink,
    ) -> Result<String, String> {
        let name = &prepared.name;
        let mut child = spawn(command_for(prepared, dir)).map_err(|e| format!("Couldn't start {name} ({e})."))?;
        let pid = child.id();
        let stdin = child.stdin.take().ok_or_else(|| "stdin was not piped".to_string())?;
        let stdout = child.stdout.take().ok_or_else(|| "stdout was not piped".to_string())?;
        let stderr = child.stderr.take().ok_or_else(|| "stderr was not piped".to_string())?;

        let id = new_id();
        self.insert(id.clone(), Proc { pid, stdin: Arc::new(Mutex::new(Some(stdin))) });

        let sink_out = sink.clone();
        thread::Builder::new()
            .name("agent-stdout".into())
            .spawn(move || read_stdout(sink_out, stdout))
            .map_err(|e| e.to_string())?;

        let secrets = secret_values(&prepared.env_passthrough);
        let id_err = id.clone();
        thread::Builder::new()
            .name("agent-stderr".into())
            .spawn(move || read_stderr(logs, id_err, stderr, secrets))
            .map_err(|e| e.to_string())?;

        // The wait thread owns the Child so the process is reaped. Kill goes to the process group.
        let supervisor = self.clone();
        let id_wait = id.clone();
        thread::Builder::new()
            .name("agent-wait".into())
            .spawn(move || wait_child(supervisor, id_wait, child, sink))
            .map_err(|e| e.to_string())?;

        Ok(id)
    }

    pub fn write(&self, id: &str, line: &str) -> Result<(), String> {
        check_outbound_line(line)?;
        // Copy the stdin handle out of the map before writing so a full pipe cannot
        // hold the process map (and block close) while the agent catches up.
        let stdin = {
            let procs = self.procs.lock().unwrap_or_else(|p| p.into_inner());
            let proc = procs.get(id).ok_or_else(|| "session ended".to_string())?;
            Arc::clone(&proc.stdin)
        };
        let mut slot = stdin.lock().unwrap_or_else(|p| p.into_inner());
        let pipe = slot.as_mut().ok_or_else(|| "session ended".to_string())?;
        pipe.write_all(line.as_bytes()).map_err(|_| "session ended".to_string())?;
        pipe.write_all(b"\n").map_err(|_| "session ended".to_string())?;
        pipe.flush().map_err(|_| "session ended".to_string())?;
        Ok(())
    }

    /// Stop the agent and anything it started.
    pub fn close(&self, id: &str) {
        if let Some(proc) = self.remove(id) {
            drop_stdin(&proc);
            signal_tree(proc.pid);
        }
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
    if let Some(state) = app.try_state::<Arc<Supervisor>>() {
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

/// Whether the grok CLI can be started, for the Settings hint.
#[tauri::command]
pub fn terminal_cli_found(app: AppHandle) -> bool {
    agents::prepare(&app, agents::GROK).is_ok()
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

/// Variables the AppImage runtime sets (or extends) to point into its mount.
#[cfg(target_os = "linux")]
const APPIMAGE_VARS: &[&str] = &[
    "LD_LIBRARY_PATH",
    "PATH",
    "PYTHONHOME",
    "PYTHONPATH",
    "PERLLIB",
    "XDG_DATA_DIRS",
    "GI_TYPELIB_PATH",
    "GIO_MODULE_DIR",
    "GTK_PATH",
    "GTK_DATA_PREFIX",
    "GTK_EXE_PREFIX",
    "GTK_IM_MODULE_FILE",
    "GSETTINGS_SCHEMA_DIR",
    "GDK_PIXBUF_MODULE_FILE",
    "QT_PLUGIN_PATH",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
];

/// Outside an AppImage this does nothing. Inside one, each variable loses the
/// entries that point into the AppImage mount; a variable left empty is removed
/// so the child sees the system default. A value the agent's manifest sets
/// itself is kept as it is.
#[cfg(target_os = "linux")]
fn drop_appimage_env(cmd: &mut Command, manifest_env: &std::collections::BTreeMap<String, String>) {
    let (Some(appdir), Some(_)) = (std::env::var_os("APPDIR"), std::env::var_os("APPIMAGE")) else {
        return;
    };
    let appdir = PathBuf::from(appdir);
    if appdir.as_os_str().is_empty() {
        return;
    }
    for name in APPIMAGE_VARS {
        if manifest_env.contains_key(*name) {
            continue;
        }
        let Some(value) = std::env::var_os(name) else { continue };
        match without_appdir(&value, &appdir) {
            Some(kept) => {
                cmd.env(name, kept);
            }
            None => {
                cmd.env_remove(name);
            }
        }
    }
}

#[cfg(not(target_os = "linux"))]
fn drop_appimage_env(_cmd: &mut Command, _manifest_env: &std::collections::BTreeMap<String, String>) {}

/// The value without entries inside `appdir`, or `None` if nothing is left.
#[cfg(target_os = "linux")]
fn without_appdir(value: &std::ffi::OsStr, appdir: &Path) -> Option<std::ffi::OsString> {
    let kept: Vec<PathBuf> = std::env::split_paths(value)
        .filter(|entry| !entry.as_os_str().is_empty() && !entry.starts_with(appdir))
        .collect();
    if kept.is_empty() {
        None
    } else {
        std::env::join_paths(kept).ok()
    }
}

/// The one way an agent is started: fixed argv, piped stdio, own process group,
/// no console window.
pub(crate) fn command_for(prepared: &agents::Prepared, dir: &Path) -> Command {
    let mut cmd = Command::new(&prepared.launch.program);
    cmd.args(&prepared.launch.args);
    // A manifest's literal values. Names in `envPassthrough` are inherited from
    // the app's environment, as grok's variables always were.
    cmd.envs(&prepared.env);
    // The AppImage runtime points library and tool lookups at its own mount.
    // Agents (and anything they start, such as Node.js adapters) must use the
    // system's libraries, not the bundled ones.
    drop_appimage_env(&mut cmd, &prepared.env);
    cmd.current_dir(dir);
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    // A new process group so closing the session kills the agent and anything it spawned.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
        // If the app dies without cleaning up (crash, SIGKILL), the kernel kills the agent.
        // The signal follows the thread that spawned it, so `spawn` runs on one long-lived thread.
        // SAFETY: prctl, getppid and _exit are async-signal-safe and touch no memory of ours.
        unsafe {
            cmd.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL as libc::c_ulong, 0, 0, 0);
                // The app may have died between fork and prctl.
                if libc::getppid() == 1 {
                    libc::_exit(1);
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW. The program is an .exe or node, never a console shell.
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// Start an agent so it cannot outlive the app. Linux: from a long-lived thread,
/// because the parent-death signal is tied to the thread that forked. Windows:
/// the child joins a job object that kills its members when the app's handle closes.
pub(crate) fn spawn(cmd: Command) -> std::io::Result<Child> {
    #[cfg(unix)]
    {
        use std::sync::mpsc::{channel, Sender};
        use std::sync::OnceLock;
        type Job = (Command, Sender<std::io::Result<Child>>);
        static SPAWNER: OnceLock<Mutex<Sender<Job>>> = OnceLock::new();
        let sender = SPAWNER.get_or_init(|| {
            let (send, receive) = channel::<Job>();
            thread::Builder::new()
                .name("agent-spawn".into())
                .spawn(move || {
                    for (mut cmd, reply) in receive {
                        let _ = reply.send(cmd.spawn());
                    }
                })
                .expect("agent spawner thread");
            Mutex::new(send)
        });
        let (reply, answer) = channel();
        sender
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .send((cmd, reply))
            .map_err(|_| std::io::Error::other("spawner stopped"))?;
        answer.recv().map_err(|_| std::io::Error::other("spawner stopped"))?
    }
    #[cfg(windows)]
    {
        let mut cmd = cmd;
        let child = cmd.spawn()?;
        job::add(&child);
        Ok(child)
    }
}

#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use std::sync::OnceLock;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    struct Job(HANDLE);
    // The handle is only passed to Win32 calls, which are thread-safe.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    /// One job for every agent. It is never closed by us: the OS closes it when
    /// the app exits or dies, and that kills whatever is still in it.
    fn handle() -> Option<HANDLE> {
        static JOB: OnceLock<Option<Job>> = OnceLock::new();
        JOB.get_or_init(|| unsafe {
            let job = CreateJobObjectW(None, windows::core::PCWSTR::null()).ok()?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .ok()?;
            Some(Job(job))
        })
        .as_ref()
        .map(|job| job.0)
    }

    /// Best effort: an agent that cannot join still runs, and `taskkill` still stops it.
    pub fn add(child: &Child) {
        if let Some(job) = handle() {
            let process = HANDLE(child.as_raw_handle());
            let _ = unsafe { AssignProcessToJobObject(job, process) };
        }
    }
}

/// Values of the manifest's `envPassthrough` variables, so they never reach the log.
pub(crate) fn secret_values(names: &[String]) -> Vec<String> {
    names.iter().filter_map(|name| std::env::var(name).ok()).filter(|value| value.len() >= 6).collect()
}

fn hide_values(line: String, secrets: &[String]) -> String {
    if secrets.iter().any(|secret| line.contains(secret.as_str())) {
        "[redacted]".into()
    } else {
        line
    }
}

fn read_stdout(sink: ProcSink, stdout: impl Read) {
    let mut reader = BufReader::new(stdout);
    loop {
        match read_line_capped(&mut reader, MAX_LINE) {
            Ok(ReadLine::Line(bytes)) => {
                let line = line_to_string(bytes);
                if line.is_empty() {
                    continue;
                }
                sink(ProcEvent::Line(line));
            }
            Ok(ReadLine::Overflow) => sink(ProcEvent::Notice("a CLI line was too large and was dropped".into())),
            Ok(ReadLine::Eof) => break,
            Err(_) => break,
        }
    }
}

fn read_stderr(dir: Option<PathBuf>, id: String, stderr: impl Read, secrets: Vec<String>) {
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
            let _ = append_log(dir, &id, &hide_values(plain(&line), &secrets), MAX_LOG);
        }
    }
}

fn wait_child(supervisor: Arc<Supervisor>, id: String, mut child: Child, sink: ProcSink) {
    let code = child.wait().ok().and_then(|s| s.code());
    if let Some(proc) = supervisor.remove(&id) {
        drop_stdin(&proc);
    }
    sink(ProcEvent::Exit(code));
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
        let real = dir.join(if cfg!(windows) { "grok.exe" } else { "grok" });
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
    fn passthrough_values_are_never_logged() {
        let secrets = vec!["zz-secret-value".to_string()];
        assert_eq!(hide_values("using zz-secret-value now".into(), &secrets), "[redacted]");
        assert_eq!(hide_values("ready".into(), &secrets), "ready");
        std::env::set_var("GD_F040_SHORT", "1");
        assert!(secret_values(&["GD_F040_SHORT".to_string(), "GD_F040_UNSET".to_string()]).is_empty());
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

    /// Child mode of `an_agent_does_not_outlive_a_killed_app`: start a long sleep as an
    /// agent, print its pid, and wait to be killed. Does nothing unless asked to.
    #[cfg(unix)]
    #[test]
    fn orphan_check_parent() {
        let Ok(out) = std::env::var("GD_ORPHAN_CHECK_OUT") else { return };
        let prepared = agents::Prepared {
            name: "stub".into(),
            launch: agents::Launch { program: "sleep".into(), args: vec!["300".into()], found: "sleep".into() },
            env: Default::default(),
            env_passthrough: Vec::new(),
        };
        let child = spawn(command_for(&prepared, &std::env::temp_dir())).unwrap();
        std::fs::write(out, child.id().to_string()).unwrap();
        thread::sleep(std::time::Duration::from_secs(60));
    }

    /// `kill -9` of the app leaves no agent behind (F-048).
    #[cfg(target_os = "linux")]
    #[test]
    fn an_agent_does_not_outlive_a_killed_app() {
        let out = std::env::temp_dir().join(format!("gd-orphan-{}", new_id()));
        let mut parent = Command::new(std::env::current_exe().unwrap())
            .args(["terminal::tests::orphan_check_parent", "--exact", "--nocapture", "--test-threads=1"])
            .env("GD_ORPHAN_CHECK_OUT", &out)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut pid = None;
        for _ in 0..100 {
            if let Some(n) = std::fs::read_to_string(&out).ok().and_then(|t| t.trim().parse::<i32>().ok()) {
                pid = Some(n);
                break;
            }
            thread::sleep(std::time::Duration::from_millis(50));
        }
        let pid = pid.expect("agent started");
        assert!(std::path::Path::new(&format!("/proc/{pid}")).exists());
        parent.kill().unwrap();
        let _ = parent.wait();
        let started = std::time::Instant::now();
        // A zombie reparented to init still has /proc, so look at the state.
        let gone = |pid: i32| match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
            Ok(stat) => stat.rsplit(')').next().is_some_and(|rest| rest.trim_start().starts_with('Z')),
            Err(_) => true,
        };
        while !gone(pid) && started.elapsed() < std::time::Duration::from_secs(2) {
            thread::sleep(std::time::Duration::from_millis(20));
        }
        let ended = gone(pid);
        unsafe { libc::kill(-pid, libc::SIGKILL) };
        let _ = std::fs::remove_file(&out);
        assert!(ended, "agent {pid} still running 2 s after its app was killed");
    }
}

#[cfg(all(test, target_os = "linux"))]
mod appimage_env_tests {
    use super::without_appdir;
    use std::ffi::{OsStr, OsString};
    use std::path::Path;

    #[test]
    fn drops_only_entries_inside_the_appimage_mount() {
        let appdir = Path::new("/tmp/.mount_grok-abc");
        let value = OsString::from("/tmp/.mount_grok-abc/usr/lib/:/tmp/.mount_grok-abc//usr/lib:/home/me/lib:/usr/lib");
        assert_eq!(without_appdir(&value, appdir), Some(OsString::from("/home/me/lib:/usr/lib")));
    }

    #[test]
    fn removes_a_variable_made_only_of_mount_entries() {
        let appdir = Path::new("/tmp/.mount_grok-abc");
        assert_eq!(without_appdir(OsStr::new("/tmp/.mount_grok-abc/usr/:/tmp/.mount_grok-abc/usr/lib/:"), appdir), None);
    }

    #[test]
    fn keeps_sibling_folders_with_the_same_prefix() {
        let appdir = Path::new("/tmp/.mount_grok-abc");
        let value = OsString::from("/tmp/.mount_grok-abcdef/lib:/opt/lib");
        assert_eq!(without_appdir(&value, appdir), Some(value.clone()));
    }
}
