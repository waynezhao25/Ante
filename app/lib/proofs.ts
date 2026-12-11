import type { ProfileIdentity } from "./profiles";

export type Status = "pending" | "approved" | "rejected";
export type MemberCheckIn = {
  memberId: string;
  label: string;
  profile?: ProfileIdentity;
  mine: boolean;
  pending: number;
  approved: number;
  rejected: number;
};
export type Pact = { id: string; name: string; frequency: string; checkIns: MemberCheckIn[] };
export type Proof = {
  pactId: string;
  id: string;
  author: string;
  authorProfile?: ProfileIdentity;
  posted?: boolean;
  mine: boolean;
  problem: string;
  number: string;
  difficulty: string;
  text: string;
  submittedAt: string;
  status: Status;
  image?: string;
  video?: string;
  review?: string;
};
export type View = "overview" | "history" | "reviews";
export const PROOF_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PROOF_VIDEO_MAX_BYTES = 12 * 1024 * 1024;
export const TIMEZONE = "America/Los_Angeles";
const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TIMEZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export function dayKey(date: string | Date) {
  const parts = dayFormatter.formatToParts(new Date(date));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export const dateLabel = (date: string) => dateFormatter.format(new Date(date));
