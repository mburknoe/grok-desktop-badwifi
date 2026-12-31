//! F-082 Global Agent Usage: plan limits from the `ai-usagebar` CLI.
//!
//! The CLI owns the provider logins. This module never reads a provider
//! credential file and never logs the CLI's output or errors. It runs
//! `ai-usagebar usage --json` off the UI thread, one run at a time, caps and
//! validates what comes back, and hands the UI a small, clean report. It can
//! also download the official release into the app's data dir (no sudo, no
//! package manager).

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const BIN_NAME: &str = "ai-usagebar";
const RELEASE_PREFIX: &str = "https://github.com/akitaonrails/ai-usagebar/releases/latest/download/";
const RELEASES_URL: &str = "https://github.com/akitaonrails/ai-usagebar/releases";
const MAX_STDOUT: usize = 256 * 1024;
const MAX_VERSION: usize = 64;
const MAX_ENTRIES: usize = 32;
const MAX_METRICS: usize = 16;
const MAX_TEXT: usize = 80;
const MAX_RESET: usize = 40;
const RUN_TIMEOUT: Duration = Duration::from_secs(20);
const TTL: Duration = Duration::from_secs(5 * 60);
/// A missing or failed result is retried sooner, so a fresh install shows up.
const MISS_TTL: Duration = Duration::from_secs(30);
/// Even a forced refresh reuses a run this fresh.
const FORCE_COOLDOWN: Duration = Duration::from_secs(10);
const MAX_DOWNLOAD: u64 = 64 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Metric {
    pub label: String,
    pub percent: Option<f64>,
    /// Balance-only providers report a value such as "$12.40" instead of a percent.
    pub value: Option<String>,
    pub severity: Option<String>,
    pub reset_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Entry {
    pub id: String,
    pub display_name: String,
    pub plan: Option<String>,
    /// "ready" or "error".
    pub status: String,
    pub stale: bool,
    /// A fixed short word-for-word status, never the CLI's own text.
    pub error: Option<String>,
    pub metrics: Vec<Metric>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct AgentUsageReport {
    /// "ready" | "missing" | "error" | "unsupported"
    pub state: String,
    pub version: Option<String>,
    pub fetched_at_ms: u64,
    pub entries: Vec<Entry>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct InstallResult {
    pub ok: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum ParseFail {
    TooBig,
    Unsupported,
    Bad,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn clean(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(MAX_TEXT).collect()
}

fn clean_opt(value: Option<&Value>) -> Option<String> {
    let text = clean(value?.as_str()?);
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn clean_reset(value: Option<&Value>) -> Option<String> {
    let text = value?.as_str()?;
    if text.len() > MAX_RESET || !text.is_ascii() {
        return None;
    }
    let b = text.as_bytes();
    let digits = |range: std::ops::Range<usize>| b.get(range).is_some_and(|s| s.iter().all(u8::is_ascii_digit));
    let ok = digits(0..4)
        && b.get(4) == Some(&b'-')
        && digits(5..7)
        && b.get(7) == Some(&b'-')
        && digits(8..10)
        && matches!(b.get(10), Some(b'T') | Some(b't') | Some(b' '))
        && digits(11..13)
        && b.get(13) == Some(&b':')
        && digits(14..16)
        && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | ':' | '.' | '+' | ' '));
    if ok {
        Some(text.to_string())
    } else {
        None
    }
}

/// Replace the CLI's error text with a fixed short status, so a local file
/// path or a raw message never reaches the UI. The UI hides "Not configured",
/// so it means only "never set up": no key, or no login file at all.
pub fn short_status(raw: &str) -> &'static str {
    let lower = raw.to_lowercase();
    let has = |hints: &[&str]| hints.iter().any(|hint| lower.contains(hint));
    // A server, network or format failure is a real error whatever its body says.
    if lower.starts_with("http ") {
        return if has(&["http 401", "http 403"]) { "Sign-in needed" } else { "Unavailable" };
    }
    if lower.starts_with("network ") || lower.starts_with("schema ") {
        return "Unavailable";
    }
    if has(&["no api key", "not configured", "no such file", "file not found", "(os error 2)", "(os error 3)"]) {
        "Not configured"
    } else if has(&["credential", "token", "login", "log in", "sign in", "signed in", "authentication", "api key", "api_key", "apikey"]) {
        "Sign-in needed"
    } else {
        "Unavailable"
    }
}

fn parse_metric(value: &Value) -> Option<Metric> {
    let label = clean(value.get("label")?.as_str()?);
    if label.is_empty() {
        return None;
    }
    let percent = value.get("percent").and_then(Value::as_f64).filter(|p| p.is_finite()).map(|p| p.clamp(0.0, 100.0));
    let shown = match value.get("value") {
        Some(Value::String(text)) => Some(clean(text)).filter(|t| !t.is_empty()),
        Some(Value::Number(n)) => Some(clean(&n.to_string())),
        _ => None,
    };
    let severity = clean_opt(value.get("severity")).filter(|s| matches!(s.as_str(), "low" | "mid" | "high" | "critical"));
    Some(Metric { label, percent, value: shown, severity, reset_at: clean_reset(value.get("reset_at")) })
}

fn parse_entry(value: &Value) -> Option<Entry> {
    let id = clean(value.get("id")?.as_str()?);
    if id.is_empty() {
        return None;
    }
    let display_name = clean_opt(value.get("display_name")).unwrap_or_else(|| id.clone());
    let ready = value.get("status").and_then(Value::as_str) == Some("ready");
    let error = if ready {
        None
    } else {
        Some(short_status(value.get("error").and_then(Value::as_str).unwrap_or("")).to_string())
    };
    let metrics = if ready {
        value
            .get("metrics")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(parse_metric).take(MAX_METRICS).collect())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    Some(Entry {
        id,
        display_name,
        plan: clean_opt(value.get("plan")),
        status: if ready { "ready" } else { "error" }.to_string(),
        stale: value.get("stale").and_then(Value::as_bool).unwrap_or(false),
        error,
        metrics,
    })
}

/// Validate the CLI's stdout. Unknown fields are ignored.
pub fn parse_report(bytes: &[u8]) -> Result<Vec<Entry>, ParseFail> {
    if bytes.len() > MAX_STDOUT {
        return Err(ParseFail::TooBig);
    }
    let root: Value = serde_json::from_slice(bytes).map_err(|_| ParseFail::Bad)?;
    if root.get("schema_version").and_then(Value::as_u64) != Some(1) {
        return Err(ParseFail::Unsupported);
    }
    let list = root.get("entries").and_then(Value::as_array).ok_or(ParseFail::Bad)?;
    Ok(list.iter().filter_map(parse_entry).take(MAX_ENTRIES).collect())
}

fn report(state: &str, version: Option<String>, entries: Vec<Entry>, error: Option<&str>) -> AgentUsageReport {
    AgentUsageReport { state: state.into(), version, fetched_at_ms: now_ms(), entries, error: error.map(String::from) }
}

fn exe_name() -> &'static str {
    if cfg!(windows) {
        "ai-usagebar.exe"
    } else {
        BIN_NAME
    }
}

fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: console programs would otherwise flash a window.
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

fn bin_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join("bin"))
}

