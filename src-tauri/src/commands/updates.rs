//! Quiet GitHub Releases updates.
//!
//! Network, signatures, and package bytes stay in this module. Commands return
//! a status view: phase, a sanitized version, and a short label. The grok.com
//! webview is not granted these commands.
//!
//! A downloaded package is installed on the way out, or on the next launch if
//! the process did not exit cleanly. Only AppImage and NSIS are installed.
//! Deb and RPM use the plugin's privilege prompt, which this app does not raise.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::layout::UI;

const MAX_PACKAGE: u64 = 160 * 1024 * 1024;
const MAX_MANIFEST: u64 = 64 * 1024;
const MAX_PREFS: u64 = 4096;
const CHECK_TIMEOUT: Duration = Duration::from_secs(120);

const PHASES: [&str; 8] = [
    "checking",
    "downloading",
    "ready",
    "available",
    "installed",
    "current",
    "none",
    "failed",
];

/// Stable feed: the newest non-prerelease GitHub Release.
/// Test feed: a rolling release that every tagged build refreshes, prereleases included.
const TEST_FEED: &str =
    "https://github.com/mburknoe/grok-desktop-badwifi/releases/download/updates-test/latest.json";
/// Re-check while the app stays open.
const RECHECK: Duration = Duration::from_secs(6 * 60 * 60);

static PRERELEASE: AtomicBool = AtomicBool::new(false);
/// Unix seconds of the last check that reached the feed. 0 = not this session.
static LAST_CHECKED: AtomicU64 = AtomicU64::new(0);

fn mark_checked() {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    LAST_CHECKED.store(now, Ordering::SeqCst);
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    /// First run after launch. May install a package saved by the last session.
    Startup,
    /// Later runs and toggles. Never installs or relaunches.
    Periodic,
    /// The user pressed "Check for updates". Reports a result.
    Manual,
}

struct Memory {
    enabled: bool,
    phase: &'static str,
    version: Option<String>,
    will_install: bool,
    cached: Option<Update>,
}

static STATE: std::sync::Mutex<Memory> = std::sync::Mutex::new(Memory {
    enabled: true,
    phase: "idle",
    version: None,
    will_install: false,
    cached: None,
});

static JOB: std::sync::LazyLock<tauri::async_runtime::Mutex<()>> =
    std::sync::LazyLock::new(|| tauri::async_runtime::Mutex::new(()));

static APPLIED: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicUsize = AtomicUsize::new(0);

struct BusyGuard;
impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.fetch_sub(1, Ordering::SeqCst);
    }
}

fn enter() -> BusyGuard {
    BUSY.fetch_add(1, Ordering::SeqCst);
    BusyGuard
}

fn lock() -> std::sync::MutexGuard<'static, Memory> {
    STATE.lock().unwrap_or_else(|err| err.into_inner())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateView {
    pub phase: &'static str,
    pub version: Option<String>,
    pub label: Option<String>,
    pub can_restart: bool,
    pub enabled: bool,
    pub prerelease: bool,
    /// Unix seconds of the last check that reached GitHub, if any this session.
    pub checked_at: Option<u64>,
}

/// Versions shown in the bar. Anything else becomes "no version" rather than raw text.
pub fn sanitize_version(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let v = trimmed.strip_prefix('v').unwrap_or(trimmed);
    if v.is_empty() || v.len() > 32 {
        return None;
    }
    let core = v.split_once('-').map(|(c, _)| c).unwrap_or(v);
    let core = core.split_once('+').map(|(c, _)| c).unwrap_or(core);
    let mut parts = core.split('.');
    for _ in 0..3 {
        let part = parts.next()?;
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
    }
    if parts.next().is_some() {
        return None;
    }
    if !v
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'+')
    {
        return None;
    }
    Some(v.to_string())
}

pub fn quiet_bundle(kind: Option<&str>) -> bool {
    matches!(kind, Some("appimage") | Some("nsis"))
}

/// True when `saved` is strictly newer than `current` by semver precedence.
/// Build metadata is ignored. A value that is not semver is not newer.
pub fn version_is_newer(saved: &str, current: &str) -> bool {
    match (semver_parts(saved), semver_parts(current)) {
        (Some(saved), Some(current)) => saved > current,
        _ => false,
    }
}

#[derive(Clone, PartialEq, Eq)]
enum PreId {
    Num(u64),
    Text(String),
}

impl PartialOrd for PreId {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for PreId {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        match (self, other) {
            (Self::Num(a), Self::Num(b)) => a.cmp(b),
            (Self::Text(a), Self::Text(b)) => a.cmp(b),
            (Self::Num(_), Self::Text(_)) => std::cmp::Ordering::Less,
            (Self::Text(_), Self::Num(_)) => std::cmp::Ordering::Greater,
        }
    }
}

