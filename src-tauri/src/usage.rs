//! CLI account usage for the usage bar.
//!
//! `fetch_at` is the only function that reads the CLI auth file. It uses the
//! access token solely as the Authorization header on
//! `https://cli-chat-proxy.grok.com/v1/billing?format=credits`, then drops it.
//! The token is never logged, stored, returned, or copied into an error.
//! Expired tokens are not sent. This module does not refresh or sign in.

use serde::Serialize;
use serde_json::Value;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const BILLING_URL: &str = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const MAX_AUTH_BYTES: u64 = 256 * 1024;
const MAX_BODY: usize = 65_536;
const TTL: Duration = Duration::from_secs(5 * 60);
/// Even a forced refresh reuses a figure this fresh, so focus and click
/// bursts cannot start back-to-back network calls.
const FORCE_FLOOR: Duration = Duration::from_secs(30);
/// How long a non-figure ("unavailable", "not signed in") is reused without force.
const MISS_TTL: Duration = Duration::from_secs(15);

const STATE_OK: &str = "ok";
const STATE_UNAVAILABLE: &str = "unavailable";
const STATE_NOT_SIGNED_IN: &str = "not signed in";

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccountUsage {
    pub state: String,
    pub used: Option<f64>,
    pub limit: Option<f64>,
    pub remaining: Option<f64>,
    pub reset_at: Option<String>,
    /// Per-product shares of the same percentage. Empty when the API gave none.
    pub breakdown: Vec<ProductShare>,
    /// Why there is no figure, as a fixed word the UI turns into a line:
    /// "no-login", "expired", "rejected", "offline", "server", "bad-response".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

impl AccountUsage {
    fn because(mut self, reason: &'static str) -> Self {
        self.reason = Some(reason);
        self
    }
}

/// `product` is one of our fixed keys. For "other", `name` is the product's
/// wire name made readable ("GrokVoice" -> "Grok Voice"), and only when that
/// name is a short identifier; anything else stays nameless and pooled.
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct ProductShare {
    pub product: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub percent: f64,
}

struct RawHttp {
    status: u16,
    body: String,
}

enum Pick {
    Missing,
    Expired,
    Ready(String),
}

struct CacheSlot {
    at: Instant,
    value: AccountUsage,
}

static CACHE: std::sync::Mutex<Option<CacheSlot>> = std::sync::Mutex::new(None);

fn unavailable() -> AccountUsage {
    AccountUsage {
        state: STATE_UNAVAILABLE.into(),
        used: None,
        limit: None,
        remaining: None,
        reset_at: None,
        breakdown: Vec::new(),
        reason: None,
    }
}

fn not_signed_in() -> AccountUsage {
    AccountUsage {
        state: STATE_NOT_SIGNED_IN.into(),
        used: None,
        limit: None,
        remaining: None,
        reset_at: None,
        breakdown: Vec::new(),
        reason: None,
    }
}

fn with_numbers(used: f64, limit: Option<f64>, reset_at: Option<String>) -> AccountUsage {
    let remaining = limit.and_then(|cap| {
        if cap >= used && cap.is_finite() {
            Some(cap - used)
        } else {
            None
        }
    });
    AccountUsage {
        state: STATE_OK.into(),
        used: Some(used),
        limit,
        remaining,
        reset_at,
        breakdown: Vec::new(),
        reason: None,
    }
}

fn auth_path(home: Option<&Path>, grok_home: Option<&Path>) -> PathBuf {
    if let Some(grok_home) = grok_home {
        if grok_home.is_absolute() {
            return grok_home.join("auth.json");
        }
    }
    match home {
        Some(home) => home.join(".grok").join("auth.json"),
        None => PathBuf::from(".grok").join("auth.json"),
    }
}

pub fn auth_path_from_env() -> PathBuf {
    let grok_home = std::env::var_os("GROK_HOME").map(PathBuf::from);
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    auth_path(home.as_deref(), grok_home.as_deref())
}

fn token_ok(token: &str) -> bool {
    let n = token.len();
    if !(16..=8192).contains(&n) {
        return false;
    }
    token.bytes().all(|b| {
        b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-' | b'+' | b'/' | b'=' | b'~')
    })
}

fn is_leap(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

/// Days since 1970-01-01. Howard Hinnant's civil-from-days, inverted.
fn days_from_civil(mut year: i32, month: u32, day: u32) -> Option<i64> {
    if day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let month = month as i32;
    year -= i32::from(month <= 2);
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = (year - era * 400) as i64;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day as i32 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + i64::from(doy);
    Some(i64::from(era) * 146097 + doe - 719468)
}

fn parse_offset(bytes: &[u8]) -> Option<i64> {
    if bytes == b"Z" {
        return Some(0);
    }
    if bytes.len() != 6 || bytes[3] != b':' {
        return None;
    }
    let sign: i64 = match bytes[0] {
        b'+' => 1,
        b'-' => -1,
        _ => return None,
    };
    let hh: i64 = std::str::from_utf8(&bytes[1..3]).ok()?.parse().ok()?;
    let mm: i64 = std::str::from_utf8(&bytes[4..6]).ok()?.parse().ok()?;
    if !(0..=23).contains(&hh) || !(0..=59).contains(&mm) {
        return None;
    }
    Some(sign * (hh * 3600 + mm * 60))
}

fn parse_rfc3339(value: &str) -> Option<i64> {
    let bytes = value.as_bytes();
    if bytes.len() < 20 || !value.is_ascii() {
        return None;
    }
    if bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' || bytes[13] != b':' || bytes[16] != b':' {
        return None;
    }
    let year: i32 = std::str::from_utf8(&bytes[0..4]).ok()?.parse().ok()?;
    let month: u32 = std::str::from_utf8(&bytes[5..7]).ok()?.parse().ok()?;
    let day: u32 = std::str::from_utf8(&bytes[8..10]).ok()?.parse().ok()?;
    let hour: u32 = std::str::from_utf8(&bytes[11..13]).ok()?.parse().ok()?;
    let min: u32 = std::str::from_utf8(&bytes[14..16]).ok()?.parse().ok()?;
    let sec: u32 = std::str::from_utf8(&bytes[17..19]).ok()?.parse().ok()?;
    if hour > 23 || min > 59 || sec > 59 || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let mut i = 19;
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == start || i - start > 9 {
            return None;
        }
    }
    let off = parse_offset(&bytes[i..])?;
    let days = days_from_civil(year, month, day)?;
    let local = days * 86400 + i64::from(hour) * 3600 + i64::from(min) * 60 + i64::from(sec);
    Some(local - off)
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn legacy_scope(scope: &str) -> bool {
    scope == "https://accounts.x.ai/sign-in" || scope == "xai::api_key"
}

fn pick_login(value: &Value, now_unix: i64) -> Pick {
    let Some(root) = value.as_object() else {
        return Pick::Missing;
    };
    struct Cand<'a> {
        legacy: bool,
        sort: &'a str,
        token: &'a str,
    }
    let mut best: Option<Cand<'_>> = None;
    let mut saw_expired = false;
    for (scope, entry) in root {
        let Some(map) = entry.as_object() else {
            continue;
        };
        let Some(key) = map.get("key").and_then(|v| v.as_str()) else {
            continue;
        };
        if !token_ok(key) {
            continue;
        }
        if let Some(exp) = map.get("expires_at").and_then(|v| v.as_str()).and_then(parse_rfc3339) {
            if exp <= now_unix {
                saw_expired = true;
                continue;
            }
        }
        let legacy = legacy_scope(scope);
        let sort = map
            .get("expires_at")
            .and_then(|v| v.as_str())
            .or_else(|| map.get("create_time").and_then(|v| v.as_str()))
            .unwrap_or("");
        let replace = match &best {
            None => true,
            Some(cur) => (!legacy && cur.legacy) || (legacy == cur.legacy && sort > cur.sort),
        };
        if replace {
            best = Some(Cand { legacy, sort, token: key });
        }
    }
    match best {
        Some(c) => Pick::Ready(c.token.to_string()),
        None if saw_expired => Pick::Expired,
        None => Pick::Missing,
    }
}

