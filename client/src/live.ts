import type { ListMessage } from "./types";

export const REFRESH_MS = 60_000;

/**
 * Merge a fresh first page into the list on screen: new messages appear in date order,
 * flags of messages already shown are updated, nothing already loaded is dropped
 * (older pages stay), and nothing moves if nothing changed.
 */
export function mergeFresh(current: ListMessage[], fresh: ListMessage[]): ListMessage[] {
  const byId = new Map(fresh.map((m) => [m.id, m]));
  let changed = false;
  const updated = current.map((m) => {
    const f = byId.get(m.id);
    if (!f || (f.unread === m.unread && f.flagged === m.flagged && f.answered === m.answered)) return m;
    changed = true;
    return { ...m, unread: f.unread, flagged: f.flagged, answered: f.answered };
  });
  const have = new Set(current.map((m) => m.id));
  const added = fresh.filter((m) => !have.has(m.id));
  if (!added.length) return changed ? updated : current;
  const d = (x: ListMessage) => x.date ?? "";
  return [...added, ...updated].sort((a, b) => (d(a) < d(b) ? 1 : d(a) > d(b) ? -1 : 0));
}