#[derive(PartialEq, Eq)]
struct SemVer {
    nums: [u64; 3],
    pre: Vec<PreId>,
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        let core = self.nums.cmp(&other.nums);
        if core != std::cmp::Ordering::Equal {
            return core;
        }
        let (left_pre, left_dev) = split_dev(&self.pre);
        let (right_pre, right_dev) = split_dev(&other.pre);
        match (left_pre.is_empty(), right_pre.is_empty()) {
            (true, false) => std::cmp::Ordering::Greater,
            (false, true) => std::cmp::Ordering::Less,
            _ => {
                for (left, right) in left_pre.iter().zip(right_pre.iter()) {
                    let order = left.cmp(right);
                    if order != std::cmp::Ordering::Equal {
                        return order;
                    }
                }
                let length = left_pre.len().cmp(&right_pre.len());
                if length != std::cmp::Ordering::Equal {
                    return length;
                }
                // F-052: same base, a CI dev build (…-dev.N) is older than the release.
                match (left_dev, right_dev) {
                    (Some(a), Some(b)) => a.cmp(&b),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                }
            }
        }
    }
}

/// F-052: splits a trailing `-dev.N` off the prerelease identifiers, so
/// `alpha.5-dev.222` compares as `alpha.5` first and as a dev build second.
/// Returns the base identifiers and the dev run number.
fn split_dev(pre: &[PreId]) -> (Vec<PreId>, Option<u64>) {
    if pre.len() >= 2 {
        if let (PreId::Text(marker), PreId::Num(run)) = (&pre[pre.len() - 2], &pre[pre.len() - 1]) {
            if let Some(base) = marker.strip_suffix("-dev") {
                if let Some(PreId::Num(n)) = ident(base) {
                    let mut ids = pre[..pre.len() - 2].to_vec();
                    ids.push(PreId::Num(n));
                    return (ids, Some(*run));
                }
            }
        }
    }
    (pre.to_vec(), None)
}

/// True when `remote` is strictly newer than `current` under the same ordering.
pub fn update_is_newer(current: &str, remote: &str) -> bool {
    version_is_newer(remote, current)
}

fn ident(raw: &str) -> Option<PreId> {
    if raw.is_empty() {
        return None;
    }
    if raw.bytes().all(|b| b.is_ascii_digit()) {
        if raw.len() > 1 && raw.starts_with('0') {
            return None;
        }
        return raw.parse().ok().map(PreId::Num);
    }
    if raw
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        Some(PreId::Text(raw.to_string()))
    } else {
        None
    }
}

fn semver_parts(raw: &str) -> Option<SemVer> {
    let v = sanitize_version(raw)?;
    let without_build = v.split_once('+').map(|(core, _)| core).unwrap_or(v.as_str());
    let (core, pre) = match without_build.split_once('-') {
        Some((core, pre)) => (core, Some(pre)),
        None => (without_build, None),
    };
    let mut nums = [0u64; 3];
    let mut parts = core.split('.');
    for slot in &mut nums {
        let part = parts.next()?;
        if part.len() > 1 && part.starts_with('0') {
            return None;
        }
        *slot = part.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    let mut pre_ids = Vec::new();
    if let Some(pre) = pre {
        if pre.is_empty() {
            return None;
        }
        for piece in pre.split('.') {
            pre_ids.push(ident(piece)?);
        }
    }
    Some(SemVer {
        nums,
        pre: pre_ids,
    })
}

fn current_version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

fn pending_newer(app: &AppHandle, dir: &Path) -> bool {
    saved_version(dir).is_some_and(|saved| version_is_newer(&saved, &current_version(app)))
}

/// Missing or corrupt prefs stay on. Quiet updates are the default.
pub fn parse_enabled(body: &str) -> bool {
    if body.len() > MAX_PREFS as usize {
        return true;
    }
    match serde_json::from_str::<Value>(body) {
        Ok(value) => value
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(true),
        Err(_) => true,
    }
}

pub fn status_copy(
    enabled: bool,
    phase: &str,
    version: Option<&str>,
    will_install: bool,
) -> (Option<String>, bool) {
    if !enabled {
        return (None, false);
    }
    let version = version.and_then(sanitize_version);
    let phase = if PHASES.contains(&phase) { phase } else { "idle" };
    let label = match phase {
        "downloading" => Some("Downloading update".to_string()),
        "ready" if will_install => Some(match version {
            Some(v) => format!("Update {v} ready. Restart to install."),
            None => "Update ready. Restart to install.".to_string(),
        }),
        "available" => Some(match version {
            Some(v) => format!("Update {v} available"),
            None => "Update available".to_string(),
        }),
        "installed" => {
            Some("Update installed. It runs the next time you open the app.".to_string())
        }
        _ => None,
    };
    let can_restart = phase == "ready" && will_install;
    (label, can_restart)
}

fn known_phase(phase: &str) -> &'static str {
    match phase {
        "checking" => "checking",
        "current" => "current",
        "none" => "none",
        "failed" => "failed",
        "downloading" => "downloading",
        "ready" => "ready",
        "available" => "available",
        "installed" => "installed",
        _ => "idle",
    }
}