fn loose_f64(value: &Value) -> Option<f64> {
    let n = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse().ok()?,
        Value::Object(map) => return map.get("val").and_then(loose_f64),
        _ => return None,
    };
    if n.is_finite() {
        Some(n)
    } else {
        None
    }
}

fn clean_reset(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() < 20 || trimmed.len() > 40 {
        return None;
    }
    if !trimmed.chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | ':' | 'T' | 'Z' | '+' | '.')) {
        return None;
    }
    parse_rfc3339(trimmed)?;
    Some(trimmed.to_string())
}

fn reset_from(config: &serde_json::Map<String, Value>) -> Option<String> {
    let from_period = config
        .get("currentPeriod")
        .and_then(|v| v.as_object())
        .and_then(|p| p.get("end"))
        .and_then(|v| v.as_str());
    let raw = from_period.or_else(|| config.get("billingPeriodEnd").and_then(|v| v.as_str()))?;
    clean_reset(raw)
}

const PRODUCTS: [(&str, &str); 4] = [
    ("GrokBuild", "build"),
    ("GrokChat", "chat"),
    ("GrokImagine", "imagine"),
    ("GrokAppBuilder", "appBuilder"),
];

/// At most this many unknown products get their own named share. The rest pool as "Other".
const MAX_NAMED_OTHER: usize = 3;

/// Our key for a wire product name. Exact names first, then the same names in
/// other spellings ("PRODUCT_GROK_CHAT", "grok-chat", "Chat").
fn product_key(name: &str) -> Option<&'static str> {
    if let Some((_, key)) = PRODUCTS.iter().find(|(wire, _)| *wire == name) {
        return Some(key);
    }
    let mut flat: String = name.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
    for prefix in ["product", "grok"] {
        if let Some(rest) = flat.strip_prefix(prefix) {
            flat = rest.to_string();
        }
    }
    match flat.as_str() {
        "build" | "buildcli" | "cli" | "code" => Some("build"),
        "chat" | "webchat" | "chatweb" => Some("chat"),
        "imagine" | "image" | "images" => Some("imagine"),
        "appbuilder" | "apps" => Some("appBuilder"),
        _ => None,
    }
}

/// "GrokVoice" -> "Grok Voice", "GROK_TASKS" -> "Grok Tasks". None for anything
/// that is not a short identifier, so free text from the response never reaches the UI.
fn readable_product(name: &str) -> Option<String> {
    let ok = (2..=40).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_alphabetic())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if !ok {
        return None;
    }
    let trimmed = name.strip_prefix("PRODUCT_").unwrap_or(name);
    let mut words: Vec<String> = Vec::new();
    for part in trimmed.split('_').filter(|p| !p.is_empty()) {
        let chars: Vec<char> = part.chars().collect();
        let mut word = String::new();
        for (i, c) in chars.iter().enumerate() {
            let split = i > 0
                && c.is_ascii_uppercase()
                && (chars[i - 1].is_ascii_lowercase() || chars.get(i + 1).is_some_and(|n| n.is_ascii_lowercase()) && chars[i - 1].is_ascii_uppercase());
            if split && !word.is_empty() {
                words.push(std::mem::take(&mut word));
            }
            word.push(*c);
        }
        if !word.is_empty() {
            words.push(word);
        }
    }
    let words: Vec<String> = words
        .into_iter()
        .map(|w| {
            if w.len() > 1 && w.chars().all(|c| c.is_ascii_uppercase()) && w.len() > 3 {
                let mut out = w[..1].to_string();
                out.push_str(&w[1..].to_ascii_lowercase());
                out
            } else {
                w
            }
        })
        .collect();
    let text = words.join(" ");
    if text.is_empty() || text.len() > 48 {
        None
    } else {
        Some(text)
    }
}

