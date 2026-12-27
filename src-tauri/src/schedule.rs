//! Local schedules.
//!
//! One timer sleeps until the next due slot. A due run is handed to the ui
//! webview, which starts a normal Terminal session. This module does not read
//! the CLI credential file, does not open a network connection, does not log
//! prompts, and does not add an auto-approve flag.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

use crate::usage;

const UI: &str = "ui";
pub const FILE_NAME: &str = "schedules.json";
const MAX_BYTES: usize = 64 * 1024;
const MAX_SCHEDULES: usize = 20;
const MAX_NAME: usize = 60;
const MAX_PROMPT: usize = 2000;
const MISS_MS: i64 = 6 * 60 * 60 * 1000;
const PENDING_WAIT: Duration = Duration::from_secs(90);
const MANUAL_SLOT: i64 = -1;

const NOTE_IGNORED: &str = "Schedules file was ignored.";
const NOTE_SKIPPED: &str = "A schedule was skipped.";

struct Civil {
    year: i32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
    ms: u32,
    #[allow(dead_code)]
    weekday: u32,
}

trait Zone {
    fn local(&self, utc_ms: i64) -> Civil;
    fn utc(&self, year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64;
}

#[cfg(test)]
struct FixedZone {
    offset_ms: i64,
}

#[cfg(test)]
struct DstZone {
    standard: i64,
    daylight: i64,
    spring: i64,
    fall: i64,
}

struct SystemZone;

#[derive(Clone, PartialEq)]
enum When {
    Every { minutes: u32 },
    Daily { hour: u32, minute: u32 },
    Weekly { weekdays: Vec<u32>, hour: u32, minute: u32 },
}

#[derive(Clone)]
struct LastResult {
    status: String,
    detail: String,
    at: i64,
}

#[derive(Clone)]
struct Schedule {
    id: String,
    name: String,
    prompt: String,
    cwd: String,
    enabled: bool,
    when: When,
    last_slot: Option<i64>,
    last_result: Option<LastResult>,
}

struct Store {
    paused: bool,
    schedules: Vec<Schedule>,
}

struct Pending {
    id: String,
    slot: i64,
    started: Instant,
}

struct Inner {
    store: Store,
    home: Option<PathBuf>,
    path: PathBuf,
    note: String,
    armed: bool,
    stop: bool,
    pending: Option<Pending>,
    manual: Vec<String>,
    wait: Option<Duration>,
}

enum Action {
    Refresh,
    Fire(FireBody),
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FireBody {
    id: String,
    slot: i64,
    manual: bool,
    name: String,
    prompt: String,
    cwd: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultPayload {
    status: String,
    detail: String,
    at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulePayload {
    id: String,
    name: String,
    prompt: String,
    cwd: String,
    enabled: bool,
    when: Value,
    next_run: Option<i64>,
    last_result: Option<ResultPayload>,
}

#[derive(Serialize)]
pub struct Payload {
    paused: bool,
    note: String,
    schedules: Vec<SchedulePayload>,
}

struct Shared {
    mu: Mutex<Inner>,
    cv: Condvar,
}

pub struct Scheduler {
    shared: Arc<Shared>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

enum Decision {
    Fire { slot: i64 },
    Skip { slot: i64 },
    Wait {
        #[allow(dead_code)]
        next: i64,
    },
    Off,
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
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

fn days_from_civil(mut year: i32, month: u32, day: u32) -> Option<i64> {
    if day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let month_i = month as i32;
    year -= i32::from(month_i <= 2);
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = (year - era * 400) as i64;
    let mp = if month_i > 2 { month_i - 3 } else { month_i + 9 };
    let doy = (153 * mp + 2) / 5 + day as i32 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + i64::from(doy);
    Some(i64::from(era) * 146097 + doe - 719468)
}

fn civil_from_days(mut z: i64) -> (i32, u32, u32) {
    z += 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year as i32, m as u32, d as u32)
}

fn add_days(year: i32, month: u32, day: u32, delta: i32) -> (i32, u32, u32) {
    let days = days_from_civil(year, month, day).unwrap_or(0);
    civil_from_days(days + delta as i64)
}

fn weekday_of(year: i32, month: u32, day: u32) -> u32 {
    let days = days_from_civil(year, month, day).unwrap_or(0);
    (days + 4).rem_euclid(7) as u32
}

fn fixed_local(utc_ms: i64, offset_ms: i64) -> Civil {
    let shifted = utc_ms + offset_ms;
    let days = shifted.div_euclid(86_400_000);
    let tod = shifted.rem_euclid(86_400_000) as u32;
    let (year, month, day) = civil_from_days(days);
    Civil {
        year,
        month,
        day,
        hour: tod / 3_600_000,
        minute: (tod % 3_600_000) / 60_000,
        second: (tod % 60_000) / 1000,
        ms: tod % 1000,
        weekday: (days + 4).rem_euclid(7) as u32,
    }
}

fn same_minute(civil: &Civil, year: i32, month: u32, day: u32, hour: u32, minute: u32) -> bool {
    civil.year == year && civil.month == month && civil.day == day && civil.hour == hour && civil.minute == minute && civil.second == 0 && civil.ms == 0
}

#[cfg(test)]
impl Zone for FixedZone {
    fn local(&self, utc_ms: i64) -> Civil {
        fixed_local(utc_ms, self.offset_ms)
    }

    fn utc(&self, year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64 {
        let days = days_from_civil(year, month, day).unwrap_or(0);
        days * 86_400_000 + (hour as i64 * 60 + minute as i64) * 60_000 - self.offset_ms
    }
}

#[cfg(test)]
impl Zone for DstZone {
    fn local(&self, utc_ms: i64) -> Civil {
        let offset = if utc_ms < self.spring || utc_ms >= self.fall { self.standard } else { self.daylight };
        fixed_local(utc_ms, offset)
    }

    fn utc(&self, year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64 {
        let days = days_from_civil(year, month, day).unwrap_or(0);
        let wall = days * 86_400_000 + (hour as i64 * 60 + minute as i64) * 60_000;
        let as_standard = wall - self.standard;
        let as_daylight = wall - self.daylight;
        let std_ok = same_minute(&self.local(as_standard), year, month, day, hour, minute);
        let dst_ok = same_minute(&self.local(as_daylight), year, month, day, hour, minute);
        if std_ok && dst_ok {
            return as_standard.min(as_daylight);
        }
        if std_ok {
            return as_standard;
        }
        if dst_ok {
            return as_daylight;
        }
        self.spring
    }
}

#[cfg(unix)]
fn system_local(utc_ms: i64) -> Civil {
    let secs = utc_ms.div_euclid(1000);
    let sub = utc_ms.rem_euclid(1000) as u32;
    let t = secs as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    let ptr = unsafe { libc::localtime_r(&t, &mut tm) };
    if ptr.is_null() {
        return fixed_local(utc_ms, 0);
    }
    Civil {
        year: tm.tm_year + 1900,
        month: (tm.tm_mon + 1) as u32,
        day: tm.tm_mday as u32,
        hour: tm.tm_hour as u32,
        minute: tm.tm_min as u32,
        second: tm.tm_sec as u32,
        ms: sub,
        weekday: tm.tm_wday as u32,
    }
}

#[cfg(unix)]
fn attempt_unix(year: i32, month: u32, day: u32, hour: u32, minute: u32, isdst: i32) -> Option<i64> {
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    tm.tm_year = year - 1900;
    tm.tm_mon = month as i32 - 1;
    tm.tm_mday = day as i32;
    tm.tm_hour = hour as i32;
    tm.tm_min = minute as i32;
    tm.tm_isdst = isdst;
    let secs = unsafe { libc::mktime(&mut tm) };
    if secs == -1 {
        return None;
    }
    let ms = (secs as i64) * 1000;
    let back = system_local(ms);
    if same_minute(&back, year, month, day, hour, minute) {
        Some(ms)
    } else {
        None
    }
}

#[cfg(unix)]
fn system_utc(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64 {
    let a = attempt_unix(year, month, day, hour, minute, 0);
    let b = attempt_unix(year, month, day, hour, minute, 1);
    if let (Some(left), Some(right)) = (a, b) {
        return left.min(right);
    }
    if let Some(ms) = a.or(b) {
        return ms;
    }
    let days = days_from_civil(year, month, day).unwrap_or(0);
    let base = days * 24 * 60 + hour as i64 * 60 + minute as i64;
    for add in 1..180 {
        let total = base + add;
        let (y, m, d) = civil_from_days(total.div_euclid(24 * 60));
        let tod = total.rem_euclid(24 * 60) as u32;
        if let Some(ms) = attempt_unix(y, m, d, tod / 60, tod % 60, -1) {
            return ms;
        }
    }
    0
}

#[cfg(windows)]
#[repr(C)]
struct WinTime {
    year: u16,
    month: u16,
    dow: u16,
    day: u16,
    hour: u16,
    minute: u16,
    second: u16,
    ms: u16,
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn SystemTimeToTzSpecificLocalTime(tz: *const u8, utc: *const WinTime, local: *mut WinTime) -> i32;
    fn TzSpecificLocalTimeToSystemTime(tz: *const u8, local: *const WinTime, utc: *mut WinTime) -> i32;
}

#[cfg(windows)]
fn civil_to_win(civil: &Civil) -> WinTime {
    WinTime {
        year: civil.year as u16,
        month: civil.month as u16,
        dow: civil.weekday as u16,
        day: civil.day as u16,
        hour: civil.hour as u16,
        minute: civil.minute as u16,
        second: civil.second as u16,
        ms: civil.ms as u16,
    }
}

#[cfg(windows)]
fn win_to_unix(win: &WinTime) -> i64 {
    let days = days_from_civil(i32::from(win.year), u32::from(win.month), u32::from(win.day)).unwrap_or(0);
    days * 86_400_000 + i64::from(win.hour) * 3_600_000 + i64::from(win.minute) * 60_000 + i64::from(win.second) * 1000 + i64::from(win.ms)
}

#[cfg(windows)]
fn system_local(utc_ms: i64) -> Civil {
    let utc = civil_to_win(&fixed_local(utc_ms, 0));
    let mut local = WinTime { year: 0, month: 0, dow: 0, day: 0, hour: 0, minute: 0, second: 0, ms: 0 };
    let ok = unsafe { SystemTimeToTzSpecificLocalTime(std::ptr::null(), &utc, &mut local) };
    if ok == 0 {
        return fixed_local(utc_ms, 0);
    }
    Civil {
        year: i32::from(local.year),
        month: u32::from(local.month),
        day: u32::from(local.day),
        hour: u32::from(local.hour),
        minute: u32::from(local.minute),
        second: u32::from(local.second),
        ms: u32::from(local.ms),
        weekday: u32::from(local.dow),
    }
}

#[cfg(windows)]
fn attempt_win(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> Option<i64> {
    let local = WinTime {
        year: year as u16,
        month: month as u16,
        dow: 0,
        day: day as u16,
        hour: hour as u16,
        minute: minute as u16,
        second: 0,
        ms: 0,
    };
    let mut utc = WinTime { year: 0, month: 0, dow: 0, day: 0, hour: 0, minute: 0, second: 0, ms: 0 };
    let ok = unsafe { TzSpecificLocalTimeToSystemTime(std::ptr::null(), &local, &mut utc) };
    if ok == 0 {
        return None;
    }
    let ms = win_to_unix(&utc);
    let back = system_local(ms);
    if same_minute(&back, year, month, day, hour, minute) {
        Some(ms)
    } else {
        None
    }
}

#[cfg(windows)]
fn system_utc(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64 {
    if let Some(ms) = attempt_win(year, month, day, hour, minute) {
        let mut best = ms;
        for minutes in [30_i64, 45, 60, 90, 120] {
            let candidate = ms - minutes * 60_000;
            let back = system_local(candidate);
            if same_minute(&back, year, month, day, hour, minute) && candidate < best {
                best = candidate;
            }
        }
        return best;
    }
    let days = days_from_civil(year, month, day).unwrap_or(0);
    let base = days * 24 * 60 + hour as i64 * 60 + minute as i64;
    for add in 1..180 {
        let total = base + add;
        let (y, m, d) = civil_from_days(total.div_euclid(24 * 60));
        let tod = total.rem_euclid(24 * 60) as u32;
        if let Some(ms) = attempt_win(y, m, d, tod / 60, tod % 60) {
            return ms;
        }
    }
    0
}

#[cfg(not(any(unix, windows)))]
fn system_local(utc_ms: i64) -> Civil {
    fixed_local(utc_ms, 0)
}

#[cfg(not(any(unix, windows)))]
fn system_utc(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64 {
    FixedZone { offset_ms: 0 }.utc(year, month, day, hour, minute)
}

impl Zone for SystemZone {
    fn local(&self, utc_ms: i64) -> Civil {
        system_local(utc_ms)
    }

    fn utc(&self, year: i32, month: u32, day: u32, hour: u32, minute: u32) -> i64 {
        system_utc(year, month, day, hour, minute)
    }
}

fn at_wall<Z: Zone>(hour: u32, minute: u32, weekdays: Option<&[u32]>, now: i64, zone: &Z, future: bool) -> i64 {
    let civil = zone.local(now);
    for step in 0..14 {
        let delta = if future { step } else { -step };
        let (year, month, day) = add_days(civil.year, civil.month, civil.day, delta);
        if let Some(days) = weekdays {
            if !days.contains(&weekday_of(year, month, day)) {
                continue;
            }
        }
        let slot = zone.utc(year, month, day, hour, minute);
        if future {
            if slot > now {
                return slot;
            }
        } else if slot <= now {
            return slot;
        }
    }
    if future {
        now + 86_400_000
    } else {
        now
    }
}

fn previous_every<Z: Zone>(minutes: u32, now: i64, zone: &Z) -> i64 {
    let step = i64::from(minutes) * 60_000;
    let civil = zone.local(now);
    let mut origin = zone.utc(civil.year, civil.month, civil.day, 0, 0);
    if origin > now {
        let (year, month, day) = add_days(civil.year, civil.month, civil.day, -1);
        origin = zone.utc(year, month, day, 0, 0);
    }
    let elapsed = now - origin;
    let mut k = elapsed.div_euclid(step);
    let mut slot = origin + k * step;
    if slot > now {
        k -= 1;
        slot = origin + k * step;
    }
    slot
}

fn previous_slot<Z: Zone>(when: &When, now: i64, zone: &Z) -> i64 {
    match when {
        When::Every { minutes } => previous_every(*minutes, now, zone),
        When::Daily { hour, minute } => at_wall(*hour, *minute, None, now, zone, false),
        When::Weekly { weekdays, hour, minute } => at_wall(*hour, *minute, Some(weekdays), now, zone, false),
    }
}

fn next_run<Z: Zone>(when: &When, now: i64, zone: &Z) -> i64 {
    match when {
        When::Every { minutes } => {
            let step = i64::from(*minutes) * 60_000;
            let prev = previous_every(*minutes, now, zone);
            let mut next = prev + step;
            if next <= now {
                next += step;
            }
            // The count restarts at the next local midnight, so that slot can come first.
            let civil = zone.local(now);
            let (year, month, day) = add_days(civil.year, civil.month, civil.day, 1);
            let restart = zone.utc(year, month, day, 0, 0);
            if restart > now {
                next.min(restart)
            } else {
                next
            }
        }
        When::Daily { hour, minute } => at_wall(*hour, *minute, None, now, zone, true),
        When::Weekly { weekdays, hour, minute } => at_wall(*hour, *minute, Some(weekdays), now, zone, true),
    }
}

fn decide<Z: Zone>(when: &When, now: i64, last_slot: Option<i64>, enabled: bool, paused: bool, zone: &Z) -> Decision {
    if !enabled || paused {
        return Decision::Off;
    }
    let prev = previous_slot(when, now, zone);
    let next = next_run(when, now, zone);
    if last_slot.is_some_and(|slot| slot >= prev) {
        return Decision::Wait { next };
    }
    if now - prev <= MISS_MS {
        return Decision::Fire { slot: prev };
    }
    let _ = next;
    Decision::Skip { slot: prev }
}

fn empty_store() -> Store {
    Store { paused: false, schedules: Vec::new() }
}

fn clean_text(value: &str) -> String {
    value.chars().filter(|ch| !ch.is_control()).collect::<String>().trim().to_string()
}

fn valid_id(id: &str) -> bool {
    (8..=32).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_digit() || byte.is_ascii_lowercase())
}

fn u32_of(value: &Value) -> Option<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok())
}

fn object(value: &Value) -> Option<&serde_json::Map<String, Value>> {
    value.as_object()
}

fn exact_keys(obj: &serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    obj.len() == allowed.len() && allowed.iter().all(|key| obj.contains_key(*key))
}

fn parse_when(value: &Value) -> Result<When, &'static str> {
    let obj = object(value).ok_or("bad time")?;
    let kind = obj.get("kind").and_then(Value::as_str).ok_or("bad time")?;
    match kind {
        "every" => {
            if !exact_keys(obj, &["kind", "minutes"]) {
                return Err("bad time");
            }
            let minutes = u32_of(obj.get("minutes").unwrap()).ok_or("bad time")?;
            if !(15..=1440).contains(&minutes) {
                return Err("bad time");
            }
            Ok(When::Every { minutes })
        }
        "daily" => {
            if !exact_keys(obj, &["kind", "hour", "minute"]) {
                return Err("bad time");
            }
            let hour = u32_of(obj.get("hour").unwrap()).ok_or("bad time")?;
            let minute = u32_of(obj.get("minute").unwrap()).ok_or("bad time")?;
            if hour > 23 || minute > 59 {
                return Err("bad time");
            }
            Ok(When::Daily { hour, minute })
        }
        "weekly" => {
            if !exact_keys(obj, &["kind", "weekdays", "hour", "minute"]) {
                return Err("bad time");
            }
            let hour = u32_of(obj.get("hour").unwrap()).ok_or("bad time")?;
            let minute = u32_of(obj.get("minute").unwrap()).ok_or("bad time")?;
            if hour > 23 || minute > 59 {
                return Err("bad time");
            }
            let list = obj.get("weekdays").and_then(Value::as_array).ok_or("bad time")?;
            if list.is_empty() || list.len() > 7 {
                return Err("bad time");
            }
            let mut days = Vec::new();
            for item in list {
                let day = u32_of(item).ok_or("bad time")?;
                if day > 6 || days.contains(&day) {
                    return Err("bad time");
                }
                days.push(day);
            }
            days.sort_unstable();
            Ok(When::Weekly { weekdays: days, hour, minute })
        }
        _ => Err("bad time"),
    }
}

fn cwd_ok(cwd: &str, home: Option<&Path>) -> Result<String, &'static str> {
    if cwd.is_empty() {
        return Ok(String::new());
    }
    if cwd.contains('\0') || cwd.contains('\n') || cwd.contains('\r') {
        return Err("bad cwd");
    }
    let path = Path::new(cwd);
    if !path.is_absolute() {
        return Err("bad cwd");
    }
    let home = home.ok_or("bad cwd")?;
    let canon = path.canonicalize().map_err(|_| "bad cwd")?;
    if !canon.is_dir() {
        return Err("bad cwd");
    }
    let home_canon = home.canonicalize().map_err(|_| "bad cwd")?;
    if canon != home_canon && !canon.starts_with(&home_canon) {
        return Err("bad cwd");
    }
    Ok(canon.to_string_lossy().into_owned())
}

fn known_detail(status: &str, detail: &str) -> bool {
    matches!(
        (status, detail),
        ("ran", "")
            | ("skipped", "usage limit")
            | ("skipped", "too many active")
            | ("skipped", "missed")
            | ("failed", "couldn't start")
    )
}

fn parse_last_result(value: &Value, now: i64) -> Option<LastResult> {
    let obj = object(value)?;
    if !exact_keys(obj, &["status", "detail", "at"]) {
        return None;
    }
    let status = obj.get("status")?.as_str()?;
    let detail = obj.get("detail")?.as_str()?;
    let at = obj.get("at")?.as_i64()?;
    if !known_detail(status, detail) || at < 0 || at > now.saturating_add(86_400_000) {
        return None;
    }
    Some(LastResult { status: status.to_string(), detail: detail.to_string(), at })
}

fn parse_schedule(value: &Value, home: Option<&Path>, now: i64) -> Result<Schedule, &'static str> {
    let obj = object(value).ok_or("bad schedule")?;
    if !exact_keys(obj, &["id", "name", "prompt", "cwd", "enabled", "when", "lastSlot", "lastResult"]) {
        return Err("bad schedule");
    }
    let id = obj.get("id").and_then(Value::as_str).ok_or("bad id")?;
    if !valid_id(id) {
        return Err("bad id");
    }
    let name = clean_text(obj.get("name").and_then(Value::as_str).ok_or("bad schedule")?);
    if name.is_empty() {
        return Err("empty name");
    }
    if name.chars().count() > MAX_NAME {
        return Err("oversize name");
    }
    let prompt = clean_text(obj.get("prompt").and_then(Value::as_str).ok_or("bad schedule")?);
    if prompt.is_empty() {
        return Err("empty prompt");
    }
    if prompt.chars().count() > MAX_PROMPT {
        return Err("oversize prompt");
    }
    let cwd_raw = obj.get("cwd").and_then(Value::as_str).ok_or("bad cwd")?;
    let cwd = cwd_ok(cwd_raw, home)?;
    let enabled = obj.get("enabled").and_then(Value::as_bool).ok_or("bad schedule")?;
    let when = parse_when(obj.get("when").ok_or("bad time")?)?;
    let last_slot = match obj.get("lastSlot") {
        Some(Value::Null) => None,
        Some(value) => {
            let slot = value.as_i64().ok_or("bad schedule")?;
            if slot < 0 || slot > now.saturating_add(86_400_000) {
                None
            } else {
                Some(slot)
            }
        }
        None => return Err("bad schedule"),
    };
    let last_result = match obj.get("lastResult") {
        Some(Value::Null) => None,
        Some(value) => parse_last_result(value, now),
        None => return Err("bad schedule"),
    };
    Ok(Schedule { id: id.to_string(), name, prompt, cwd, enabled, when, last_slot, last_result })
}

fn load_text(text: &str, home: Option<&Path>, now: i64) -> (Store, &'static str) {
    if text.len() > MAX_BYTES {
        return (empty_store(), NOTE_IGNORED);
    }
    let value: Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(_) => return (empty_store(), NOTE_IGNORED),
    };
    let Some(obj) = value.as_object() else {
        return (empty_store(), NOTE_IGNORED);
    };
    if !exact_keys(obj, &["version", "paused", "schedules"]) {
        return (empty_store(), NOTE_IGNORED);
    }
    if obj.get("version").and_then(Value::as_u64) != Some(1) {
        return (empty_store(), NOTE_IGNORED);
    }
    let Some(paused) = obj.get("paused").and_then(Value::as_bool) else {
        return (empty_store(), NOTE_IGNORED);
    };
    let Some(list) = obj.get("schedules").and_then(Value::as_array) else {
        return (empty_store(), NOTE_IGNORED);
    };
    if list.len() > MAX_SCHEDULES {
        return (empty_store(), NOTE_IGNORED);
    }
    let mut schedules = Vec::new();
    let mut skipped = false;
    let mut seen = HashSet::new();
    for item in list {
        match parse_schedule(item, home, now) {
            Ok(schedule) => {
                if !seen.insert(schedule.id.clone()) {
                    skipped = true;
                    continue;
                }
                schedules.push(schedule);
            }
            Err(_) => skipped = true,
        }
    }
    let note = if skipped { NOTE_SKIPPED } else { "" };
    (Store { paused, schedules }, note)
}

fn when_value(when: &When) -> Value {
    match when {
        When::Every { minutes } => json!({ "kind": "every", "minutes": minutes }),
        When::Daily { hour, minute } => json!({ "kind": "daily", "hour": hour, "minute": minute }),
        When::Weekly { weekdays, hour, minute } => json!({
            "kind": "weekly",
            "weekdays": weekdays,
            "hour": hour,
            "minute": minute
        }),
    }
}

fn schedule_value(schedule: &Schedule) -> Value {
    json!({
        "id": schedule.id,
        "name": schedule.name,
        "prompt": schedule.prompt,
        "cwd": schedule.cwd,
        "enabled": schedule.enabled,
        "when": when_value(&schedule.when),
        "lastSlot": schedule.last_slot,
        "lastResult": schedule.last_result.as_ref().map(|result| json!({
            "status": result.status,
            "detail": result.detail,
            "at": result.at
        })),
    })
}

fn serialize(store: &Store) -> String {
    let schedules: Vec<Value> = store.schedules.iter().map(schedule_value).collect();
    serde_json::to_string(&json!({
        "version": 1,
        "paused": store.paused,
        "schedules": schedules,
    }))
    .unwrap_or_else(|_| r#"{"version":1,"paused":false,"schedules":[]}"#.to_string())
}

fn persist(inner: &Inner) -> Result<(), ()> {
    if inner.path.as_os_str().is_empty() {
        return Err(());
    }
    if inner.path.exists() {
        let meta = fs::symlink_metadata(&inner.path).map_err(|_| ())?;
        if meta.file_type().is_symlink() {
            return Err(());
        }
    }
    if let Some(parent) = inner.path.parent() {
        fs::create_dir_all(parent).map_err(|_| ())?;
    }
    let tmp = inner.path.with_extension("json.tmp");
    fs::write(&tmp, serialize(&inner.store)).map_err(|_| ())?;
    fs::rename(&tmp, &inner.path).map_err(|_| ())
}

fn user_home() -> Option<PathBuf> {
    let raw = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    let path = PathBuf::from(raw);
    if !path.is_dir() {
        return None;
    }
    path.canonicalize().ok()
}

fn parse_draft(value: &Value, home: Option<&Path>) -> Result<Schedule, &'static str> {
    let obj = object(value).ok_or("bad schedule")?;
    if !exact_keys(obj, &["id", "name", "prompt", "cwd", "enabled", "when"]) {
        return Err("bad schedule");
    }
    let wrapped = json!({
        "id": obj.get("id").cloned().unwrap_or(Value::Null),
        "name": obj.get("name").cloned().unwrap_or(Value::Null),
        "prompt": obj.get("prompt").cloned().unwrap_or(Value::Null),
        "cwd": obj.get("cwd").cloned().unwrap_or(Value::Null),
        "enabled": obj.get("enabled").cloned().unwrap_or(Value::Null),
        "when": obj.get("when").cloned().unwrap_or(Value::Null),
        "lastSlot": Value::Null,
        "lastResult": Value::Null,
    });
    parse_schedule(&wrapped, home, now_ms())
}

fn merge_one<Z: Zone>(store: &Store, draft: Schedule, now: i64, zone: &Z) -> Schedule {
    if let Some(prev) = store.schedules.iter().find(|schedule| schedule.id == draft.id) {
        let mut next = prev.clone();
        let when_changed = prev.when != draft.when;
        let turned_on = !prev.enabled && draft.enabled;
        next.name = draft.name;
        next.prompt = draft.prompt;
        next.cwd = draft.cwd;
        next.enabled = draft.enabled;
        next.when = draft.when;
        if when_changed || turned_on {
            next.last_slot = Some(previous_slot(&next.when, now, zone));
        }
        next
    } else {
        let last_slot = Some(previous_slot(&draft.when, now, zone));
        Schedule { last_slot, last_result: None, ..draft }
    }
}

fn apply_save(store: &Store, body: &str, home: Option<&Path>, now: i64) -> Result<Store, &'static str> {
    if body.len() > MAX_BYTES {
        return Err("too large");
    }
    let value: Value = serde_json::from_str(body).map_err(|_| "not json")?;
    let obj = value.as_object().ok_or("not json")?;
    if !exact_keys(obj, &["schedules"]) {
        return Err("not json");
    }
    let list = obj.get("schedules").and_then(Value::as_array).ok_or("not json")?;
    if list.len() > MAX_SCHEDULES {
        return Err("too many");
    }
    let zone = SystemZone;
    let mut seen = HashSet::new();
    let mut schedules = Vec::new();
    for item in list {
        let draft = parse_draft(item, home)?;
        if !seen.insert(draft.id.clone()) {
            return Err("duplicate");
        }
        schedules.push(merge_one(store, draft, now, &zone));
    }
    Ok(Store { paused: store.paused, schedules })
}

fn payload(inner: &Inner, now: i64) -> Payload {
    let zone = SystemZone;
    let schedules = inner
        .store
        .schedules
        .iter()
        .map(|schedule| {
            let next_run = if inner.store.paused || !schedule.enabled {
                None
            } else {
                Some(next_run(&schedule.when, now, &zone))
            };
            SchedulePayload {
                id: schedule.id.clone(),
                name: schedule.name.clone(),
                prompt: schedule.prompt.clone(),
                cwd: schedule.cwd.clone(),
                enabled: schedule.enabled,
                when: when_value(&schedule.when),
                next_run,
                last_result: schedule.last_result.as_ref().map(|result| ResultPayload {
                    status: result.status.clone(),
                    detail: result.detail.clone(),
                    at: result.at,
                }),
            }
        })
        .collect();
    Payload { paused: inner.store.paused, note: inner.note.clone(), schedules }
}

fn record(schedule: &mut Schedule, slot: i64, status: &str, detail: &str, now: i64, keep_slot: bool) {
    if keep_slot && slot >= 0 {
        schedule.last_slot = Some(slot);
    }
    schedule.last_result = Some(LastResult { status: status.to_string(), detail: detail.to_string(), at: now });
}

fn apply_skips(inner: &mut Inner, now: i64) -> bool {
    if inner.store.paused {
        return false;
    }
    let zone = SystemZone;
    let mut changed = false;
    for schedule in &mut inner.store.schedules {
        if !schedule.enabled {
            continue;
        }
        if let Decision::Skip { slot } = decide(&schedule.when, now, schedule.last_slot, true, false, &zone) {
            record(schedule, slot, "skipped", "missed", now, true);
            changed = true;
        }
    }
    if changed {
        let _ = persist(inner);
    }
    changed
}

fn take_manual(inner: &mut Inner, now: i64) -> Option<Action> {
    let id = inner.manual.first()?.clone();
    inner.manual.remove(0);
    let Some(index) = inner.store.schedules.iter().position(|schedule| schedule.id == id) else {
        return Some(Action::Refresh);
    };
    if usage::cached_limit_exhausted() {
        record(&mut inner.store.schedules[index], MANUAL_SLOT, "skipped", "usage limit", now, false);
        let _ = persist(inner);
        return Some(Action::Refresh);
    }
    let schedule = inner.store.schedules[index].clone();
    inner.pending = Some(Pending { id: schedule.id.clone(), slot: MANUAL_SLOT, started: Instant::now() });
    Some(Action::Fire(FireBody {
        id: schedule.id,
        slot: MANUAL_SLOT,
        manual: true,
        name: schedule.name,
        prompt: schedule.prompt,
        cwd: schedule.cwd,
    }))
}

fn take_due(inner: &mut Inner, now: i64) -> Option<Action> {
    let zone = SystemZone;
    let mut best: Option<(i64, usize)> = None;
    for (index, schedule) in inner.store.schedules.iter().enumerate() {
        if inner.store.paused || !schedule.enabled {
            continue;
        }
        if let Decision::Fire { slot } = decide(&schedule.when, now, schedule.last_slot, true, false, &zone) {
            if best.map(|(at, _)| slot < at).unwrap_or(true) {
                best = Some((slot, index));
            }
        }
    }
    let (slot, index) = best?;
    if usage::cached_limit_exhausted() {
        record(&mut inner.store.schedules[index], slot, "skipped", "usage limit", now, true);
        let _ = persist(inner);
        return Some(Action::Refresh);
    }
    let schedule = inner.store.schedules[index].clone();
    inner.store.schedules[index].last_slot = Some(slot);
    inner.pending = Some(Pending { id: schedule.id.clone(), slot, started: Instant::now() });
    let _ = persist(inner);
    Some(Action::Fire(FireBody {
        id: schedule.id,
        slot,
        manual: false,
        name: schedule.name,
        prompt: schedule.prompt,
        cwd: schedule.cwd,
    }))
}

fn settle(inner: &mut Inner, now: i64) -> Option<Action> {
    inner.wait = None;
    if let Some(pending) = &inner.pending {
        let elapsed = pending.started.elapsed();
        if elapsed >= PENDING_WAIT {
            let id = pending.id.clone();
            let slot = pending.slot;
            inner.pending = None;
            if let Some(schedule) = inner.store.schedules.iter_mut().find(|schedule| schedule.id == id) {
                record(schedule, slot, "failed", "couldn't start", now, slot >= 0);
            }
            let _ = persist(inner);
            return Some(Action::Refresh);
        }
        inner.wait = Some(PENDING_WAIT - elapsed);
        return None;
    }
    if apply_skips(inner, now) {
        return Some(Action::Refresh);
    }
    if !inner.manual.is_empty() {
        return take_manual(inner, now);
    }
    if let Some(action) = take_due(inner, now) {
        return Some(action);
    }
    if inner.store.paused || inner.store.schedules.iter().all(|schedule| !schedule.enabled) {
        inner.wait = None;
        return None;
    }
    let zone = SystemZone;
    let mut soonest: Option<i64> = None;
    for schedule in &inner.store.schedules {
        if !schedule.enabled {
            continue;
        }
        let next = next_run(&schedule.when, now, &zone);
        soonest = Some(soonest.map(|at| at.min(next)).unwrap_or(next));
    }
    inner.wait = soonest.map(|at| {
        let delay = (at - now).max(1) as u64;
        if at <= now {
            Duration::from_secs(1)
        } else {
            Duration::from_millis(delay)
        }
    });
    None
}

fn read_disk(path: &Path, home: Option<&Path>, now: i64) -> (Store, String) {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return (empty_store(), String::new()),
        Err(_) => return (empty_store(), NOTE_IGNORED.to_string()),
    };
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_BYTES as u64 {
        return (empty_store(), NOTE_IGNORED.to_string());
    }
    match fs::read(path) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(text) => {
                let (store, note) = load_text(&text, home, now);
                (store, note.to_string())
            }
            Err(_) => (empty_store(), NOTE_IGNORED.to_string()),
        },
        Err(_) => (empty_store(), NOTE_IGNORED.to_string()),
    }
}