fn view_of(enabled: bool, phase: &str, version: Option<&str>, will_install: bool) -> UpdateView {
    let (label, can_restart) = status_copy(enabled, phase, version, will_install);
    UpdateView {
        phase: if enabled { known_phase(phase) } else { "idle" },
        version: if enabled {
            version.and_then(sanitize_version)
        } else {
            None
        },
        label,
        can_restart,
        enabled,
        prerelease: PRERELEASE.load(Ordering::SeqCst),
        checked_at: match LAST_CHECKED.load(Ordering::SeqCst) {
            0 => None,
            secs => Some(secs),
        },
    }
}

fn view_now() -> UpdateView {
    let guard = lock();
    view_of(
        guard.enabled,
        guard.phase,
        guard.version.as_deref(),
        guard.will_install,
    )
}

fn publish(app: &AppHandle) {
    let view = view_now();
    if let Some(ui) = app.get_webview(UI) {
        let _ = ui.emit("gd-update", view);
    }
}

fn set_view(enabled: bool, phase: &'static str, version: Option<String>, will_install: bool) {
    let mut guard = lock();
    guard.enabled = enabled;
    guard.phase = if enabled { phase } else { "idle" };
    guard.version = if enabled { version } else { None };
    guard.will_install = enabled && will_install;
    if !enabled {
        guard.cached = None;
    }
}

fn cache_update(update: Update) {
    lock().cached = Some(update);
}

fn take_cached() -> Option<Update> {
    lock().cached.take()
}

fn current_bundle_kind() -> Option<&'static str> {
    use tauri::utils::config::BundleType;
    match tauri::utils::platform::bundle_type() {
        Some(BundleType::AppImage) => Some("appimage"),
        Some(BundleType::Nsis) => Some("nsis"),
        Some(_) => Some("other"),
        None if std::env::var_os("APPIMAGE").is_some() => Some("appimage"),
        None => None,
    }
}

fn updates_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?.join("updates");
    std::fs::create_dir_all(&dir).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(&dir) {
            let mut perms = meta.permissions();
            perms.set_mode(0o700);
            let _ = std::fs::set_permissions(&dir, perms);
        }
    }
    Some(dir)
}

fn prefs_path(dir: &Path) -> PathBuf {
    dir.join("prefs.json")
}

fn package_path(dir: &Path) -> PathBuf {
    dir.join("package.bin")
}

fn manifest_path(dir: &Path) -> PathBuf {
    dir.join("manifest.json")
}

fn read_capped(path: &Path, max: u64) -> Option<Vec<u8>> {
    let len = std::fs::metadata(path).ok()?.len();
    if len == 0 || len > max {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() as u64 > max {
        None
    } else {
        Some(bytes)
    }
}

fn write_private(path: &Path, bytes: &[u8]) -> bool {
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, bytes).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(&tmp) {
            let mut perms = meta.permissions();
            perms.set_mode(0o600);
            if std::fs::set_permissions(&tmp, perms).is_err() {
                let _ = std::fs::remove_file(&tmp);
                return false;
            }
        }
    }
    if std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    true
}

/// `None` when the user never chose. Test builds then default on for a prerelease install.
pub fn parse_prerelease(body: &str) -> Option<bool> {
    if body.len() > MAX_PREFS as usize {
        return None;
    }
    serde_json::from_str::<Value>(body)
        .ok()?
        .get("prerelease")
        .and_then(Value::as_bool)
}

fn read_prefs_text(dir: &Path) -> Option<String> {
    let bytes = read_capped(&prefs_path(dir), MAX_PREFS)?;
    String::from_utf8(bytes).ok()
}

fn prerelease_wanted(app: &AppHandle) -> bool {
    let chosen = updates_dir(app)
        .and_then(|dir| read_prefs_text(&dir))
        .and_then(|text| parse_prerelease(&text));
    chosen.unwrap_or_else(|| current_version(app).contains('-'))
}

fn read_enabled_from(dir: &Path) -> bool {
    let Some(bytes) = read_capped(&prefs_path(dir), MAX_PREFS) else {
        return true;
    };
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return true;
    };
    parse_enabled(text)
}

fn read_enabled(app: &AppHandle) -> bool {
    let Some(dir) = updates_dir(app) else {
        return true;
    };
    read_enabled_from(&dir)
}

