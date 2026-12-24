/** Highlight rules for the mail list: bold the row, or add a small label. Never colours. */
import type { ListMessage } from "./types";
import { tagLabel } from "./Menus";

export type HighlightField = "from" | "to" | "tag" | "account";
export type Highlight = { match: HighlightField; value: string; style: "bold" | "tag" };

export const FIELD_LABEL: Record<HighlightField, string> = { from: "From", to: "To", tag: "Tag", account: "Account" };
export const FIELDS = Object.keys(FIELD_LABEL) as HighlightField[];
export const MAX_RULES = 50, MAX_VALUE = 200;

/** One rule as a sentence: "From contains billing → bold". */
export function ruleLine(r: Highlight): string {
  return `${FIELD_LABEL[r.match]} contains ${r.value} → ${r.style}`;
}

/** Why a rule cannot be added, or null. Same limits as the server. */
export function ruleError(rules: Highlight[], value: string): string | null {
  const v = value.trim();
  if (!v) return "Type the text to look for.";
  if (v.length > MAX_VALUE) return `Use at most ${MAX_VALUE} characters.`;
  if (/[\p{Cc}\p{Cf}]/u.test(v)) return "That text has a character that can't be used.";
  if (rules.length >= MAX_RULES) return `You can have at most ${MAX_RULES} rules.`;
  return null;
}

const has = (hay: string, v: string) => hay.toLowerCase().includes(v.toLowerCase());

/** What the rules do to one row: bold or not, and the labels to show (the rule's own text). */
export function highlightFor(rules: Highlight[], m: ListMessage, account: string): { bold: boolean; labels: string[] } {
  let bold = false;
  const labels: string[] = [];
  for (const r of rules) {
    const hit = r.match === "from" ? has(`${m.from.name} ${m.from.email}`, r.value)
      : r.match === "to" ? m.to.some((a) => has(`${a.name} ${a.email}`, r.value))
      : r.match === "tag" ? (m.tags ?? []).some((t) => has(t, r.value) || has(tagLabel(t), r.value))
      : has(account, r.value);
    if (!hit) continue;
    if (r.style === "bold") bold = true;
    else if (!labels.includes(r.value)) labels.push(r.value);
  }
  return { bold, labels };
}