/// Our own copy first, then PATH, then Scoop's shim on Windows.
pub fn resolve_binary(own_dir: Option<&Path>, path_var: Option<&std::ffi::OsStr>, scoop_home: Option<&Path>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(dir) = own_dir {
        candidates.push(dir.join(exe_name()));
    }
    if let Some(paths) = path_var {
        for dir in std::env::split_paths(paths) {
            if dir.is_absolute() {
                candidates.push(dir.join(exe_name()));
            }
        }
    }
    if cfg!(windows) {
        if let Some(home) = scoop_home {
            candidates.push(home.join("scoop").join("shims").join("ai-usagebar.exe"));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

fn find_binary(app: &AppHandle) -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from);
    resolve_binary(bin_dir(app).as_deref(), std::env::var_os("PATH").as_deref(), home.as_deref())
}

/// Run a child with piped stdout (capped) and no stderr. Kills it on timeout or overflow.
fn run_capped(mut cmd: Command, cap: usize, timeout: Duration) -> Result<Vec<u8>, ()> {
    hide_window(&mut cmd);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child: Child = cmd.spawn().map_err(|_| ())?;
    let mut stdout = child.stdout.take().ok_or(())?;
    let over = std::sync::Arc::new(AtomicBool::new(false));
    let flag = over.clone();
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let mut tmp = [0u8; 8192];
        loop {
            match stdout.read(&mut tmp) {
                Ok(0) => return Ok(buf),
                Ok(n) => {
                    if buf.len() + n > cap {
                        flag.store(true, Ordering::SeqCst);
                        return Err(());
                    }
                    buf.extend_from_slice(&tmp[..n]);
                }
                Err(_) => return Err(()),
            }
        }
    });
    let start = Instant::now();
    let mut ok = false;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                ok = status.success();
                break;
            }
            Ok(None) => {}
            Err(_) => break,
        }
        if start.elapsed() > timeout || over.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return Err(());
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    let data = reader.join().map_err(|_| ())??;
    if ok {
        Ok(data)
    } else {
        Err(())
    }
}