fn loop_thread(shared: Arc<Shared>, app: AppHandle) {
    loop {
        let action = {
            let mut guard = shared.mu.lock().unwrap_or_else(|poison| poison.into_inner());
            if guard.stop {
                break;
            }
            if !guard.armed {
                guard = shared.cv.wait(guard).unwrap_or_else(|poison| poison.into_inner());
                continue;
            }
            let now = now_ms();
            let action = settle(&mut guard, now);
            if action.is_some() {
                action
            } else {
                let wait = guard.wait;
                if let Some(wait) = wait {
                    let (_guard, _) = shared.cv.wait_timeout(guard, wait).unwrap_or_else(|poison| poison.into_inner());
                } else {
                    let _guard = shared.cv.wait(guard).unwrap_or_else(|poison| poison.into_inner());
                }
                continue;
            }
        };
        match action {
            Some(Action::Refresh) => {
                let _ = app.emit_to(UI, "schedules-updated", ());
            }
            Some(Action::Fire(fire)) => {
                let _ = app.emit_to(UI, "schedule-due", &fire);
                let _ = app.emit_to(UI, "schedules-updated", ());
            }
            None => {}
        }
    }
}

impl Scheduler {
    fn read<T>(&self, f: impl FnOnce(&Inner) -> T) -> T {
        let guard = self.shared.mu.lock().unwrap_or_else(|poison| poison.into_inner());
        f(&guard)
    }

