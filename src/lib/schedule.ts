// Local schedule math. No Tauri, no DOM, no clock reads.
// Every N minutes is real time from local midnight of that date.
// Daily and weekly use wall-clock time. A spring-forward gap runs at the
// first valid instant. A fall-back hour runs on its earlier instant, once.
// A missed slot runs only when it is the latest one and at most 6 hours old.

export const MISS_MS = 6 * 60 * 60 * 1000;
export const MIN_EVERY = 15;
export const MAX_EVERY = 1440;
export const MAX_SCHEDULES = 20;
export const MAX_NAME = 60;
export const MAX_PROMPT = 2000;

export interface Civil {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
  weekday: number;
}

/** Local civil time. Fold: earlier instant. Gap: first valid instant after the jump. */
export interface Zone {
  local(utcMs: number): Civil;
  utc(year: number, month: number, day: number, hour: number, minute: number): number;
}

export type When =
  | { kind: "every"; minutes: number }
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekly"; weekdays: number[]; hour: number; minute: number };

export type Decision =
  | { action: "fire"; slot: number }
  | { action: "skip"; slot: number; next: number }
  | { action: "wait"; next: number }
  | { action: "off" };

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function civilFromShifted(shifted: number): Civil {
  const ms = mod(shifted, 1000);
  const date = new Date(shifted);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
    ms,
    weekday: date.getUTCDay(),
  };
}

export function fixedZone(offsetMs: number): Zone {
  return {
    local(utcMs) {
      return civilFromShifted(utcMs + offsetMs);
    },
    utc(year, month, day, hour, minute) {
      return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - offsetMs;
    },
  };
}

/**
 * One standard/daylight pair. `springUtc` is the instant the offset becomes
 * daylight. `fallUtc` is the instant it returns to standard.
 */
export function dstZone(standardOffsetMs: number, daylightOffsetMs: number, springUtc: number, fallUtc: number): Zone {
  function offsetAt(utcMs: number): number {
    if (utcMs < springUtc || utcMs >= fallUtc) return standardOffsetMs;
    return daylightOffsetMs;
  }
  const zone: Zone = {
    local(utcMs) {
      return civilFromShifted(utcMs + offsetAt(utcMs));
    },
    utc(year, month, day, hour, minute) {
      const wall = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
      const asStandard = wall - standardOffsetMs;
      const asDaylight = wall - daylightOffsetMs;
      const stdOk = sameMinute(zone.local(asStandard), year, month, day, hour, minute);
      const dstOk = sameMinute(zone.local(asDaylight), year, month, day, hour, minute);
      if (stdOk && dstOk) return Math.min(asStandard, asDaylight);
      if (stdOk) return asStandard;
      if (dstOk) return asDaylight;
      return springUtc;
    },
  };
  return zone;
}

function sameMinute(civil: Civil, year: number, month: number, day: number, hour: number, minute: number): boolean {
  return civil.year === year && civil.month === month && civil.day === day && civil.hour === hour && civil.minute === minute && civil.second === 0 && civil.ms === 0;
}

export function addDays(year: number, month: number, day: number, delta: number): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function weekdayOf(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function atWall(hour: number, minute: number, weekdays: readonly number[] | null, now: number, zone: Zone, future: boolean): number {
  const civil = zone.local(now);
  const allowed = weekdays ? new Set(weekdays) : null;
  for (let step = 0; step < 14; step += 1) {
    const day = addDays(civil.year, civil.month, civil.day, future ? step : -step);
    if (allowed && !allowed.has(weekdayOf(day.year, day.month, day.day))) continue;
    const slot = zone.utc(day.year, day.month, day.day, hour, minute);
    if (future ? slot > now : slot <= now) return slot;
  }
  return future ? now + 24 * 60 * 60 * 1000 : now;
}

function midnight(civil: Civil, zone: Zone): number {
  return zone.utc(civil.year, civil.month, civil.day, 0, 0);
}

function previousEvery(minutes: number, now: number, zone: Zone): number {
  const step = minutes * 60_000;
  const civil = zone.local(now);
  let origin = midnight(civil, zone);
  if (origin > now) {
    const prev = addDays(civil.year, civil.month, civil.day, -1);
    origin = zone.utc(prev.year, prev.month, prev.day, 0, 0);
  }
  const elapsed = now - origin;
  let k = Math.floor(elapsed / step);
  let slot = origin + k * step;
  if (slot > now) {
    k -= 1;
    slot = origin + k * step;
  }
  return slot;
}

function nextEvery(minutes: number, now: number, zone: Zone): number {
  const step = minutes * 60_000;
  const prev = previousEvery(minutes, now, zone);
  let next = prev + step;
  if (next <= now) next += step;
  // The count restarts at the next local midnight, so that slot can come first.
  const civil = zone.local(now);
  const day = addDays(civil.year, civil.month, civil.day, 1);
  const restart = zone.utc(day.year, day.month, day.day, 0, 0);
  return restart > now ? Math.min(next, restart) : next;
}

export function previousSlot(when: When, now: number, zone: Zone): number {
  if (when.kind === "every") return previousEvery(when.minutes, now, zone);
  if (when.kind === "daily") return atWall(when.hour, when.minute, null, now, zone, false);
  return atWall(when.hour, when.minute, when.weekdays, now, zone, false);
}

export function nextRun(when: When, now: number, zone: Zone): number {
  if (when.kind === "every") return nextEvery(when.minutes, now, zone);
  if (when.kind === "daily") return atWall(when.hour, when.minute, null, now, zone, true);
  return atWall(when.hour, when.minute, when.weekdays, now, zone, true);
}

export function decide(when: When, now: number, lastSlot: number | null, enabled: boolean, paused: boolean, zone: Zone): Decision {
  if (!enabled || paused) return { action: "off" };
  const prev = previousSlot(when, now, zone);
  const next = nextRun(when, now, zone);
  if (lastSlot !== null && lastSlot >= prev) return { action: "wait", next };
  if (now - prev <= MISS_MS) return { action: "fire", slot: prev };
  return { action: "skip", slot: prev, next };
}

export function describeWhen(when: When): string {
  if (when.kind === "every") return `Every ${when.minutes} minutes`;
  const hm = `${pad(when.hour)}:${pad(when.minute)}`;
  if (when.kind === "daily") return `Daily at ${hm}`;
  const days = [...when.weekdays].sort((a, b) => a - b).map((day) => WEEKDAY_NAMES[day] ?? "").filter(Boolean);
  return `${days.join(" ")} at ${hm}`;
}

export function formatStamp(ms: number, now = Date.now()): string {
  const date = new Date(ms);
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const today = new Date(now);
  if (date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()) {
    return hm;
  }
  return `${WEEKDAY_NAMES[date.getDay()]} ${hm}`;
}

export function formatResult(result: { status: string; detail: string } | null): string {
  if (!result) return "No runs yet";
  if (result.status === "ran") return "Ran";
  if (result.status === "failed") return "Failed";
  if (result.status !== "skipped") return "No runs yet";
  if (result.detail === "usage limit") return "Skipped, usage limit";
  if (result.detail === "too many active") return "Skipped, too many active";
  if (result.detail === "missed") return "Skipped, missed";
  return "Skipped";
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function newScheduleId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