static VERSIONS: Mutex<Option<HashMap<PathBuf, Option<String>>>> = Mutex::new(None);

fn clean_version(bytes: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(bytes);
    let line: String = text.lines().next()?.chars().filter(|c| !c.is_control()).collect();
    let line = line.trim();
    let last = line.split_whitespace().last().unwrap_or("").trim_start_matches('v');
    let version: String = last.chars().take(MAX_VERSION).collect();
    if version.is_empty() || !version.chars().any(|c| c.is_ascii_digit()) {
        None
    } else {
        Some(version)
    }
}

fn version_of(path: &Path) -> Option<String> {
    if let Some(map) = VERSIONS.lock().ok()?.as_ref() {
        if let Some(found) = map.get(path) {
            return found.clone();
        }
    }
    let mut cmd = Command::new(path);
    cmd.arg("--version");
    let found = run_capped(cmd, MAX_VERSION, Duration::from_secs(5)).ok().and_then(|bytes| clean_version(&bytes));
    if let Ok(mut guard) = VERSIONS.lock() {
        guard.get_or_insert_with(HashMap::new).insert(path.to_path_buf(), found.clone());
    }
    found
}

fn run_report(app: &AppHandle) -> AgentUsageReport {
    let Some(path) = find_binary(app) else {
        return report("missing", None, Vec::new(), None);
    };
    let version = version_of(&path);
    let mut cmd = Command::new(&path);
    cmd.args(["usage", "--json"]);
    match run_capped(cmd, MAX_STDOUT, RUN_TIMEOUT) {
        Err(()) => report("error", version, Vec::new(), Some("ai-usagebar didn't answer")),
        Ok(bytes) => match parse_report(&bytes) {
            Ok(entries) => report("ready", version, entries, None),
            Err(ParseFail::Unsupported) => report("unsupported", version, Vec::new(), Some("This ai-usagebar version isn't supported yet")),
            Err(_) => report("error", version, Vec::new(), Some("ai-usagebar returned something unexpected")),
        },
    }
}

struct Slot {
    at: Instant,
    value: AgentUsageReport,
}

/// Held for the whole run: a second caller waits, then reuses the first's result.
static RUN: Mutex<Option<Slot>> = Mutex::new(None);

/// Whether a result of this age may be reused.
pub fn reusable(age: Duration, force: bool, ready: bool) -> bool {
    if force {
        return age < FORCE_COOLDOWN;
    }
    age < if ready { TTL } else { MISS_TTL }
}

fn usage_blocking(app: &AppHandle, force: bool) -> AgentUsageReport {
    let mut slot = match RUN.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if let Some(held) = slot.as_ref() {
        if reusable(held.at.elapsed(), force, held.value.state == "ready") {
            return held.value.clone();
        }
    }
    let value = run_report(app);
    *slot = Some(Slot { at: Instant::now(), value: value.clone() });
    value
}

