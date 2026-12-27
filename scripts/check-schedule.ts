// Next-run math: DST, month ends, and missed runs. Run: node --experimental-strip-types scripts/check-schedule.ts
import assert from "node:assert/strict";
import { decide, dstZone, fixedZone, nextRun, previousSlot, type When } from "../src/lib/schedule.ts";

const utc = fixedZone(0);
const spring = 1772953200000;
const fall = 1793512800000;
const us = dstZone(-5 * 3600 * 1000, -4 * 3600 * 1000, spring, fall);

const every15: When = { kind: "every", minutes: 15 };
const now1007 = 1768471620000;
assert.equal(previousSlot(every15, now1007, utc), 1768471200000);
assert.equal(nextRun(every15, now1007, utc), 1768472100000);
assert.equal(previousSlot(every15, 1768472100000, utc), 1768472100000);
assert.equal(nextRun(every15, 1768472100000, utc), 1768473000000);

const every90: When = { kind: "every", minutes: 90 };
const at0120 = 1768440000000;
assert.equal(previousSlot(every90, at0120, utc), 1768435200000);
assert.equal(nextRun(every90, at0120, utc), 1768440600000);

const daily: When = { kind: "daily", hour: 9, minute: 0 };
assert.equal(previousSlot(daily, 1769851800000, utc), 1769850000000);
assert.equal(nextRun(daily, 1769851800000, utc), 1769936400000);
assert.equal(previousSlot(daily, 1772272800000, utc), 1772269200000);
assert.equal(nextRun(daily, 1772272800000, utc), 1772355600000);
assert.equal(previousSlot(daily, 1835344800000, utc), 1835341200000);
assert.equal(nextRun(daily, 1835344800000, utc), 1835427600000);

const monday: When = { kind: "weekly", weekdays: [1], hour: 9, minute: 0 };
assert.equal(previousSlot(monday, 1767607200000, utc), 1767603600000);
assert.equal(nextRun(monday, 1767607200000, utc), 1768208400000);
assert.equal(previousSlot(monday, 1767600000000, utc), 1766998800000);
assert.equal(nextRun(monday, 1767600000000, utc), 1767603600000);

const gap: When = { kind: "daily", hour: 2, minute: 30 };
assert.equal(previousSlot(gap, 1772949600000, us), 1772868600000);
assert.equal(nextRun(gap, 1772949600000, us), spring);
assert.equal(previousSlot(gap, 1772955000000, us), spring);
assert.equal(nextRun(gap, 1772955000000, us), 1773037800000);

const fold: When = { kind: "daily", hour: 1, minute: 30 };
assert.equal(previousSlot(fold, 1793511900000, us), 1793511000000);
assert.notEqual(previousSlot(fold, 1793511900000, us), 1793514600000);
assert.equal(nextRun(fold, 1793511000000, us), 1793601000000);

const slot = 1768467600000;
assert.deepEqual(decide(daily, slot, null, true, false, utc), { action: "fire", slot });
assert.deepEqual(decide(daily, slot + 5 * 3600 * 1000, null, true, false, utc), { action: "fire", slot });
assert.deepEqual(decide(daily, slot + 6 * 3600 * 1000, null, true, false, utc), { action: "fire", slot });
assert.deepEqual(decide(daily, slot + 6 * 3600 * 1000 + 1, null, true, false, utc), {
  action: "skip",
  slot,
  next: slot + 24 * 3600 * 1000,
});
assert.deepEqual(decide(daily, slot + 3600 * 1000, slot, true, false, utc), {
  action: "wait",
  next: slot + 24 * 3600 * 1000,
});
assert.deepEqual(decide(daily, slot + 3600 * 1000, null, true, true, utc), { action: "off" });
assert.deepEqual(decide(daily, slot + 3600 * 1000, null, false, false, utc), { action: "off" });

// Intervals that don't divide a day restart at the next local midnight.
const midnight15 = Date.UTC(2026, 0, 15);
const midnight16 = Date.UTC(2026, 0, 16);
const hour = 3600 * 1000;
const every420: When = { kind: "every", minutes: 420 };
assert.equal(nextRun(every420, midnight15 + 21 * hour, utc), midnight16);
assert.equal(nextRun(every420, midnight16 - 1, utc), midnight16);
assert.equal(nextRun(every420, midnight16, utc), midnight16 + 7 * hour);
assert.deepEqual(decide(every420, midnight16, midnight15 + 21 * hour, true, false, utc), { action: "fire", slot: midnight16 });
const every1000: When = { kind: "every", minutes: 1000 };
assert.equal(nextRun(every1000, midnight15 + 17 * hour, utc), midnight16);

// Across DST the next midnight is the local one: a 23 hour and a 25 hour day.
const every1440: When = { kind: "every", minutes: 1440 };
const springDay = Date.UTC(2026, 2, 8, 5);
assert.equal(nextRun(every1440, springDay, us), Date.UTC(2026, 2, 9, 4));
const fallDay = Date.UTC(2026, 10, 1, 4);
assert.equal(nextRun(every1440, fallDay, us), fallDay + 24 * hour);
assert.equal(nextRun(every1440, fallDay + 24 * hour, us), Date.UTC(2026, 10, 2, 5));

console.log("check-schedule ok");
