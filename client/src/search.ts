import type { SearchQuery } from "./types";

/** The one token grammar shared by parseSearch and the filter helpers. */
const TOKEN = /(\w+):(?:"([^"]*)"|(\S+))|"([^"]*)"|(\S+)/g;
const WHEN_VALUES = new Set(["today", "yesterday", "7d", "30d", "3m", "12m"]);

/** Local-time YYYY-MM-DD (never toISOString). */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Same day n months back; a missing day lands on the month's last (31 May - 3m → 28/29 Feb). */
const addMonths = (d: Date, n: number) => {
  const m = d.getMonth() + n;
  return new Date(d.getFullYear(), m, Math.min(d.getDate(), new Date(d.getFullYear(), m + 1, 0).getDate()));
};
/** Date range a valid `when:` value stands for, or undefined for anything else. */
const whenDates = (value: string, now: Date): { since: string; before?: string } | undefined => {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (value === "today") return { since: ymd(day) };
  if (value === "yesterday") return { since: ymd(addDays(day, -1)), before: ymd(day) };
  if (value === "7d") return { since: ymd(addDays(day, -6)) };
  if (value === "30d") return { since: ymd(addDays(day, -29)) };
  if (value === "3m") return { since: ymd(addMonths(day, -3)) };
  if (value === "12m") return { since: ymd(addMonths(day, -12)) };
  return undefined;
};

/**
 * Parse what the person types in the search box:
 *   from:emma  to:work  subject:"phase 3"  tag:urgent  is:unread  is:flagged  has:attachment
 *   after:2026-12-01  before:2026-12-31  anything else → full text
 * `when:` counts back from the day the search runs (so saved searches keep rolling), local dates.
 * Unknown operators are searched as text, so nothing typed is silently dropped.
 */
export function parseSearch(input: string, now: Date = new Date()): SearchQuery {
  const q: SearchQuery = {};
  const text: string[] = [];
  for (const m of input.matchAll(TOKEN)) {
    const key = m[1]?.toLowerCase();
    const val = (m[2] ?? m[3] ?? "").trim();
    if (key) {
      if (key === "from" || key === "to" || key === "subject") q[key] = [q[key], val].filter(Boolean).join(" ");
      else if (key === "tag" && /^[A-Za-z0-9_$.-]{1,64}$/.test(val)) q.tag = val;
      else if (key === "is" && val === "unread") q.unread = true;
      else if (key === "is" && (val === "flagged" || val === "starred")) q.flagged = true;
      else if (key === "has" && val.startsWith("attach")) q.attachment = true;
      else if ((key === "after" || key === "since") && /^\d{4}-\d{2}-\d{2}$/.test(val)) q.since = val;
      else if (key === "before" && /^\d{4}-\d{2}-\d{2}$/.test(val)) q.before = val;
      else if (key === "when") {
        const w = whenDates(val, now);
        if (w) { q.since = w.since; if (w.before) q.before = w.before; else delete q.before; }
        else text.push(m[0]);
      }
      else text.push(m[0]);
    } else {
      text.push((m[4] ?? m[5] ?? "").trim());
    }
  }
  const t = text.filter(Boolean).join(" ").slice(0, 200);
  if (t) q.text = t;
  for (const k of ["from", "to", "subject"] as const) if (q[k]) q[k] = q[k]!.slice(0, 200);
  return q;
}

export const isEmptyQuery = (q: SearchQuery) => Object.keys(q).length === 0;

export type SearchFilter = "unread" | "flagged" | "attachment";
/** Every token of that filter (`is:starred` is flagged; any `has:attach…` is attachment), then the canonical one when on. */
export function setFilter(raw: string, filter: SearchFilter, on: boolean): string {
  const kept: string[] = [];
  for (const m of raw.matchAll(TOKEN)) {
    const key = m[1]?.toLowerCase(), val = (m[2] ?? m[3] ?? "").trim();
    const drop = (filter === "unread" && key === "is" && val === "unread")
      || (filter === "flagged" && key === "is" && (val === "flagged" || val === "starred"))
      || (filter === "attachment" && key === "has" && val.startsWith("attach"));
    if (!drop) kept.push(m[0]);
  }
  if (on) kept.push(filter === "attachment" ? "has:attachment" : `is:${filter}`);
  return kept.join(" ");
}

/** Drop every valid time token (`when:`, `after:`, `since:`, `before:`), then add `when:<value>` unless empty. */
export function setWhen(raw: string, value: string): string {
  const kept: string[] = [];
  for (const m of raw.matchAll(TOKEN)) {
    const key = m[1]?.toLowerCase(), val = (m[2] ?? m[3] ?? "").trim();
    const drop = (key === "when" && WHEN_VALUES.has(val))
      || (key === "before" && /^\d{4}-\d{2}-\d{2}$/.test(val))
      || ((key === "after" || key === "since") && /^\d{4}-\d{2}-\d{2}$/.test(val));
    if (!drop) kept.push(m[0]);
  }
  if (value) kept.push(`when:${value}`);
  return kept.join(" ");
}

/** The last valid `when:` value; "custom" when other date operators are in play; else "". */
export function whenOf(raw: string): string {
  let found = "";
  for (const m of raw.matchAll(TOKEN)) {
    const key = m[1]?.toLowerCase(), val = (m[2] ?? m[3] ?? "").trim();
    if (key === "when" && WHEN_VALUES.has(val)) found = val;
  }
  if (found) return found;
  const q = parseSearch(raw);
  return q.since || q.before ? "custom" : "";
}

/** Subsequence match score for the command palette (higher is better, -1 no match). */
export function fuzzy(needle: string, hay: string): number {
  const n = needle.toLowerCase().trim(), h = hay.toLowerCase();
  if (!n) return 0;
  if (h.startsWith(n)) return 1000 - h.length;
  const at = h.indexOf(n);
  if (at >= 0) return 800 - at;
  let i = 0, score = 0, last = -1;
  for (let j = 0; j < h.length && i < n.length; j++) {
    if (h[j] === n[i]) { score += last === j - 1 ? 5 : 1; last = j; i++; }
  }
  return i === n.length ? score : -1;
}