fn forget_cache() {
    if let Ok(mut slot) = RUN.lock() {
        *slot = None;
    }
}

#[tauri::command]
pub async fn agent_usage(app: AppHandle, force: bool) -> AgentUsageReport {
    tauri::async_runtime::spawn_blocking(move || usage_blocking(&app, force))
        .await
        .unwrap_or_else(|_| report("error", None, Vec::new(), Some("ai-usagebar didn't answer")))
}

#[tauri::command]
pub fn agent_usage_open_releases(app: AppHandle) -> Result<(), String> {
    app.opener().open_url(RELEASES_URL, None::<&str>).map_err(|e| e.to_string())
}

// ---- install ----

/// The release asset for an OS and CPU, or an error that names the releases page.
pub fn asset_for(os: &str, arch: &str) -> Result<&'static str, String> {
    match (os, arch) {
        ("linux", "x86_64") => Ok("ai-usagebar-linux-x86_64.tar.gz"),
        ("linux", "aarch64") => Ok("ai-usagebar-linux-aarch64.tar.gz"),
        ("windows", "x86_64") => Ok("ai-usagebar-windows-x86_64.exe"),
        ("macos", "aarch64") => Ok("ai-usagebar-macos-aarch64.tar.gz"),
        ("macos", "x86_64") => Ok("ai-usagebar-macos-x86_64.tar.gz"),
        _ => Err(format!("No ai-usagebar download for this system. See {RELEASES_URL}")),
    }
}

/// The first token of a `.sha256` file, when it is 64 hex digits.
pub fn parse_digest(text: &str) -> Option<String> {
    let token = text.split_whitespace().next()?;
    if token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(token.to_ascii_lowercase())
    } else {
        None
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn digest_matches(bytes: &[u8], expected: &str) -> bool {
    sha256_hex(bytes) == expected.to_ascii_lowercase()
}

fn download(asset: &str, dest: &Path, fail: bool) -> Result<u16, ()> {
    let url = format!("{RELEASE_PREFIX}{asset}");
    if !url.starts_with(RELEASE_PREFIX) || asset.contains(['/', '\\', '?', '#']) {
        return Err(());
    }
    let mut cmd = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
    cmd.args(["-q", "--proto", "=https", "--tlsv1.2", "--location", "--silent", "--show-error", "--max-time", "90", "--max-filesize"])
        .arg(MAX_DOWNLOAD.to_string());
    if fail {
        cmd.arg("--fail");
    }
    cmd.arg("--output").arg(dest).args(["--write-out", "%{http_code}"]).arg(&url);
    let out = run_capped_any_status(cmd)?;
    String::from_utf8_lossy(&out).trim().parse::<u16>().map_err(|_| ())
}

/// Like `run_capped`, but a non-zero exit is the caller's to judge (curl prints the status first).
fn run_capped_any_status(mut cmd: Command) -> Result<Vec<u8>, ()> {
    hide_window(&mut cmd);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|_| ())?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = Vec::new();
                if let Some(stdout) = child.stdout.take() {
                    let _ = stdout.take(16).read_to_end(&mut out);
                }
                return if status.success() { Ok(out) } else { Err(()) };
            }
            Ok(None) => {}
            Err(_) => return Err(()),
        }
        if start.elapsed() > Duration::from_secs(100) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(());
        }
        std::thread::sleep(Duration::from_millis(60));
    }
}

fn fail(text: &str) -> InstallResult {
    InstallResult { ok: false, version: None, path: None, error: Some(format!("{text} See {RELEASES_URL}")) }
}

fn extract_tar(archive: &Path, into: &Path) -> Result<PathBuf, ()> {
    let mut cmd = Command::new("tar");
    cmd.arg("-xzf").arg(archive).arg("-C").arg(into).arg(BIN_NAME);
    run_capped(cmd, 1024, Duration::from_secs(30))?;
    let out = into.join(BIN_NAME);
    let meta = fs::symlink_metadata(&out).map_err(|_| ())?;
    if meta.file_type().is_file() && !meta.file_type().is_symlink() {
        Ok(out)
    } else {
        Err(())
    }
}