    fn mutate<T>(&self, f: impl FnOnce(&mut Inner) -> T) -> T {
        let mut guard = self.shared.mu.lock().unwrap_or_else(|poison| poison.into_inner());
        let out = f(&mut guard);
        self.shared.cv.notify_all();
        out
    }

    pub fn stop(&self) {
        self.mutate(|inner| inner.stop = true);
        if let Some(handle) = self.thread.lock().unwrap_or_else(|poison| poison.into_inner()).take() {
            let _ = handle.join();
        }
    }
}

pub fn start(app: AppHandle) -> Scheduler {
    let home = user_home();
    let path = app
        .path()
        .app_config_dir()
        .map(|dir| {
            let _ = fs::create_dir_all(&dir);
            dir.join(FILE_NAME)
        })
        .unwrap_or_default();
    let now = now_ms();
    let (store, note) = if path.as_os_str().is_empty() {
        (empty_store(), NOTE_IGNORED.to_string())
    } else {
        read_disk(&path, home.as_deref(), now)
    };
    let shared = Arc::new(Shared {
        mu: Mutex::new(Inner {
            store,
            home,
            path,
            note,
            armed: false,
            stop: false,
            pending: None,
            manual: Vec::new(),
            wait: None,
        }),
        cv: Condvar::new(),
    });
    let thread_shared = Arc::clone(&shared);
    let handle = thread::Builder::new()
        .name("gd-schedule".into())
        .spawn(move || loop_thread(thread_shared, app))
        .ok();
    Scheduler { shared, thread: Mutex::new(handle) }
}

pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<Scheduler>() {
        state.stop();
    }
}

fn current(inner: &Inner) -> Payload {
    payload(inner, now_ms())
}

fn save_error(err: &str) -> String {
    match err {
        "too many" => "At most 20 schedules.".to_string(),
        "bad cwd" => "Folder must be under your home.".to_string(),
        "oversize prompt" | "empty prompt" => "Prompt must be 1 to 2000 characters.".to_string(),
        "oversize name" | "empty name" => "Name must be 1 to 60 characters.".to_string(),
        "bad time" => "That time is not valid.".to_string(),
        "too large" => "That schedule list is too large.".to_string(),
        _ => "Couldn't save.".to_string(),
    }
}

#[tauri::command]
pub fn schedules_load(state: tauri::State<Scheduler>) -> Payload {
    state.read(current)
}

#[tauri::command]
pub fn schedules_arm(state: tauri::State<Scheduler>) -> Payload {
    state.mutate(|inner| {
        inner.armed = true;
        current(inner)
    })
}

#[tauri::command]
pub fn schedules_save(state: tauri::State<Scheduler>, body: String) -> Result<Payload, String> {
    state.mutate(|inner| {
        let now = now_ms();
        let store = apply_save(&inner.store, &body, inner.home.as_deref(), now).map_err(save_error)?;
        inner.store = store;
        inner.note.clear();
        persist(inner).map_err(|_| "couldn't save".to_string())?;
        Ok(current(inner))
    })
}