/// `config.productUsage` as shares of `total`. All or nothing: a malformed entry,
/// or shares that do not add up to the total (within 1 point), drop the whole
/// breakdown. An entry without a percent is skipped (proto3 omits zero), and the
/// sum check still has to pass. Known products are matched in any spelling;
/// up to three unknown ones keep a readable name, the rest pool as "Other".
fn breakdown_from(config: &serde_json::Map<String, Value>, total: f64) -> Vec<ProductShare> {
    let Some(entries) = config.get("productUsage").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut known = [0.0_f64; PRODUCTS.len()];
    let mut named: Vec<(String, f64)> = Vec::new();
    let mut pooled = 0.0_f64;
    for entry in entries {
        let Some(name) = entry.get("product").and_then(Value::as_str) else {
            return Vec::new();
        };
        let Some(raw) = entry.get("usagePercent") else {
            continue;
        };
        let Some(percent) = loose_f64(raw).filter(|p| (0.0..=100.0).contains(p)) else {
            return Vec::new();
        };
        if let Some(key) = product_key(name) {
            let slot = PRODUCTS.iter().position(|(_, k)| *k == key).unwrap_or(0);
            known[slot] += percent;
        } else if let Some(label) = readable_product(name) {
            match named.iter_mut().find(|(l, _)| *l == label) {
                Some(hit) => hit.1 += percent,
                None => named.push((label, percent)),
            }
        } else {
            pooled += percent;
        }
    }
    let sum = known.iter().sum::<f64>() + named.iter().map(|(_, p)| p).sum::<f64>() + pooled;
    if (sum - total).abs() > 1.0 {
        return Vec::new();
    }
    named.retain(|(_, p)| *p > 0.0);
    named.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    while named.len() > MAX_NAMED_OTHER {
        if let Some((_, p)) = named.pop() {
            pooled += p;
        }
    }
    let mut out: Vec<ProductShare> = PRODUCTS
        .iter()
        .map(|(_, key)| *key)
        .zip(known)
        .filter(|(_, percent)| *percent > 0.0)
        .map(|(product, percent)| ProductShare { product, name: None, percent })
        .collect();
    out.extend(named.into_iter().map(|(label, percent)| ProductShare { product: "other", name: Some(label), percent }));
    if pooled > 0.0 {
        out.push(ProductShare { product: "other", name: None, percent: pooled });
    }
    out
}

/// Pull used / limit / reset out of a billing body. Anything else is dropped.
pub fn parse_billing_body(body: &str) -> AccountUsage {
    if body.len() > MAX_BODY {
        return unavailable();
    }
    let value: Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => return unavailable(),
    };
    if matches!(value.get("config"), Some(Value::Null)) {
        return unavailable();
    }
    let config_val = match value.get("config") {
        Some(other) => other,
        None => &value,
    };
    let Some(config) = config_val.as_object() else {
        return unavailable();
    };
    let reset = reset_from(config);
    // Proto JSON omits a zero percentage, as right after the weekly rollover. A
    // typed period makes that unambiguous (the grok CLI shows 0% too).
    let typed_period = config
        .get("currentPeriod")
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str)
        .is_some_and(|kind| kind.ends_with("_WEEKLY") || kind.ends_with("_MONTHLY"));
    let percent = match config.get("creditUsagePercent") {
        None if typed_period => Some(0.0),
        raw => raw.and_then(loose_f64),
    };
    if let Some(pct) = percent {
        if !(0.0..=100.0).contains(&pct) {
            return unavailable();
        }
        let mut usage = with_numbers(pct, Some(100.0), reset);
        usage.breakdown = breakdown_from(config, pct);
        return usage;
    }
    let spent = config.get("onDemandUsed").and_then(loose_f64);
    let cap = config.get("onDemandCap").and_then(loose_f64);
    if let (Some(used), Some(limit)) = (spent, cap) {
        if used >= 0.0 && limit > 0.0 {
            return with_numbers(used, Some(limit), reset);
        }
    }
    let used = config.get("used").and_then(loose_f64);
    let limit = config.get("monthlyLimit").and_then(loose_f64);
    if let (Some(used), Some(limit)) = (used, limit) {
        if used >= 0.0 && limit > 0.0 {
            return with_numbers(used, Some(limit), reset);
        }
    }
    unavailable()
}

fn interpret(http: RawHttp) -> AccountUsage {
    match http.status {
        200 => {
            let usage = parse_billing_body(&http.body);
            if usage.state == STATE_OK {
                usage
            } else {
                usage.because("bad-response")
            }
        }
        401 | 403 => not_signed_in().because("rejected"),
        0 => unavailable().because("offline"),
        _ => unavailable().because("server"),
    }
}