fn write_prefs(app: &AppHandle, enabled: bool, prerelease: bool) -> bool {
    let Some(dir) = updates_dir(app) else {
        return false;
    };
    let mut body = serde_json::json!({ "enabled": enabled, "prerelease": prerelease }).to_string();
    body.push('\n');
    write_private(&prefs_path(&dir), body.as_bytes())
}

pub fn store_package(dir: &Path, manifest: &[u8], package: &[u8]) -> bool {
    if package.is_empty()
        || package.len() as u64 > MAX_PACKAGE
        || manifest.is_empty()
        || manifest.len() as u64 > MAX_MANIFEST
    {
        return false;
    }
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    if !write_private(&package_path(dir), package) {
        return false;
    }
    if !write_private(&manifest_path(dir), manifest) {
        let _ = std::fs::remove_file(package_path(dir));
        return false;
    }
    true
}

fn clear_package(dir: &Path) {
    let _ = std::fs::remove_file(package_path(dir));
    let _ = std::fs::remove_file(manifest_path(dir));
    let _ = std::fs::remove_file(dir.join("package.tmp"));
    let _ = std::fs::remove_file(dir.join("manifest.tmp"));
    let _ = std::fs::remove_file(dir.join("package.bin.aside"));
    let _ = std::fs::remove_file(dir.join("manifest.json.aside"));
}

/// A Windows install exits the process, so the package is moved aside first.
/// If install returns, it failed and the package is put back. A later launch
/// that still finds the aside copy (crash after a successful exit) restores it
/// only until the version check drops it.
fn restore_aside(dir: &Path) {
    let pkg = package_path(dir);
    let man = manifest_path(dir);
    let pkg_aside = dir.join("package.bin.aside");
    let man_aside = dir.join("manifest.json.aside");
    if !pkg.exists() && pkg_aside.exists() {
        let _ = std::fs::rename(&pkg_aside, &pkg);
        if !man.exists() && man_aside.exists() {
            let _ = std::fs::rename(&man_aside, &man);
        }
    }
    let _ = std::fs::remove_file(&pkg_aside);
    let _ = std::fs::remove_file(&man_aside);
}

fn saved_version(dir: &Path) -> Option<String> {
    let bytes = read_capped(&manifest_path(dir), MAX_MANIFEST)?;
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    sanitize_version(value.get("version")?.as_str()?)
}

fn read_manifest(dir: &Path) -> Option<Value> {
    let bytes = read_capped(&manifest_path(dir), MAX_MANIFEST)?;
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    sanitize_version(value.get("version")?.as_str()?)?;
    Some(value)
}

fn package_present(dir: &Path) -> bool {
    read_capped(&package_path(dir), MAX_PACKAGE).is_some() && saved_version(dir).is_some()
}

fn manifest_for(update: &Update) -> Option<Vec<u8>> {
    sanitize_version(&update.version)?;
    let bytes = serde_json::to_vec(&update.raw_json).ok()?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_MANIFEST {
        return None;
    }
    Some(bytes)
}

fn updater(app: &AppHandle) -> Result<tauri_plugin_updater::Updater, ()> {
    // F-052: CI dev builds (1.0.0-alpha.5-dev.N) rank below the release they lead to.
    let mut builder = app.updater_builder().timeout(CHECK_TIMEOUT).version_comparator(|current, release| {
        update_is_newer(&current.to_string(), &release.version.to_string())
    });
    if PRERELEASE.load(Ordering::SeqCst) {
        let feed: tauri::Url = TEST_FEED.parse().map_err(|_| ())?;
        builder = builder.endpoints(vec![feed]).map_err(|_| ())?;
    }
    builder.build().map_err(|_| ())
}

async fn resolve_saved(app: &AppHandle, dir: &Path, bytes: &[u8]) -> Option<Update> {
    if let Some(raw) = read_manifest(dir) {
        if let Ok(updater) = updater(app) {
            if let Ok(Some(update)) = updater.restore_update(raw) {
                if update.verify(bytes).is_ok() {
                    return Some(update);
                }
            }
        }
    }
    let updater = updater(app).ok()?;
    let update = updater.check().await.ok().flatten()?;
    if update.verify(bytes).is_ok() {
        Some(update)
    } else {
        None
    }
}