#[tauri::command]
pub fn schedules_set_paused(state: tauri::State<Scheduler>, paused: bool) -> Result<Payload, String> {
    state.mutate(|inner| {
        inner.store.paused = paused;
        if paused {
            inner.manual.clear();
        }
        persist(inner).map_err(|_| "couldn't save".to_string())?;
        Ok(current(inner))
    })
}

#[tauri::command]
pub fn schedules_run_now(state: tauri::State<Scheduler>, id: String) -> Result<Payload, String> {
    state.mutate(|inner| {
        if !valid_id(&id) || !inner.store.schedules.iter().any(|schedule| schedule.id == id) {
            return Err("unknown schedule".to_string());
        }
        let queued = inner.manual.iter().any(|item| item == &id);
        let pending = inner.pending.as_ref().is_some_and(|pending| pending.id == id);
        if !queued && !pending && inner.manual.len() < MAX_SCHEDULES {
            inner.manual.push(id);
        }
        Ok(current(inner))
    })
}

#[tauri::command]
pub fn schedules_result(state: tauri::State<Scheduler>, id: String, slot: i64, status: String, detail: String) -> Result<Payload, String> {
    state.mutate(|inner| {
        let pending = inner.pending.as_ref().ok_or_else(|| "unknown run".to_string())?;
        if pending.id != id || pending.slot != slot || !known_detail(&status, &detail) || detail == "missed" {
            return Err("unknown run".to_string());
        }
        let now = now_ms();
        if let Some(schedule) = inner.store.schedules.iter_mut().find(|schedule| schedule.id == id) {
            record(schedule, slot, &status, &detail, now, false);
        }
        inner.pending = None;
        persist(inner).map_err(|_| "couldn't save".to_string())?;
        Ok(current(inner))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc() -> FixedZone {
        FixedZone { offset_ms: 0 }
    }

    fn us() -> DstZone {
        DstZone { standard: -5 * 3_600_000, daylight: -4 * 3_600_000, spring: 1_772_953_200_000, fall: 1_793_512_800_000 }
    }

    fn temp_dir(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("gd-f008-{name}-{}-{}", std::process::id(), now_ms()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path.canonicalize().unwrap()
    }

    fn base_schedule(cwd: &str) -> Value {
        json!({
            "id": "abcd1234",
            "name": "Morning",
            "prompt": "Say hello.",
            "cwd": cwd,
            "enabled": true,
            "when": {"kind": "daily", "hour": 9, "minute": 0},
            "lastSlot": null,
            "lastResult": null
        })
    }

    #[test]
    fn civil_epoch_and_month_lengths() {
        assert_eq!(days_from_civil(1970, 1, 1), Some(0));
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(weekday_of(2026, 1, 5), 1);
        assert_eq!(add_days(2026, 1, 31, 1), (2026, 2, 1));
        assert_eq!(add_days(2026, 2, 28, 1), (2026, 3, 1));
        assert_eq!(add_days(2028, 2, 28, 1), (2028, 2, 29));
    }

    #[test]
    fn next_run_matches_the_typescript_cases() {
        let zone = utc();
        let every15 = When::Every { minutes: 15 };
        assert_eq!(previous_slot(&every15, 1_768_471_620_000, &zone), 1_768_471_200_000);
        assert_eq!(next_run(&every15, 1_768_471_620_000, &zone), 1_768_472_100_000);
        assert_eq!(previous_slot(&every15, 1_768_472_100_000, &zone), 1_768_472_100_000);
        assert_eq!(next_run(&every15, 1_768_472_100_000, &zone), 1_768_473_000_000);

        let every90 = When::Every { minutes: 90 };
        assert_eq!(previous_slot(&every90, 1_768_440_000_000, &zone), 1_768_435_200_000);
        assert_eq!(next_run(&every90, 1_768_440_000_000, &zone), 1_768_440_600_000);

        let daily = When::Daily { hour: 9, minute: 0 };
        assert_eq!(previous_slot(&daily, 1_769_851_800_000, &zone), 1_769_850_000_000);
        assert_eq!(next_run(&daily, 1_769_851_800_000, &zone), 1_769_936_400_000);
        assert_eq!(previous_slot(&daily, 1_772_272_800_000, &zone), 1_772_269_200_000);
        assert_eq!(next_run(&daily, 1_772_272_800_000, &zone), 1_772_355_600_000);
        assert_eq!(previous_slot(&daily, 1_835_344_800_000, &zone), 1_835_341_200_000);
        assert_eq!(next_run(&daily, 1_835_344_800_000, &zone), 1_835_427_600_000);

        let monday = When::Weekly { weekdays: vec![1], hour: 9, minute: 0 };
        assert_eq!(previous_slot(&monday, 1_767_607_200_000, &zone), 1_767_603_600_000);
        assert_eq!(next_run(&monday, 1_767_607_200_000, &zone), 1_768_208_400_000);
        assert_eq!(previous_slot(&monday, 1_767_600_000_000, &zone), 1_766_998_800_000);
        assert_eq!(next_run(&monday, 1_767_600_000_000, &zone), 1_767_603_600_000);

        let gap = When::Daily { hour: 2, minute: 30 };
        let dst = us();
        assert_eq!(previous_slot(&gap, 1_772_949_600_000, &dst), 1_772_868_600_000);
        assert_eq!(next_run(&gap, 1_772_949_600_000, &dst), 1_772_953_200_000);
        assert_eq!(previous_slot(&gap, 1_772_955_000_000, &dst), 1_772_953_200_000);
        assert_eq!(next_run(&gap, 1_772_955_000_000, &dst), 1_773_037_800_000);

        let fold = When::Daily { hour: 1, minute: 30 };
        assert_eq!(previous_slot(&fold, 1_793_511_900_000, &dst), 1_793_511_000_000);
        assert_ne!(previous_slot(&fold, 1_793_511_900_000, &dst), 1_793_514_600_000);
        assert_eq!(next_run(&fold, 1_793_511_000_000, &dst), 1_793_601_000_000);
    }

    #[test]
    fn every_restarts_at_the_next_local_midnight() {
        let zone = utc();
        let hour = 3_600_000;
        let midnight15 = 1_768_435_200_000;
        let midnight16 = midnight15 + 24 * hour;
        let every420 = When::Every { minutes: 420 };
        assert_eq!(next_run(&every420, midnight15 + 21 * hour, &zone), midnight16);
        assert_eq!(next_run(&every420, midnight16 - 1, &zone), midnight16);
        assert_eq!(next_run(&every420, midnight16, &zone), midnight16 + 7 * hour);
        let last = Some(midnight15 + 21 * hour);
        assert!(matches!(decide(&every420, midnight16, last, true, false, &zone), Decision::Fire { slot } if slot == midnight16));
        let every1000 = When::Every { minutes: 1000 };
        assert_eq!(next_run(&every1000, midnight15 + 17 * hour, &zone), midnight16);

        // Across DST the next midnight is the local one: a 23 hour and a 25 hour day.
        let dst = us();
        let every1440 = When::Every { minutes: 1440 };
        let spring_day = 1_772_946_000_000; // 2026-03-08 00:00 local
        assert_eq!(next_run(&every1440, spring_day, &dst), spring_day + 23 * hour);
        let fall_day = 1_793_505_600_000; // 2026-11-01 00:00 local
        assert_eq!(next_run(&every1440, fall_day, &dst), fall_day + 24 * hour);
        assert_eq!(next_run(&every1440, fall_day + 24 * hour, &dst), fall_day + 25 * hour);
    }

    #[test]
    fn missed_runs_fire_once_inside_six_hours() {
        let zone = utc();
        let daily = When::Daily { hour: 9, minute: 0 };
        let slot = 1_768_467_600_000;
        assert!(matches!(decide(&daily, slot, None, true, false, &zone), Decision::Fire { slot: got } if got == slot));
        assert!(matches!(decide(&daily, slot + 5 * 3_600_000, None, true, false, &zone), Decision::Fire { .. }));
        assert!(matches!(decide(&daily, slot + 6 * 3_600_000, None, true, false, &zone), Decision::Fire { .. }));
        assert!(matches!(decide(&daily, slot + 6 * 3_600_000 + 1, None, true, false, &zone), Decision::Skip { slot: got } if got == slot));
        assert!(matches!(decide(&daily, slot + 3_600_000, Some(slot), true, false, &zone), Decision::Wait { .. }));
        assert!(matches!(decide(&daily, slot + 3_600_000, None, true, true, &zone), Decision::Off));
        assert!(matches!(decide(&daily, slot + 3_600_000, None, false, false, &zone), Decision::Off));
    }

    #[test]
    fn validators_reject_oversize_cwd_count_and_bad_times() {
        let home = temp_dir("home");
        let outside = temp_dir("out");
        let now = 1_768_467_600_000;
        let mut good = base_schedule("");
        assert!(parse_schedule(&good, Some(&home), now).is_ok());

        good["prompt"] = Value::String("x".repeat(2001));
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("oversize prompt"));
        good["prompt"] = Value::String("Say hello.".into());
        good["name"] = Value::String("n".repeat(61));
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("oversize name"));
        good["name"] = json!("Morning");

        good["cwd"] = json!("relative/path");
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad cwd"));
        good["cwd"] = json!(outside);
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad cwd"));
        let file = home.join("note.txt");
        fs::write(&file, b"x").unwrap();
        good["cwd"] = json!(file);
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad cwd"));
        good["cwd"] = json!(home.join("missing"));
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad cwd"));
        let child = home.join("work");
        fs::create_dir_all(&child).unwrap();
        good["cwd"] = json!(child);
        assert!(parse_schedule(&good, Some(&home), now).is_ok());

        good["cwd"] = json!("");
        good["when"] = json!({"kind": "every", "minutes": 14});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));
        good["when"] = json!({"kind": "every", "minutes": 1441});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));
        good["when"] = json!({"kind": "daily", "hour": 24, "minute": 0});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));
        good["when"] = json!({"kind": "daily", "hour": 9, "minute": 60});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));
        good["when"] = json!({"kind": "weekly", "weekdays": [], "hour": 9, "minute": 0});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));
        good["when"] = json!({"kind": "weekly", "weekdays": [7], "hour": 9, "minute": 0});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));
        good["when"] = json!({"kind": "weekly", "weekdays": [1, 1], "hour": 9, "minute": 0});
        assert_eq!(parse_schedule(&good, Some(&home), now).err(), Some("bad time"));

        good["name"] = json!("A\nb");
        good["when"] = json!({"kind": "daily", "hour": 9, "minute": 0});
        let parsed = parse_schedule(&good, Some(&home), now).unwrap();
        assert_eq!(parsed.name, "Ab");

        let mut schedules = Vec::new();
        for n in 0..21 {
            let mut item = base_schedule("");
            item["id"] = json!(format!("abcd123{n:02}"));
            schedules.push(item);
        }
        let big = json!({"version": 1, "paused": false, "schedules": schedules}).to_string();
        let (store, note) = load_text(&big, Some(&home), now);
        assert!(store.schedules.is_empty());
        assert_eq!(note, NOTE_IGNORED);
        let junk = load_text("not json", Some(&home), now);
        assert!(junk.0.schedules.is_empty());
        assert_eq!(junk.1, NOTE_IGNORED);
        let huge = "x".repeat(MAX_BYTES + 1);
        let (store, note) = load_text(&huge, Some(&home), now);
        assert!(store.schedules.is_empty());
        assert_eq!(note, NOTE_IGNORED);

        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn system_zone_round_trips_the_current_minute() {
        let zone = SystemZone;
        let now = now_ms();
        let civil = zone.local(now);
        let back = zone.local(zone.utc(civil.year, civil.month, civil.day, civil.hour, civil.minute));
        assert_eq!((back.year, back.month, back.day, back.hour, back.minute), (civil.year, civil.month, civil.day, civil.hour, civil.minute));
    }

    #[test]
    fn paused_store_roundtrips_and_a_bad_file_is_not_rewritten() {
        let dir = temp_dir("pause");
        let home = temp_dir("pause-home");
        let path = dir.join(FILE_NAME);
        let inner = Inner {
            store: Store { paused: true, schedules: Vec::new() },
            home: Some(home.clone()),
            path: path.clone(),
            note: String::new(),
            armed: false,
            stop: false,
            pending: None,
            manual: Vec::new(),
            wait: None,
        };
        persist(&inner).unwrap();
        let (store, note) = read_disk(&path, Some(&home), now_ms());
        assert!(store.paused);
        assert!(note.is_empty());
        fs::write(&path, b"not json").unwrap();
        let before = fs::read(&path).unwrap();
        let (store, note) = read_disk(&path, Some(&home), now_ms());
        assert!(!store.paused);
        assert!(store.schedules.is_empty());
        assert_eq!(note, NOTE_IGNORED);
        assert_eq!(fs::read(&path).unwrap(), before);
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&home);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_store_is_left_untouched() {
        let dir = temp_dir("link");
        let target = dir.join("secret");
        fs::write(&target, b"do-not-touch").unwrap();
        let link = dir.join(FILE_NAME);
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let inner = Inner {
            store: empty_store(),
            home: None,
            path: link.clone(),
            note: String::new(),
            armed: false,
            stop: false,
            pending: None,
            manual: Vec::new(),
            wait: None,
        };
        assert!(persist(&inner).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"do-not-touch");
        let _ = fs::remove_dir_all(&dir);
    }
}