/// Read the CLI auth file and call `transport` with the access token.
/// `transport` must put that string only in an Authorization header.
fn fetch_at(path: &Path, now_unix: i64, transport: &dyn Fn(&str) -> RawHttp) -> AccountUsage {
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(_) => return not_signed_in().because("no-login"),
    };
    if !meta.is_file() {
        return not_signed_in().because("no-login");
    }
    if meta.len() > MAX_AUTH_BYTES {
        return unavailable();
    }
    let bytes = match std::fs::read(path) {
        Ok(b) if b.len() as u64 <= MAX_AUTH_BYTES => b,
        Ok(_) => return unavailable(),
        Err(_) => return not_signed_in(),
    };
    let value: Value = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => return not_signed_in(),
    };
    let token = match pick_login(&value, now_unix) {
        Pick::Ready(token) => token,
        Pick::Expired => return unavailable().because("expired"),
        Pick::Missing => return not_signed_in().because("no-login"),
    };
    drop(value);
    drop(bytes);
    let http = transport(&token);
    drop(token);
    interpret(http)
}

pub fn fetch_cli_account_usage(path: &Path) -> AccountUsage {
    fetch_at(path, now_unix(), &curl_transport)
}

fn curl_args() -> [&'static str; 16] {
    [
        "-q",
        "--silent",
        "--show-error",
        "--max-time",
        "8",
        "--connect-timeout",
        "5",
        "--proto",
        "=https",
        "--tlsv1.2",
        "--noproxy",
        "*",
        "--config",
        "-",
        "--write-out",
        "\n%{http_code}",
    ]
}

fn curl_transport(token: &str) -> RawHttp {
    let mut cmd = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
    cmd.args(curl_args())
        .arg(BILLING_URL)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: curl.exe is a console program, so without this
        // Windows opens (and flashes) a console window for every fetch.
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(_) => return RawHttp { status: 0, body: String::new() },
    };
    // The token exists only in this header block, which is written to curl's
    // stdin and then cleared. It is not an argument and not an env var.
    let mut header = format!(
        "header = \"Authorization: Bearer {token}\"\nheader = \"X-XAI-Token-Auth: xai-grok-cli\"\nheader = \"Accept: application/json\"\n"
    );
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(header.as_bytes());
    }
    header.clear();
    let mut stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return RawHttp { status: 0, body: String::new() };
        }
    };
    let read = read_capped(&mut stdout, MAX_BODY);
    drop(stdout);
    match read {
        Ok(bytes) => {
            let _ = child.wait();
            parse_curl_stdout(&bytes)
        }
        Err(()) => {
            let _ = child.kill();
            let _ = child.wait();
            RawHttp { status: 0, body: String::new() }
        }
    }
}

