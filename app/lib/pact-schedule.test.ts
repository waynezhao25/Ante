import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInProgress, isScheduled, memberStart, pactCutoff, reviewDeadline } from "./pact-schedule";

const schedule = {
  firstDay: "2026-03-07", trackingFrom: "2026-03-07", timeZone: "America/Los_Angeles",
  days: 10, frequency: "Every day",
};

test("uses local midnight and a strict 24 elapsed hours across DST", () => {
  const cutoff = pactCutoff("2026-03-07", schedule.timeZone);
  assert.equal(new Date(cutoff).toISOString(), "2026-03-08T08:00:00.000Z");
  assert.equal(new Date(reviewDeadline(cutoff)).toISOString(), "2026-03-09T08:00:00.000Z");
  assert.equal(new Date(pactCutoff("2026-03-08", schedule.timeZone)).toISOString(), "2026-03-09T07:00:00.000Z");
  assert.equal(new Date(pactCutoff("2026-11-01", schedule.timeZone)).toISOString(), "2026-11-02T08:00:00.000Z");
});

test("anchors weekly offsets and starts a member after the joining date", () => {
  const dates = ["2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-14"];
  for (const [frequency, expected] of [
    ["Once a week", [dates[0], dates[5]]],
    ["Twice a week", [dates[0], dates[3], dates[5]]],
    ["Three times a week", [dates[0], dates[2], dates[4], dates[5]]],
    ["Every other day", [dates[0], dates[2], dates[4]]],
  ] as const) {
    assert.deepEqual(dates.filter((date) => isScheduled({ ...schedule, frequency }, date)), expected);
  }
  const start = memberStart(schedule, String(Date.parse("2026-03-08T07:59:59Z")));
  assert.equal(start, "2026-03-08");
});

test("counts completed days once, preserves streak across unverified, and resets on not completed or missed", () => {
  const statuses = new Map([
    ["2026-03-07", ["approved", "approved"]],
    ["2026-03-08", ["pending"]],
    ["2026-03-09", ["rejected"]],
  ] as const);
  const days = new Map([...statuses].map(([day, values]) => [day, [...values]]));
  const read = (today: string, iso: string) => checkInProgress(schedule, schedule.firstDay, today, Date.parse(iso), days, new Map());
  assert.deepEqual(read("2026-03-09", "2026-03-09T07:59:59Z").lastResult, { day: "2026-03-08", status: "pending" });
  const unresolved = read("2026-03-10", "2026-03-10T07:00:00Z");
  assert.equal(unresolved.streak, 1);
  const rejected = read("2026-03-11", "2026-03-11T07:00:00Z");
  assert.equal(rejected.streak, 0);
  assert.equal(rejected.missed, 1);
  assert.deepEqual(rejected.lastResult, { day: "2026-03-10", status: "missed" });
  const unverified = checkInProgress({ ...schedule, days: 2 }, schedule.firstDay, "2026-03-10",
    Date.parse("2026-03-10T07:00:00Z"), days, new Map());
  assert.deepEqual(unverified.lastResult, { day: "2026-03-08", status: "unverified" });
  assert.equal(unverified.streak, 1);
  assert.equal(unverified.missed, 0);
});