static INSTALLING: AtomicBool = AtomicBool::new(false);

fn install_blocking(app: &AppHandle) -> InstallResult {
    let asset = match asset_for(std::env::consts::OS, std::env::consts::ARCH) {
        Ok(asset) => asset,
        Err(text) => return InstallResult { ok: false, version: None, path: None, error: Some(text) },
    };
    let Some(bin) = bin_dir(app) else {
        return fail("Couldn't find the app data folder.");
    };
    if INSTALLING.swap(true, Ordering::SeqCst) {
        return fail("An install is already running.");
    }
    let tmp = bin.join(format!(".install-{}", std::process::id()));
    let result = install_into(asset, &bin, &tmp);
    let _ = fs::remove_dir_all(&tmp);
    INSTALLING.store(false, Ordering::SeqCst);
    match result {
        Ok(path) => {
            forget_cache();
            let version = version_of(&path);
            InstallResult { ok: true, version, path: Some(path.to_string_lossy().into_owned()), error: None }
        }
        Err(text) => fail(text),
    }
}

fn install_into(asset: &str, bin: &Path, tmp: &Path) -> Result<PathBuf, &'static str> {
    let _ = fs::remove_dir_all(tmp);
    fs::create_dir_all(tmp).map_err(|_| "Couldn't create the install folder.")?;
    let file = tmp.join("download");
    match download(asset, &file, true) {
        Ok(200) => {}
        _ => return Err("The download failed."),
    }
    let sum_file = tmp.join("download.sha256");
    if let Ok(200) = download(&format!("{asset}.sha256"), &sum_file, false) {
        let digest = fs::read_to_string(&sum_file).ok().and_then(|text| parse_digest(&text));
        let bytes = fs::read(&file).map_err(|_| "The download failed.")?;
        match digest {
            Some(expected) if digest_matches(&bytes, &expected) => {}
            _ => {
                let _ = fs::remove_file(&file);
                return Err("The download didn't match its checksum.");
            }
        }
    }
    let staged = if asset.ends_with(".tar.gz") {
        let dir = tmp.join("x");
        fs::create_dir_all(&dir).map_err(|_| "Couldn't unpack the download.")?;
        extract_tar(&file, &dir).map_err(|_| "Couldn't unpack the download.")?
    } else {
        file
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged, fs::Permissions::from_mode(0o755)).map_err(|_| "Couldn't make the file runnable.")?;
    }
    let target = bin.join(exe_name());
    fs::rename(&staged, &target).map_err(|_| "Couldn't save the file.")?;
    Ok(target)
}

