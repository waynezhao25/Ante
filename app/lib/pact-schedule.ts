import { dayKey, type DayStatus, type MemberCheckIn, type Status } from "./proofs";

const dayMs = 86_400_000;
const dayEpoch = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, count: number) => new Date(dayEpoch(day) + count * dayMs).toISOString().slice(0, 10);

export type ScheduleRow = { first_day: string | null; tracking_from: string; time_zone: string; frequency: string; days: number; started: string };

export function scheduleFromRow(row: ScheduleRow): PactSchedule {
  return {
    firstDay: row.first_day ?? dayKey(Number(row.started), row.time_zone),
    trackingFrom: row.tracking_from,
    timeZone: row.time_zone,
    frequency: row.frequency,
    days: row.days,
  };
}

export type PactSchedule = { firstDay: string; trackingFrom: string; timeZone: string; frequency: string; days: number };

const weeklyOffsets: Record<string, number[]> = {
  "Once a week": [0],
  "Twice a week": [0, 3],
  "Three times a week": [0, 2, 4],
};

export function isScheduled(schedule: PactSchedule, day: string) {
  const elapsed = (dayEpoch(day) - dayEpoch(schedule.firstDay)) / dayMs;
  if (elapsed < 0 || elapsed >= schedule.days) return false;
  const offsets = weeklyOffsets[schedule.frequency];
  return offsets ? offsets.includes(elapsed % 7) : schedule.frequency !== "Every other day" || elapsed % 2 === 0;
}

export function memberStart(schedule: PactSchedule, joinedAt: string | null) {
  const afterJoin = joinedAt === null ? schedule.trackingFrom : addDays(dayKey(Number(joinedAt), schedule.timeZone), 1);
  return [schedule.firstDay, schedule.trackingFrom, afterJoin].sort().at(-1)!;
}

export function pactCutoff(day: string, timeZone: string) {
  const nextDate = addDays(day, 1);
  const utc = dayEpoch(nextDate);
  // Find the first instant of the next local date, including across DST offset changes.
  let before = utc - dayMs;
  let after = utc + dayMs;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (dayKey(middle, timeZone) < nextDate) before = middle;
    else after = middle;
  }
  return after;
}

export const reviewDeadline = (cutoff: number) => cutoff + dayMs;

export function checkInProgress(
  schedule: PactSchedule,
  startDay: string,
  today: string,
  now: number,
  statusesByDay: Map<string, Status[]>,
  cutoffs: Map<string, number>,
): Pick<MemberCheckIn, "dayStatus" | "streak" | "missed" | "lastResult"> {
  let dayStatus: DayStatus = "off_schedule";
  let streak = 0;
  let missed = 0;
  let lastResult: MemberCheckIn["lastResult"];
  const lastDay = addDays(schedule.firstDay, schedule.days - 1);
  for (let day = startDay; day <= today && day <= lastDay; day = addDays(day, 1)) {
    if (!isScheduled(schedule, day)) continue;
    const statuses = statusesByDay.get(day) ?? [];
    let status: Exclude<DayStatus, "off_schedule">;
    if (statuses.includes("approved")) status = "completed";
    else if (!statuses.length) status = day === today ? "open" : "missed";
    else {
      let cutoff = cutoffs.get(day);
      if (cutoff === undefined) {
        cutoff = pactCutoff(day, schedule.timeZone);
        cutoffs.set(day, cutoff);
      }
      status = now < reviewDeadline(cutoff) ? "pending" : statuses.every((proof) => proof === "rejected")
        ? "not_completed" : "unverified";
    }
    if (day === today) dayStatus = status;
    else if (status !== "open") lastResult = { day, status };
    if (status === "completed") streak++;
    if (status === "missed" || status === "not_completed") {
      streak = 0;
      if (status === "missed") missed++;
    }
  }
  return { dayStatus, streak, missed, lastResult };
}