fn commit_install(dir: &Path, update: Update, bytes: &[u8], relaunch: bool) -> bool {
    let update = update.restart_after_install(relaunch);
    #[cfg(windows)]
    {
        let pkg_aside = dir.join("package.bin.aside");
        let man_aside = dir.join("manifest.json.aside");
        if std::fs::rename(package_path(dir), &pkg_aside).is_err() {
            return false;
        }
        let _ = std::fs::rename(manifest_path(dir), &man_aside);
        let ok = update.install(bytes).is_ok();
        if !ok {
            let _ = std::fs::rename(&pkg_aside, package_path(dir));
            let _ = std::fs::rename(&man_aside, manifest_path(dir));
        }
        ok
    }
    #[cfg(not(windows))]
    {
        if update.install(bytes).is_err() {
            return false;
        }
        clear_package(dir);
        true
    }
}

async fn apply_saved(app: &AppHandle, relaunch: bool) -> bool {
    if !quiet_bundle(current_bundle_kind()) {
        return false;
    }
    let Some(dir) = updates_dir(app) else {
        return false;
    };
    let Some(bytes) = read_capped(&package_path(&dir), MAX_PACKAGE) else {
        return false;
    };
    let Some(update) = resolve_saved(app, &dir, &bytes).await else {
        return false;
    };
    let ok = commit_install(&dir, update, &bytes, relaunch);
    if ok {
        APPLIED.store(true, Ordering::SeqCst);
    }
    ok
}

enum Probe {
    Newer(Update),
    Current,
    /// The feed answered 404: nothing is published on this channel yet.
    NoFeed,
    Unreachable,
}

async fn probe(app: &AppHandle) -> Probe {
    let Ok(updater) = updater(app) else {
        return Probe::Unreachable;
    };
    match updater.check().await {
        Ok(Some(update)) => Probe::Newer(update),
        Ok(None) => Probe::Current,
        Err(tauri_plugin_updater::Error::ReleaseNotFound) => Probe::NoFeed,
        Err(_) => Probe::Unreachable,
    }
}

async fn run(app: &AppHandle, mode: Mode) {
    let _busy = enter();
    let manual = mode == Mode::Manual;
    let on = |app: &AppHandle| manual || read_enabled(app);
    if !on(app) {
        set_view(false, "idle", None, false);
        publish(app);
        return;
    }
    set_view(true, if manual { "checking" } else { "idle" }, None, false);
    if manual {
        publish(app);
    }
    let quiet = quiet_bundle(current_bundle_kind());
    let dir = updates_dir(app);
    if let Some(dir) = dir.as_ref() {
        restore_aside(dir);
    }
    if quiet {
        if let Some(dir) = dir.as_ref() {
            if package_present(dir) && !pending_newer(app, dir) {
                // Same version left by a Windows install that already exited.
                // Installing it again would relaunch this binary in a loop.
                clear_package(dir);
            } else if mode == Mode::Startup && package_present(dir) && apply_saved(app, true).await
            {
                set_view(true, "installed", None, false);
                publish(app);
                return;
            }
        }
    }
    if !on(app) {
        set_view(false, "idle", None, false);
        publish(app);
        return;
    }
    // Keeps whatever package is already downloaded when the feed cannot be read.
    let keep_pending = |app: &AppHandle| {
        let pending = dir.as_ref().and_then(|dir| saved_version(dir));
        let newer = dir.as_ref().is_some_and(|dir| pending_newer(app, dir));
        if quiet && newer {
            if let Some(version) = pending {
                set_view(true, "ready", Some(version), true);
                return;
            }
        } else if let Some(dir) = dir.as_ref() {
            if package_present(dir) && !newer {
                clear_package(dir);
            }
        }
        set_view(true, if manual { "failed" } else { "idle" }, None, false);
    };
    let probed = probe(app).await;
    if !matches!(probed, Probe::Unreachable) {
        mark_checked();
    }
    match probed {
        Probe::Current => {
            if let Some(dir) = dir.as_ref() {
                clear_package(dir);
            }
            set_view(true, if manual { "current" } else { "idle" }, None, false);
        }
        Probe::NoFeed => {
            keep_pending(app);
            if manual && lock().phase == "failed" {
                set_view(true, "none", None, false);
            }
        }
        Probe::Unreachable => keep_pending(app),
        Probe::Newer(update) => {
            let version = sanitize_version(&update.version);
            if !on(app) {
                set_view(false, "idle", None, false);
                publish(app);
                return;
            }
            if !quiet {
                set_view(true, "available", version, false);
            } else {
                let saved = dir.as_ref().and_then(|dir| saved_version(dir));
                let same = saved.is_some() && saved == version;
                let verified = if same {
                    dir.as_ref().and_then(|dir| {
                        let bytes = read_capped(&package_path(dir), MAX_PACKAGE)?;
                        update.verify(&bytes).ok()?;
                        Some(())
                    })
                } else {
                    None
                };
                if verified.is_some() {
                    cache_update(update);
                    set_view(true, "ready", version, true);
                } else if let Some(version) = version.clone() {
                    set_view(true, "downloading", Some(version.clone()), false);
                    publish(app);
                    let downloaded = update.download(|_, _| {}, || {}).await;
                    if !on(app) {
                        set_view(false, "idle", None, false);
                    } else if let Ok(bytes) = downloaded {
                        if bytes.is_empty() || bytes.len() as u64 > MAX_PACKAGE {
                            set_view(true, "available", Some(version), false);
                        } else if let Some(manifest) = manifest_for(&update) {
                            let stored = dir
                                .as_ref()
                                .is_some_and(|dir| store_package(dir, &manifest, &bytes));
                            if stored {
                                cache_update(update);
                                set_view(true, "ready", Some(version), true);
                            } else {
                                set_view(true, "available", Some(version), false);
                            }
                        } else {
                            set_view(true, "available", Some(version), false);
                        }
                    } else {
                        set_view(true, if manual { "failed" } else { "idle" }, None, false);
                    }
                } else {
                    set_view(true, if manual { "failed" } else { "idle" }, None, false);
                }
            }
        }
    }
    publish(app);
}