fn read_capped(reader: &mut impl Read, cap: usize) -> Result<Vec<u8>, ()> {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 4096];
    loop {
        let n = reader.read(&mut tmp).map_err(|_| ())?;
        if n == 0 {
            return Ok(buf);
        }
        if buf.len().saturating_add(n) > cap {
            return Err(());
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

fn parse_curl_stdout(bytes: &[u8]) -> RawHttp {
    let text = String::from_utf8_lossy(bytes);
    let (body, code) = match text.rsplit_once('\n') {
        Some((body, code)) => (body, code.trim()),
        None => ("", text.trim()),
    };
    let status = code.parse().unwrap_or(0);
    RawHttp { status, body: body.to_string() }
}

fn consider_cache(stored_at: Option<Instant>, value: Option<&AccountUsage>, force: bool, now: Instant, ttl: Duration) -> Option<AccountUsage> {
    // A forced refresh only reuses a fresh good figure. "Not signed in" and
    // "unavailable" retry at once, so "run grok login, then click" works.
    let good = value.is_some_and(|v| v.state == STATE_OK);
    let ttl = match (force, good) {
        (false, true) => ttl,
        // A failed fetch (bad Wi-Fi at launch, curl timeout) is retried soon,
        // instead of holding "unavailable" for the full five minutes.
        (false, false) => ttl.min(MISS_TTL),
        (true, true) => ttl.min(FORCE_FLOOR),
        (true, false) => return None,
    };
    let at = stored_at?;
    let value = value?;
    if now.saturating_duration_since(at) < ttl {
        Some(value.clone())
    } else {
        None
    }
}

fn cached(force: bool) -> Option<AccountUsage> {
    let guard = CACHE.lock().unwrap_or_else(|p| p.into_inner());
    let slot = guard.as_ref()?;
    consider_cache(Some(slot.at), Some(&slot.value), force, Instant::now(), TTL)
}

fn store_cache(value: &AccountUsage) {
    if let Ok(mut guard) = CACHE.lock() {
        *guard = Some(CacheSlot { at: Instant::now(), value: value.clone() });
    }
}

fn limit_exhausted(usage: &AccountUsage) -> bool {
    if usage.state != STATE_OK {
        return false;
    }
    if let Some(remaining) = usage.remaining {
        if remaining <= 0.0 {
            return true;
        }
    }
    matches!((usage.used, usage.limit), (Some(used), Some(limit)) if limit > 0.0 && used >= limit)
}

/// The figure the usage bar already loaded. This does not read a credential file or the network.
pub fn cached_limit_exhausted() -> bool {
    let guard = CACHE.lock().unwrap_or_else(|poison| poison.into_inner());
    guard.as_ref().is_some_and(|slot| limit_exhausted(&slot.value))
}

/// Async so Tauri runs it off the main thread: the fetch waits on curl for up
/// to 8 seconds, and a sync command would freeze every window meanwhile.
#[tauri::command]
pub async fn account_usage(force: bool) -> AccountUsage {
    tauri::async_runtime::spawn_blocking(move || account_usage_blocking(force))
        .await
        .unwrap_or_else(|_| unavailable())
}

/// Name and email from the CLI login, for the sidebar account row. No token,
/// ids or other fields are read out, and nothing touches the network.
#[derive(Clone, Debug, Serialize, PartialEq, Default)]
pub struct AccountIdentity {
    pub name: Option<String>,
    pub email: Option<String>,
}

fn clean_name(raw: Option<&str>) -> Option<String> {
    let text: String = raw?.chars().filter(|c| !c.is_control()).collect::<String>();
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return None;
    }
    Some(text.chars().take(60).collect())
}

fn clean_email(raw: Option<&str>) -> Option<String> {
    let text = raw?.trim();
    let ok = (3..=120).contains(&text.len())
        && text.matches('@').count() == 1
        && !text.starts_with('@')
        && !text.ends_with('@')
        && text.chars().all(|c| c.is_ascii_alphanumeric() || "@._+-".contains(c));
    ok.then(|| text.to_string())
}

/// The same login entry the usage fetch would pick, expired or not: a name
/// does not expire with the token.
fn identity_from(value: &Value) -> AccountIdentity {
    let Some(root) = value.as_object() else {
        return AccountIdentity::default();
    };
    let mut best: Option<(bool, &str, &serde_json::Map<String, Value>)> = None;
    for (scope, entry) in root {
        let Some(map) = entry.as_object() else {
            continue;
        };
        if !map.get("key").and_then(Value::as_str).is_some_and(token_ok) {
            continue;
        }
        let legacy = legacy_scope(scope);
        let sort = map
            .get("expires_at")
            .and_then(Value::as_str)
            .or_else(|| map.get("create_time").and_then(Value::as_str))
            .unwrap_or("");
        let replace = match &best {
            None => true,
            Some((cur_legacy, cur_sort, _)) => (!legacy && *cur_legacy) || (legacy == *cur_legacy && sort > *cur_sort),
        };
        if replace {
            best = Some((legacy, sort, map));
        }
    }
    let Some((_, _, map)) = best else {
        return AccountIdentity::default();
    };
    let field = |key: &str| map.get(key).and_then(Value::as_str);
    let first = clean_name(field("first_name"));
    let last = clean_name(field("last_name"));
    let name = match (first, last) {
        (Some(f), Some(l)) => clean_name(Some(&format!("{f} {l}"))),
        (Some(f), None) => Some(f),
        (None, Some(l)) => Some(l),
        (None, None) => clean_name(field("name")),
    };
    AccountIdentity { name, email: clean_email(field("email")) }
}

fn read_identity(path: &Path) -> AccountIdentity {
    let Ok(meta) = std::fs::metadata(path) else {
        return AccountIdentity::default();
    };
    if !meta.is_file() || meta.len() > MAX_AUTH_BYTES {
        return AccountIdentity::default();
    }
    let Ok(bytes) = std::fs::read(path) else {
        return AccountIdentity::default();
    };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(value) => identity_from(&value),
        Err(_) => AccountIdentity::default(),
    }
}

/// Async for the same reason as `account_usage`: no file read on the main thread.
#[tauri::command]
pub async fn account_identity() -> AccountIdentity {
    tauri::async_runtime::spawn_blocking(|| read_identity(&auth_path_from_env()))
        .await
        .unwrap_or_default()
}

