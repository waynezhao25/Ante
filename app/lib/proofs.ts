export type Status = "pending" | "approved" | "rejected";
export type Pact = { id: string; name: string; target: number };
export const leetcode: Pact = { id: "leetcode", name: "LeetCode", target: 2 };
export type Proof = {
  pactId?: string;
  id: string;
  author: string;
  problem: string;
  number: string;
  difficulty: string;
  text: string;
  submittedAt: string;
  status: Status;
  image?: string;
  review?: string;
  analysis?: string;
};
export type View = "overview" | "history" | "reviews";
export const STORAGE_KEY = "locked-in-demo-v1";
export const TIMEZONE = "America/Los_Angeles";
export const members = ["Wayne", "Alex", "Jamie", "Sam"];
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

export function seedProofs(): Proof[] {
  const now = new Date();
  const earlier = new Date(now.getTime() - 86400000).toISOString();
  return [
    {
      id: "sample-1",
      author: "Wayne",
      problem: "Two Sum",
      number: "1",
      difficulty: "Easy",
      text: "I keep a map of each number and its index. For each value, I look for target minus that value in the map. If it exists, I return the two indices; otherwise I add the current value. Time: O(n). Space: O(n).",
      submittedAt: now.toISOString(),
      status: "pending",
      analysis:
        "Uses a hash map to find the complement in one pass. The explanation includes time and space complexity.",
    },
    {
      id: "sample-2",
      author: "Alex",
      problem: "Valid Parentheses",
      number: "20",
      difficulty: "Easy",
      text: "Push opening brackets onto a stack. For a closing bracket, check that the stack's top is the matching opening bracket, then pop it. Reject a mismatch or an empty stack. The stack must be empty at the end. Time: O(n). Space: O(n).",
      submittedAt: now.toISOString(),
      status: "pending",
      analysis:
        "Describes a stack-based solution, including mismatched brackets and the final empty-stack check.",
    },
    {
      id: "sample-3",
      author: "Jamie",
      problem: "Group Anagrams",
      number: "49",
      difficulty: "Medium",
      text: "Sort each word and use that sorted string as a map key. Words with the same sorted key are grouped together. Return the map values. For n words of maximum length k: O(n · k log k) time and O(n · k) space.",
      submittedAt: now.toISOString(),
      status: "approved",
      review: "Sam: Clear explanation of the grouping key.",
      analysis:
        "Groups words by a sorted-string key and explains the sorting cost.",
    },
    {
      id: "sample-4",
      author: "Sam",
      problem: "Best Time to Buy and Sell Stock",
      number: "121",
      difficulty: "Easy",
      text: "Track the lowest price so far and the best profit. At each price, update the minimum, then compare price minus minimum against the best profit. Time: O(n). Space: O(1).",
      submittedAt: earlier,
      status: "pending",
      analysis: "Tracks a running minimum and best profit in a single pass.",
    },
    {
      id: "sample-5",
      author: "Wayne",
      problem: "Contains Duplicate",
      number: "217",
      difficulty: "Easy",
      text: "Add numbers to a set. If a number is already present, return true. Otherwise, after scanning all numbers, return false. Time: O(n) average. Space: O(n).",
      submittedAt: earlier,
      status: "approved",
      review: "Alex: Looks good — the set handles this nicely.",
      analysis: "Uses a set for membership checks and includes complexity.",
    },
  ];
}

export function isProof(value: unknown): value is Proof {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return (
    [
      "id",
      "author",
      "problem",
      "number",
      "difficulty",
      "text",
      "submittedAt",
    ].every((key) => typeof p[key] === "string") &&
    ["pending", "approved", "rejected"].includes(String(p.status)) &&
    Number.isFinite(Date.parse(String(p.submittedAt))) &&
    ["image", "review", "analysis"].every(
      (key) => p[key] === undefined || typeof p[key] === "string",
    )
  );
}