fn run_once(app: AppHandle, mode: Mode) {
    tauri::async_runtime::spawn(async move {
        let _guard = JOB.lock().await;
        run(&app, mode).await;
    });
}

/// Check on launch, then again every few hours while the app stays open.
pub fn updates_start(app: AppHandle) {
    PRERELEASE.store(prerelease_wanted(&app), Ordering::SeqCst);
    run_once(app.clone(), Mode::Startup);
    let _ = std::thread::Builder::new()
        .name("gd-update-recheck".into())
        .spawn(move || loop {
            std::thread::sleep(RECHECK);
            tauri::async_runtime::block_on(async {
                let _guard = JOB.lock().await;
                run(&app, Mode::Periodic).await;
            });
        });
}

/// Install a package the previous session downloaded. No network. No prompt.
pub fn install_on_exit(app: &AppHandle) {
    if BUSY.load(Ordering::SeqCst) > 0
        || APPLIED.load(Ordering::SeqCst)
        || !quiet_bundle(current_bundle_kind())
    {
        return;
    }
    let Some(dir) = updates_dir(app) else {
        return;
    };
    restore_aside(&dir);
    if !read_enabled_from(&dir) || !package_present(&dir) {
        return;
    }
    if !pending_newer(app, &dir) {
        clear_package(&dir);
        return;
    }
    let Some(bytes) = read_capped(&package_path(&dir), MAX_PACKAGE) else {
        return;
    };
    let Some(raw) = read_manifest(&dir) else {
        return;
    };
    let Ok(updater) = updater(app) else {
        return;
    };
    let Ok(Some(update)) = updater.restore_update(raw) else {
        return;
    };
    if update.verify(&bytes).is_err() {
        return;
    }
    // Windows: do not relaunch. The user is already quitting.
    let _ = commit_install(&dir, update, &bytes, false);
}

#[tauri::command]
pub fn update_status() -> UpdateView {
    view_now()
}

#[tauri::command]
pub fn update_set_enabled(app: AppHandle, enabled: bool) -> UpdateView {
    let _ = write_prefs(&app, enabled, PRERELEASE.load(Ordering::SeqCst));
    set_view(enabled, "idle", None, false);
    if enabled {
        run_once(app.clone(), Mode::Periodic);
    }
    publish(&app);
    view_now()
}

/// Switch between the stable feed and the test-build feed.
#[tauri::command]
pub fn update_set_prerelease(app: AppHandle, enabled: bool) -> UpdateView {
    let on = read_enabled(&app);
    let _ = write_prefs(&app, on, enabled);
    PRERELEASE.store(enabled, Ordering::SeqCst);
    // A package from the other feed must not install later.
    if let Some(dir) = updates_dir(&app) {
        clear_package(&dir);
    }
    set_view(on, "idle", None, false);
    if on {
        run_once(app.clone(), Mode::Periodic);
    }
    publish(&app);
    view_now()
}

/// "Check for updates". Downloads a newer build and reports the result in the view.
#[tauri::command]
pub async fn update_check_now(app: AppHandle) -> UpdateView {
    if !read_enabled(&app) {
        return view_now();
    }
    let _guard = JOB.lock().await;
    run(&app, Mode::Manual).await;
    view_now()
}