/// One fetch at a time. A caller that waited on the lock finds the figure the
/// previous caller just stored instead of starting a second curl.
static FETCH: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn account_usage_blocking(force: bool) -> AccountUsage {
    if let Some(hit) = cached(force) {
        return hit;
    }
    let _one = FETCH.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(hit) = cached(force) {
        return hit;
    }
    let value = fetch_cli_account_usage(&auth_path_from_env());
    store_cache(&value);
    value
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    const SECRET: &str = "fake-token-SENTINEL-do-not-leak";

    fn assert_omits(text: &str) {
        if text.contains(SECRET) {
            panic!("error path contained the token");
        }
    }

    fn render(usage: &AccountUsage) -> String {
        serde_json::to_string(usage).unwrap()
    }

    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    fn write_auth(body: &str) -> Tmp {
        static N: AtomicU64 = AtomicU64::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("gd-f003-auth-{}-{n}.json", std::process::id()));
        std::fs::write(&path, body).unwrap();
        Tmp(path)
    }

    #[test]
    fn missing_figures_carry_a_reason() {
        assert_eq!(interpret(RawHttp { status: 0, body: String::new() }).reason, Some("offline"));
        assert_eq!(interpret(RawHttp { status: 503, body: String::new() }).reason, Some("server"));
        let rejected = interpret(RawHttp { status: 401, body: String::new() });
        assert_eq!((rejected.state.as_str(), rejected.reason), ("not signed in", Some("rejected")));
        assert_eq!(interpret(RawHttp { status: 200, body: "{}".into() }).reason, Some("bad-response"));
        assert_eq!(interpret(RawHttp { status: 200, body: r#"{"config":{"creditUsagePercent":12}}"#.into() }).reason, None);
        let missing = fetch_at(Path::new("/nonexistent/gd/auth.json"), 1_700_000_000, &|_| panic!("no file, no call"));
        assert_eq!(missing.reason, Some("no-login"));
    }

    #[test]
    fn epoch_and_offset_parse() {
        assert_eq!(parse_rfc3339("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_rfc3339("2026-12-08T00:00:00Z"), Some(1_796_688_000));
        assert_eq!(parse_rfc3339("2026-12-08T00:00:00-05:00"), Some(1_796_688_000 + 5 * 3600));
        assert_eq!(parse_rfc3339("2026-12-08T00:00:00.5Z"), Some(1_796_688_000));
        assert_eq!(parse_rfc3339("not-a-date"), None);
        assert_eq!(parse_rfc3339("2026-02-31T00:00:00Z"), None);
    }

    #[test]
    fn curl_argv_has_no_header_and_only_the_billing_host() {
        let args = curl_args();
        let joined = args.join(" ");
        assert!(!joined.to_ascii_lowercase().contains("authorization"));
        assert!(!joined.to_ascii_lowercase().contains("bearer"));
        assert!(!joined.contains(SECRET));
        assert_eq!(BILLING_URL, "https://cli-chat-proxy.grok.com/v1/billing?format=credits");
        assert!(args.contains(&"--noproxy"));
        assert!(args.contains(&"-q"));
    }

    #[test]
    fn auth_path_prefers_absolute_grok_home() {
        // A leading slash is absolute on Unix and not on Windows. Use a path
        // this platform treats as absolute, and compare with joins so separators match.
        let home = PathBuf::from(if cfg!(windows) { r"C:\Users\person" } else { "/home/person" });
        let grok = PathBuf::from(if cfg!(windows) { r"D:\grok-home" } else { "/var/grok-home" });
        assert!(home.is_absolute());
        assert!(grok.is_absolute());
        assert_eq!(auth_path(Some(&home), Some(&grok)), grok.join("auth.json"));
        assert_eq!(
            auth_path(Some(&home), Some(Path::new("relative"))),
            home.join(".grok").join("auth.json")
        );
        assert_eq!(auth_path(None, None), Path::new(".grok").join("auth.json"));
    }

    #[test]
    fn percent_is_a_real_figure_and_a_missing_percent_is_not_zero() {
        let usage = parse_billing_body(
            r#"{"config":{"creditUsagePercent":37.5,"onDemandUsed":{"val":9},"onDemandCap":{"val":10},"currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2026-12-08T00:00:00Z"},"note":"fake-token-SENTINEL-do-not-leak"}}"#,
        );
        assert_eq!(usage.state, "ok");
        assert_eq!(usage.used, Some(37.5));
        assert_eq!(usage.limit, Some(100.0));
        assert_eq!(usage.remaining, Some(62.5));
        assert_eq!(usage.reset_at.as_deref(), Some("2026-12-08T00:00:00Z"));
        assert_omits(&render(&usage));

        let zero = parse_billing_body(r#"{"config":{"creditUsagePercent":0,"currentPeriod":{"end":"2026-12-08T00:00:00Z"}}}"#);
        assert_eq!(zero.state, "ok");
        assert_eq!(zero.used, Some(0.0));

        let missing = parse_billing_body(r#"{"config":{"currentPeriod":{"end":"2026-12-08T00:00:00Z"}}}"#);
        assert_eq!(missing.state, "unavailable");
        assert_eq!(missing.used, None);
        assert_eq!(parse_billing_body(r#"{"config":null}"#).state, "unavailable");
        assert_eq!(parse_billing_body("not json").state, "unavailable");
        assert_eq!(parse_billing_body(&format!(r#"{{"error":"{SECRET}"}}"#)).state, "unavailable");
        assert_omits(&render(&parse_billing_body(&format!(r#"{{"error":"{SECRET}"}}"#))));
    }

    /// #375: proto JSON omits a zero percentage right after the weekly rollover.
    #[test]
    fn an_omitted_percent_in_a_typed_period_is_zero() {
        let body = r#"{"config":{"currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2027-01-08T01:04:02Z"},"onDemandUsed":{"val":2},"onDemandCap":{"val":10}}}"#;
        let usage = parse_billing_body(body);
        assert_eq!((usage.state.as_str(), usage.used, usage.limit), ("ok", Some(0.0), Some(100.0)));
        assert_eq!(usage.reset_at.as_deref(), Some("2027-01-08T01:04:02Z"));
        for doubtful in [
            r#"{"config":{"currentPeriod":{"type":"USAGE_PERIOD_TYPE_UNSPECIFIED"}}}"#,
            r#"{"config":{"creditUsagePercent":"x","currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY"}}}"#,
        ] {
            assert_eq!(parse_billing_body(doubtful).used, None, "{doubtful}");
        }
    }

    fn shares(body: &str) -> Vec<(&'static str, f64)> {
        parse_billing_body(body).breakdown.iter().map(|s| (s.product, s.percent)).collect()
    }

    fn named(body: &str) -> Vec<(&'static str, Option<String>, f64)> {
        parse_billing_body(body).breakdown.into_iter().map(|s| (s.product, s.name, s.percent)).collect()
    }

    #[test]
    fn identity_is_name_and_email_only() {
        let body = format!(
            r#"{{"https://auth.x.ai::client":{{"key":"{SECRET}","expires_at":"2000-01-01T00:00:00Z","first_name":"Ada\u0007","last_name":" Lovelace ","email":"ada@example.com","user_id":"u-123"}}}}"#
        );
        let value: Value = serde_json::from_str(&body).unwrap();
        let who = identity_from(&value);
        assert_eq!(who.name.as_deref(), Some("Ada Lovelace"));
        assert_eq!(who.email.as_deref(), Some("ada@example.com"));
        let text = serde_json::to_string(&who).unwrap();
        assert!(!text.contains(SECRET) && !text.contains("u-123"));
        assert_eq!(clean_email(Some("not an email")), None);
        assert_eq!(identity_from(&serde_json::json!({})), AccountIdentity::default());
    }

    #[test]
    fn unknown_products_keep_a_readable_name() {
        let body = r#"{"config":{"creditUsagePercent":100,"productUsage":[{"product":"GrokBuild","usagePercent":41},{"product":"GrokVoiceMode","usagePercent":50},{"product":"PRODUCT_GROK_TASKS","usagePercent":9}]}}"#;
        assert_eq!(
            named(body),
            [
                ("build", None, 41.0),
                ("other", Some("Grok Voice Mode".to_string()), 50.0),
                ("other", Some("Grok Tasks".to_string()), 9.0),
            ]
        );
    }

    #[test]
    fn known_products_match_in_other_spellings() {
        let body = r#"{"config":{"creditUsagePercent":10,"productUsage":[{"product":"PRODUCT_GROK_CHAT","usagePercent":4},{"product":"grok-imagine","usagePercent":3},{"product":"Chat","usagePercent":3}]}}"#;
        assert_eq!(shares(body), [("chat", 7.0), ("imagine", 3.0)]);
    }

    #[test]
    fn many_unknown_products_pool_after_three() {
        let body = r#"{"config":{"creditUsagePercent":10,"productUsage":[{"product":"Aa","usagePercent":4},{"product":"Bb","usagePercent":3},{"product":"Cc","usagePercent":2},{"product":"Dd","usagePercent":1}]}}"#;
        let got = named(body);
        assert_eq!(got.len(), 4);
        assert_eq!(got[3], ("other", None, 1.0));
        assert_eq!(readable_product("has space"), None);
        assert_eq!(readable_product(&"A".repeat(41)), None);
        assert_eq!(readable_product("GrokAPI").as_deref(), Some("Grok API"));
    }

    #[test]
    fn product_breakdown_is_keyed_and_ordered() {
        let body = r#"{"config":{"creditUsagePercent":10,"productUsage":[{"product":"GrokChat","usagePercent":3},{"product":"fake-token-SENTINEL-do-not-leak","usagePercent":1},{"product":"GrokBuild","usagePercent":6},{"product":"GrokImagine"}]}}"#;
        assert_eq!(shares(body), [("build", 6.0), ("chat", 3.0), ("other", 1.0)]);
        assert_omits(&render(&parse_billing_body(body)));
    }

    #[test]
    fn doubtful_breakdowns_are_dropped_but_the_total_stays() {
        for products in [
            r#"null"#,
            r#"{}"#,
            r#"[]"#,
            r#"[{"product":"GrokBuild","usagePercent":2}]"#,
            r#"[{"product":"GrokBuild","usagePercent":10},{"usagePercent":1}]"#,
            r#"[{"product":"GrokBuild","usagePercent":"x"}]"#,
            r#"[{"product":"GrokBuild","usagePercent":-1},{"product":"GrokChat","usagePercent":11}]"#,
        ] {
            let body = format!(r#"{{"config":{{"creditUsagePercent":10,"productUsage":{products}}}}}"#);
            let usage = parse_billing_body(&body);
            assert_eq!(usage.used, Some(10.0), "{products}");
            assert!(usage.breakdown.is_empty(), "{products}");
        }
    }

    #[test]
    fn on_demand_and_monthly_fallbacks_need_both_numbers() {
        let usage = parse_billing_body(
            r#"{"config":{"onDemandUsed":{"val":2},"onDemandCap":{"val":10},"billingPeriodEnd":"2026-12-08T00:00:00Z"}}"#,
        );
        assert_eq!(usage.used, Some(2.0));
        assert_eq!(usage.limit, Some(10.0));
        assert_eq!(usage.remaining, Some(8.0));

        let monthly = parse_billing_body(r#"{"config":{"used":{"val":4},"monthlyLimit":{"val":20}}}"#);
        assert_eq!(monthly.used, Some(4.0));
        assert_eq!(monthly.limit, Some(20.0));

        assert_eq!(
            parse_billing_body(r#"{"config":{"onDemandUsed":{"val":2},"onDemandCap":{"val":0}}}"#).state,
            "unavailable"
        );
        assert_eq!(parse_billing_body(r#"{"config":{"creditUsagePercent":140}}"#).state, "unavailable");
    }

    #[test]
    fn public_json_is_only_the_parsed_numbers() {
        let usage = parse_billing_body(r#"{"config":{"creditUsagePercent":10,"currentPeriod":{"end":"2026-12-08T00:00:00Z"}}}"#);
        let value = serde_json::to_value(&usage).unwrap();
        let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["breakdown", "limit", "remaining", "resetAt", "state", "used"]);
    }

    #[test]
    fn error_paths_do_not_contain_the_token() {
        let missing = fetch_at(Path::new("/tmp/gd-f003-no-such-auth.json"), 1_700_000_000, &|token| {
            let _ = token;
            panic!("missing file must not call transport");
        });
        assert_eq!(missing.state, "not signed in");
        assert_omits(&render(&missing));

        let bad = write_auth(&format!("not-json {SECRET}"));
        let parsed = fetch_at(&bad.0, 1_700_000_000, &|_| panic!("bad json must not call transport"));
        assert_eq!(parsed.state, "not signed in");
        assert_omits(&render(&parsed));

        let expired = write_auth(&format!(
            r#"{{"https://auth.x.ai::client":{{"key":"{SECRET}","expires_at":"2020-01-01T00:00:00Z"}}}}"#
        ));
        let expired_usage = fetch_at(&expired.0, 1_796_688_000, &|_| panic!("expired token must not be sent"));
        assert_eq!(expired_usage.state, "unavailable");
        assert_eq!(expired_usage.reason, Some("expired"));
        assert_omits(&render(&expired_usage));

        let newline = write_auth(&format!(
            r#"{{"https://auth.x.ai::client":{{"key":"{SECRET}\ninjected"}}}}"#
        ));
        let rejected = fetch_at(&newline.0, 1_700_000_000, &|_| panic!("unsafe token must not be sent"));
        assert_eq!(rejected.state, "not signed in");
        assert_omits(&render(&rejected));

        let live = write_auth(&format!(
            r#"{{"https://accounts.x.ai/sign-in":{{"key":"stale-token-BBBBBBBBBB","expires_at":"2099-01-01T00:00:00Z"}},"https://auth.x.ai::client":{{"key":"{SECRET}","auth_mode":"oidc","expires_at":"2099-06-01T00:00:00Z","email":"person@example.com"}}}}"#
        ));
        let saw = std::cell::Cell::new(false);
        let http = fetch_at(&live.0, 1_796_688_000, &|token| {
            saw.set(token == SECRET);
            RawHttp { status: 401, body: format!("unauthorized {SECRET}") }
        });
        assert!(saw.get());
        assert_eq!(http.state, "not signed in");
        assert_omits(&render(&http));

        let echoed = fetch_at(&live.0, 1_796_688_000, &|_| RawHttp {
            status: 200,
            body: format!(
                r#"{{"config":{{"creditUsagePercent":12,"email":"person@example.com","echo":"{SECRET}","currentPeriod":{{"end":"2026-12-08T00:00:00Z"}}}}}}"#
            ),
        });
        assert_eq!(echoed.used, Some(12.0));
        assert_omits(&render(&echoed));
        if render(&echoed).contains("person@example.com") {
            panic!("usage result contained an account field");
        }

        let failed = fetch_at(&live.0, 1_796_688_000, &|_| RawHttp {
            status: 500,
            body: SECRET.into(),
        });
        assert_eq!(failed.state, "unavailable");
        assert_eq!(failed.used, None);
        assert_omits(&render(&failed));

        let garbage = fetch_at(&live.0, 1_796_688_000, &|_| RawHttp {
            status: 200,
            body: SECRET.into(),
        });
        assert_eq!(garbage.state, "unavailable");
        assert_omits(&render(&garbage));
    }

    #[test]
    fn a_miss_is_only_reused_briefly() {
        let at = Instant::now();
        let miss = unavailable();
        assert!(consider_cache(Some(at), Some(&miss), false, at + Duration::from_secs(14), TTL).is_some());
        assert!(consider_cache(Some(at), Some(&miss), false, at + Duration::from_secs(16), TTL).is_none());
    }

    #[test]
    fn cache_lasts_about_five_minutes_unless_forced() {
        let sample = with_numbers(1.0, Some(100.0), None);
        let at = Instant::now();
        assert!(consider_cache(Some(at), Some(&sample), false, at + Duration::from_secs(299), TTL).is_some());
        assert!(consider_cache(Some(at), Some(&sample), false, at + Duration::from_secs(301), TTL).is_none());
        assert!(consider_cache(Some(at), Some(&sample), true, at + Duration::from_secs(31), TTL).is_none());
    }

    #[test]
    fn forced_refresh_reuses_a_figure_under_thirty_seconds_old() {
        let sample = with_numbers(1.0, Some(100.0), None);
        let at = Instant::now();
        assert!(consider_cache(Some(at), Some(&sample), true, at, TTL).is_some());
        assert!(consider_cache(Some(at), Some(&sample), true, at + Duration::from_secs(29), TTL).is_some());
        let missing = not_signed_in();
        assert!(consider_cache(Some(at), Some(&missing), true, at, TTL).is_none());
    }

    /// Manual check against the CLI login on this machine. Not part of CI.
    #[test]
    #[ignore]
    fn live_account_usage_stays_generic() {
        let usage = fetch_cli_account_usage(&auth_path_from_env());
        let text = serde_json::to_string(&usage).unwrap();
        if text.to_ascii_lowercase().contains("bearer") || text.contains("eyJ") {
            panic!("live usage result contained a token");
        }
        assert!(matches!(usage.state.as_str(), "ok" | "unavailable" | "not signed in"));
        if usage.state == "ok" {
            assert!(usage.used.is_some());
        }
        eprintln!("state={}", usage.state);
        eprintln!("has_used={}", usage.used.is_some());
        eprintln!("has_reset={}", usage.reset_at.is_some());
    }

    #[test]
    fn curl_stdout_split_keeps_status_out_of_the_body() {
        let http = parse_curl_stdout(b"{\"config\":{\"creditUsagePercent\":3}}\n200");
        assert_eq!(http.status, 200);
        assert_eq!(parse_billing_body(&http.body).used, Some(3.0));
        let failed = parse_curl_stdout(b"\n000");
        assert_eq!(failed.status, 0);
        assert!(failed.body.is_empty());
    }

    #[test]
    fn cached_limit_reads_the_bar_figure_only() {
        let previous = CACHE.lock().unwrap_or_else(|p| p.into_inner()).take();
        store_cache(&with_numbers(100.0, Some(100.0), None));
        assert!(cached_limit_exhausted());
        store_cache(&with_numbers(101.0, Some(100.0), None));
        assert!(cached_limit_exhausted());
        store_cache(&with_numbers(1.0, Some(100.0), None));
        assert!(!cached_limit_exhausted());
        store_cache(&unavailable());
        assert!(!cached_limit_exhausted());
        *CACHE.lock().unwrap_or_else(|p| p.into_inner()) = previous;
    }
}