#[tauri::command]
pub async fn agent_usage_install(app: AppHandle) -> InstallResult {
    tauri::async_runtime::spawn_blocking(move || install_blocking(&app))
        .await
        .unwrap_or_else(|_| fail("The install stopped."))
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"{"schema_version":1,"primary":"claude","extra":true,"entries":[
      {"id":"claude","display_name":"Claude","plan":"Max","status":"ready","stale":true,"metrics":[
        {"label":"5h","percent":42.5,"severity":"low","reset_at":"2026-12-18T20:00:00Z","window_secs":18000},
        {"label":"Balance","value":"$12.40"}]},
      {"id":"zai","display_name":"Z.AI","status":"error","error":"no API key in /home/me/.config/x.toml"}]}"#;

    #[test]
    fn parses_a_valid_report() {
        let entries = parse_report(GOOD.as_bytes()).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].plan.as_deref(), Some("Max"));
        assert!(entries[0].stale);
        assert_eq!(entries[0].metrics[0].percent, Some(42.5));
        assert_eq!(entries[0].metrics[0].severity.as_deref(), Some("low"));
        assert_eq!(entries[0].metrics[0].reset_at.as_deref(), Some("2026-12-18T20:00:00Z"));
        assert_eq!(entries[0].metrics[1].value.as_deref(), Some("$12.40"));
        assert_eq!(entries[0].metrics[1].percent, None);
        assert_eq!(entries[1].status, "error");
    }

    #[test]
    fn keeps_an_exhausted_copilot_entry() {
        // Shaped like ai-usagebar 1.59.0 for an account with no premium requests left.
        let json = br#"{"schema_version":1,"entries":[
          {"id":"copilot","display_name":"GitHub Copilot","plan":"GitHub Copilot individual","status":"ready","stale":false,"error":null,
           "metrics":[{"label":"Premium requests","percent":100,"value":"100%","severity":"critical","reset_at":"2027-01-01T00:00:00Z"},
                      {"label":"Chat","percent":0,"value":"Unlimited","severity":"low"}],
           "sections":[{"type":"spacer"}]},
          {"id":"copilot@work","display_name":"GitHub Copilot work","status":"error","error":"GitHub Copilot: no token","metrics":[]}]}"#;
        let entries = parse_report(json).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].id, "copilot");
        assert_eq!(entries[0].status, "ready");
        assert_eq!(entries[0].metrics.len(), 2);
        assert_eq!(entries[0].metrics[0].percent, Some(100.0));
        assert_eq!(entries[0].metrics[1].value.as_deref(), Some("Unlimited"));
        assert_eq!(entries[1].status, "error");
    }

    /// #375: the UI hides "Not configured", so only a never-set-up provider may get it.
    #[test]
    fn only_a_never_set_up_provider_is_not_configured() {
        for raw in [
            "credentials error: Zai: no API key. Either set an API key or set `api_key` under [zai]",
            "io error at C:\\Users\\me\\.codex\\auth.json: The system cannot find the path specified. (os error 3)",
            "io error at /home/me/.codex/auth.json: No such file or directory (os error 2)",
        ] {
            assert_eq!(short_status(raw), "Not configured", "{raw}");
        }
        for raw in [
            "credentials error: token refresh failed; run `claude` to re-auth",
            "credentials error: GitHub Copilot: GitHub CLI is not logged in. Run `gh auth login --web`",
            "credentials error: GitHub Copilot: GitHub CLI (`gh`) is not installed. Install it, then run `gh auth login --web`",
            "credentials error: Grok Build login expired; run `grok login`",
            "HTTP 401: authentication rejected",
        ] {
            assert_eq!(short_status(raw), "Sign-in needed", "{raw}");
        }
        for raw in ["HTTP 404: not found", "HTTP 503: service unavailable", "schema mismatch: missing field"] {
            assert_eq!(short_status(raw), "Unavailable", "{raw}");
        }
    }

    #[test]
    fn redacts_raw_errors_to_a_short_status() {
        let entries = parse_report(GOOD.as_bytes()).unwrap();
        assert_eq!(entries[1].error.as_deref(), Some("Not configured"));
        assert!(entries[1].metrics.is_empty());
        assert_eq!(short_status("HTTP 500 from /home/me/x"), "Unavailable");
        assert_eq!(short_status("file not found: C:\\Users\\me"), "Not configured");
        let json = serde_json::to_string(&entries).unwrap();
        assert!(!json.contains("/home/me"));
    }

    #[test]
    fn rejects_oversize_and_unknown_schema() {
        let big = vec![b' '; MAX_STDOUT + 1];
        assert_eq!(parse_report(&big), Err(ParseFail::TooBig));
        assert_eq!(parse_report(br#"{"schema_version":2,"entries":[]}"#), Err(ParseFail::Unsupported));
        assert_eq!(parse_report(br#"{"entries":[]}"#), Err(ParseFail::Unsupported));
        assert_eq!(parse_report(b"nope"), Err(ParseFail::Bad));
    }

    #[test]
    fn caps_entries_metrics_text_and_percent() {
        let metrics: Vec<String> = (0..40).map(|i| format!(r#"{{"label":"m{i}","percent":{}}}"#, 150 + i)).collect();
        let entries: Vec<String> = (0..50)
            .map(|i| format!(r#"{{"id":"e{i}","display_name":"{}\u0007x","status":"ready","metrics":[{}]}}"#, "n".repeat(200), metrics.join(",")))
            .collect();
        let json = format!(r#"{{"schema_version":1,"entries":[{}]}}"#, entries.join(","));
        let parsed = parse_report(json.as_bytes()).unwrap();
        assert_eq!(parsed.len(), MAX_ENTRIES);
        assert_eq!(parsed[0].metrics.len(), MAX_METRICS);
        assert_eq!(parsed[0].display_name.chars().count(), MAX_TEXT);
        assert!(parsed[0].display_name.chars().all(|c| !c.is_control()));
        assert!(parsed[0].metrics.iter().all(|m| m.percent == Some(100.0)));
        let low = parse_report(br#"{"schema_version":1,"entries":[{"id":"a","status":"ready","metrics":[{"label":"x","percent":-5}]}]}"#).unwrap();
        assert_eq!(low[0].metrics[0].percent, Some(0.0));
    }

    #[test]
    fn drops_a_bad_reset_time() {
        let json = br#"{"schema_version":1,"entries":[{"id":"a","status":"ready","metrics":[
          {"label":"x","percent":1,"reset_at":"soon"},{"label":"y","percent":1,"reset_at":"2026-12-18T20:00:00Z"}]}]}"#;
        let entries = parse_report(json).unwrap();
        assert_eq!(entries[0].metrics[0].reset_at, None);
        assert!(entries[0].metrics[1].reset_at.is_some());
    }

    #[test]
    fn picks_the_release_asset() {
        assert_eq!(asset_for("linux", "x86_64").unwrap(), "ai-usagebar-linux-x86_64.tar.gz");
        assert_eq!(asset_for("linux", "aarch64").unwrap(), "ai-usagebar-linux-aarch64.tar.gz");
        assert_eq!(asset_for("windows", "x86_64").unwrap(), "ai-usagebar-windows-x86_64.exe");
        assert_eq!(asset_for("macos", "aarch64").unwrap(), "ai-usagebar-macos-aarch64.tar.gz");
        assert_eq!(asset_for("macos", "x86_64").unwrap(), "ai-usagebar-macos-x86_64.tar.gz");
        let err = asset_for("linux", "riscv64").unwrap_err();
        assert!(err.contains(RELEASES_URL));
    }

    #[test]
    fn checks_a_sha256_digest() {
        let digest = sha256_hex(b"hello");
        assert_eq!(digest, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
        assert_eq!(parse_digest(&format!("{digest}  ai-usagebar.tar.gz\n")), Some(digest.clone()));
        assert_eq!(parse_digest(&digest.to_uppercase()), Some(digest.clone()));
        assert_eq!(parse_digest("not a digest"), None);
        assert_eq!(parse_digest(""), None);
        assert!(digest_matches(b"hello", &digest));
        assert!(!digest_matches(b"hellO", &digest));
    }

    #[test]
    fn throttles_runs() {
        assert!(reusable(Duration::from_secs(60), false, true));
        assert!(!reusable(Duration::from_secs(400), false, true));
        assert!(!reusable(Duration::from_secs(60), false, false));
        assert!(reusable(Duration::from_secs(3), true, true));
        assert!(!reusable(Duration::from_secs(60), true, true));
    }

    #[test]
    fn version_line_is_cleaned() {
        assert_eq!(clean_version(b"ai-usagebar 1.60.0\n"), Some("1.60.0".into()));
        assert_eq!(clean_version(b"v1.2.3"), Some("1.2.3".into()));
        assert_eq!(clean_version(b"nothing"), None);
    }

    #[test]
    fn own_copy_wins_over_path() {
        let dir = std::env::temp_dir().join(format!("gd-au-{}", std::process::id()));
        let own = dir.join("own");
        let other = dir.join("other");
        fs::create_dir_all(&own).unwrap();
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join(exe_name()), b"x").unwrap();
        let path = std::env::join_paths([&other]).unwrap();
        assert_eq!(resolve_binary(Some(&own), Some(&path), None), Some(other.join(exe_name())));
        fs::write(own.join(exe_name()), b"x").unwrap();
        assert_eq!(resolve_binary(Some(&own), Some(&path), None), Some(own.join(exe_name())));
        let _ = fs::remove_dir_all(&dir);
    }
}
