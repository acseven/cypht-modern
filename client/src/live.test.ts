import { describe, expect, it } from "vitest";
import { mergeFresh } from "./live";
import type { ListMessage } from "./types";

const m = (id: string, date: string, p: Partial<ListMessage> = {}): ListMessage => ({
  id, account: "a", folder: "494e424f58", uid: id, from: { name: "X", email: "x@x" }, to: [], subject: id, date, preview: "",
  size: 1, unread: false, flagged: false, answered: false, draft: false, has_attachment: false, important: false, message_id: "", in_reply_to: "", ...p,
} as ListMessage);

describe("mergeFresh", () => {
  const cur = [m("3", "2026-12-20T10:00:00Z"), m("2", "2026-12-19T10:00:00Z"), m("1", "2026-12-01T10:00:00Z")];
  it("returns the same array when nothing changed", () => {
    expect(mergeFresh(cur, [cur[0]!, cur[1]!])).toBe(cur);
  });
  it("adds new mail in date order and keeps older loaded pages", () => {
    const out = mergeFresh(cur, [m("4", "2026-12-20T12:00:00Z"), cur[0]!]);
    expect(out.map((x) => x.id)).toEqual(["4", "3", "2", "1"]);
  });
  it("updates flags changed elsewhere", () => {
    const out = mergeFresh(cur, [m("3", "2026-12-20T10:00:00Z", { unread: true, flagged: true })]);
    expect(out[0]).toMatchObject({ id: "3", unread: true, flagged: true });
    expect(out[1]).toBe(cur[1]);
  });
});