#[tauri::command]
pub async fn update_install_when_convenient(app: AppHandle) -> Result<UpdateView, String> {
    if !quiet_bundle(current_bundle_kind()) {
        return Err("this install cannot update quietly".into());
    }
    let ready = {
        let guard = lock();
        guard.enabled && guard.phase == "ready" && guard.will_install
    };
    if !ready {
        return Err("nothing is ready to install".into());
    }
    let _busy = enter();
    let _guard = JOB.lock().await;
    if let Some(dir) = updates_dir(&app) {
        if !package_present(&dir) || !pending_newer(&app, &dir) {
            clear_package(&dir);
            set_view(true, "idle", None, false);
            publish(&app);
            return Err("nothing is ready to install".into());
        }
    }
    let cached = take_cached();
    let installed = if let Some(update) = cached {
        let Some(dir) = updates_dir(&app) else {
            return Err("nothing is ready to install".into());
        };
        let Some(bytes) = read_capped(&package_path(&dir), MAX_PACKAGE) else {
            return Err("nothing is ready to install".into());
        };
        if update.verify(&bytes).is_err() {
            return Err("nothing is ready to install".into());
        }
        let ok = commit_install(&dir, update, &bytes, true);
        if ok {
            APPLIED.store(true, Ordering::SeqCst);
        }
        ok
    } else {
        apply_saved(&app, true).await
    };
    if installed {
        set_view(true, "installed", None, false);
        publish(&app);
        Ok(view_now())
    } else if APPLIED.load(Ordering::SeqCst) {
        // Windows exits inside install. If we are still here, it did not apply.
        Err("nothing is ready to install".into())
    } else {
        Err("nothing is ready to install".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_semver_only() {
        assert_eq!(sanitize_version("1.2.3").as_deref(), Some("1.2.3"));
        assert_eq!(sanitize_version("v1.2.3").as_deref(), Some("1.2.3"));
        assert_eq!(sanitize_version(" 1.2.3-rc.1 ").as_deref(), Some("1.2.3-rc.1"));
        assert_eq!(sanitize_version("1.2.3+build").as_deref(), Some("1.2.3+build"));
        assert_eq!(sanitize_version("https://example.com"), None);
        assert_eq!(sanitize_version("1.2"), None);
        assert_eq!(sanitize_version("../1.2.3"), None);
        assert_eq!(sanitize_version(""), None);
        assert_eq!(sanitize_version(&"1.2.3".repeat(20)), None);
    }

    #[test]
    fn newer_version_is_strict_semver() {
        assert!(version_is_newer("1.2.4", "1.2.3"));
        assert!(version_is_newer("2.0.0", "1.9.9"));
        assert!(version_is_newer("1.2.3", "1.2.3-rc.1"));
        assert!(version_is_newer("1.2.3-rc.2", "1.2.3-rc.1"));
        assert!(version_is_newer("1.2.3-rc.10", "1.2.3-rc.2"));
        assert!(version_is_newer("v1.2.4", "1.2.3"));
        assert!(!version_is_newer("1.2.3", "1.2.3"));
        assert!(!version_is_newer("1.2.3+build.9", "1.2.3"));
        assert!(!version_is_newer("1.2.3-rc.1", "1.2.3"));
        assert!(!version_is_newer("1.2.2", "1.2.3"));
        assert!(!version_is_newer("01.2.3", "0.1.0"));
        assert!(!version_is_newer("not-a-version", "0.1.0"));
        assert!(!version_is_newer("1.2.3", "not-a-version"));
    }

    #[test]
    fn dev_builds_rank_below_their_release_and_above_the_last_one() {
        // F-052: alpha.4 < alpha.5-dev.N < alpha.5.
        assert!(version_is_newer("1.0.0-alpha.5-dev.222", "1.0.0-alpha.4"));
        assert!(version_is_newer("1.0.0-alpha.5", "1.0.0-alpha.5-dev.222"));
        assert!(!version_is_newer("1.0.0-alpha.5-dev.222", "1.0.0-alpha.5"));
        assert!(!version_is_newer("1.0.0-alpha.4", "1.0.0-alpha.5-dev.222"));
        assert!(version_is_newer("1.0.0-alpha.5-dev.223", "1.0.0-alpha.5-dev.222"));
        assert!(version_is_newer("1.0.0-alpha.6-dev.1", "1.0.0-alpha.5"));
        assert!(update_is_newer("1.0.0-alpha.5-dev.222", "1.0.0-alpha.5"));
        assert!(!update_is_newer("1.0.0-alpha.5", "1.0.0-alpha.5-dev.222"));
        assert!(version_is_newer("1.0.0", "1.0.0-alpha.5-dev.1"));
        // Test channel (build.yml publish): release -> next test build -> next release,
        // and test build -> test build with run numbers over 9.
        assert!(update_is_newer("1.0.0-alpha.7", "1.0.0-alpha.8-dev.230"));
        assert!(update_is_newer("1.0.0-alpha.8-dev.230", "1.0.0-alpha.8"));
        assert!(update_is_newer("1.0.0-alpha.8-dev.9", "1.0.0-alpha.8-dev.10"));
        assert!(!update_is_newer("1.0.0-alpha.8-dev.10", "1.0.0-alpha.8-dev.9"));
        assert!(!update_is_newer("1.0.0-alpha.8", "1.0.0-alpha.8-dev.230"));
        assert!(update_is_newer("1.0.0-alpha.8", "1.0.0-alpha.9-dev.1"));
    }

    #[test]
    fn quiet_targets_are_appimage_and_nsis() {
        assert!(quiet_bundle(Some("appimage")));
        assert!(quiet_bundle(Some("nsis")));
        assert!(!quiet_bundle(Some("deb")));
        assert!(!quiet_bundle(Some("rpm")));
        assert!(!quiet_bundle(Some("msi")));
        assert!(!quiet_bundle(Some("other")));
        assert!(!quiet_bundle(None));
    }

    #[test]
    fn prefs_default_on() {
        assert!(parse_enabled(""));
        assert!(parse_enabled("not json"));
        assert!(parse_enabled("{}"));
        assert!(parse_enabled("{\"enabled\":true}"));
        assert!(!parse_enabled("{\"enabled\":false}"));
        assert!(parse_enabled(&"x".repeat(MAX_PREFS as usize + 1)));
    }

    #[test]
    fn status_copy_stays_quiet() {
        let (label, restart) = status_copy(true, "ready", Some("1.2.3"), true);
        assert_eq!(label.as_deref(), Some("Update 1.2.3 ready. Restart to install."));
        assert!(restart);
        let (label, restart) = status_copy(true, "available", Some("1.2.3"), false);
        assert_eq!(label.as_deref(), Some("Update 1.2.3 available"));
        assert!(!restart);
        let (label, _) = status_copy(true, "downloading", None, false);
        assert_eq!(label.as_deref(), Some("Downloading update"));
        let (label, restart) = status_copy(true, "installed", None, false);
        assert_eq!(
            label.as_deref(),
            Some("Update installed. It runs the next time you open the app.")
        );
        assert!(!restart);
        assert_eq!(status_copy(true, "idle", None, false).0, None);
        assert_eq!(status_copy(false, "ready", Some("1.2.3"), true).0, None);
        let (label, _) = status_copy(true, "ready", Some("https://nope"), true);
        assert_eq!(label.as_deref(), Some("Update ready. Restart to install."));
    }

    #[test]
    fn prerelease_pref_is_optional() {
        assert_eq!(parse_prerelease(""), None);
        assert_eq!(parse_prerelease("{\"enabled\":true}"), None);
        assert_eq!(parse_prerelease("{\"prerelease\":true}"), Some(true));
        assert_eq!(parse_prerelease("{\"prerelease\":false}"), Some(false));
        assert_eq!(parse_prerelease(&"x".repeat(MAX_PREFS as usize + 1)), None);
    }

    #[test]
    fn result_phases_keep_the_bar_quiet() {
        for phase in ["checking", "current", "none", "failed"] {
            assert_eq!(status_copy(true, phase, None, false).0, None);
            assert_eq!(view_of(true, phase, None, false).phase, phase);
        }
    }

    #[test]
    fn view_carries_no_signing_material() {
        let view = view_of(true, "ready", Some("1.2.3"), true);
        let json = serde_json::to_string(&view).unwrap();
        assert!(json.contains("1.2.3"));
        assert!(!json.contains("http"));
        assert!(!json.contains("signature"));
        assert!(!json.contains("pubkey"));
        assert!(!json.contains("package"));
        let off = view_of(false, "ready", Some("1.2.3"), true);
        assert!(!off.enabled);
        assert!(off.label.is_none());
        assert!(off.version.is_none());
    }

    #[test]
    fn package_store_rejects_oversize_and_roundtrips_version() {
        let dir = std::env::temp_dir().join(format!("gd-f006-updates-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = br#"{"version":"1.2.3","notes":"hi"}"#;
        assert!(store_package(&dir, manifest, b"bytes"));
        assert_eq!(saved_version(&dir).as_deref(), Some("1.2.3"));
        let oversized = vec![b'{'; MAX_MANIFEST as usize + 1];
        assert!(!store_package(&dir, &oversized, b"bytes"));
        assert_eq!(saved_version(&dir).as_deref(), Some("1.2.3"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(package_path(&dir)).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        assert!(!store_package(&dir, manifest, b""));
        assert!(!store_package(&dir, b"", b"bytes"));
        let huge = vec![0u8; 8];
        // The cap is far above 8 bytes; a manifest that fails version parsing
        // still must not be reported as a saved version.
        assert!(store_package(&dir, br#"{"version":"nope"}"#, &huge));
        assert!(saved_version(&dir).is_none());
        clear_package(&dir);
        assert!(saved_version(&dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
