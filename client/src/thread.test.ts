import { describe, expect, it } from "vitest";
import { groupConversations, singles } from "./thread";
import type { ListMessage } from "./types";

const m = (id: string, date: string, mid: string, irt = "", subject = "s", p: Partial<ListMessage> = {}) =>
  ({ id, date, message_id: mid, in_reply_to: irt, subject, unread: false, flagged: false, from: { name: "", email: "" } } as unknown as ListMessage & typeof p);

describe("conversations", () => {
  const a = m("a", "2026-12-01T10:00:00Z", "<1@x>");
  const b = m("b", "2026-12-02T10:00:00Z", "<2@x>", "<1@x>");
  const c = m("c", "2026-12-03T10:00:00Z", "<3@x>", "<2@x>");
  const f1 = m("f1", "2026-12-04T10:00:00Z", "<f1@x>", "", "Invoice");
  const f2 = m("f2", "2026-12-05T10:00:00Z", "<f2@x>", "", "Invoice");

  it("chains replies, keyed by the oldest message, in the server's order", () => {
    const out = groupConversations([f2, f1, c, b, a]);
    expect(out.map((x) => x.key)).toEqual(["f2", "f1", "a"]);
    const t = out[2]!;
    expect(t.members.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(t.latest.id).toBe("c");
  });
  it("never groups by subject", () => {
    expect(groupConversations([f1, f2])).toHaveLength(2);
  });
  it("a reply whose original isn't loaded stays on its own", () => {
    expect(groupConversations([c])).toHaveLength(1);
  });
  it("unread and flagged if any member is", () => {
    const out = groupConversations([a, { ...b, unread: true }, { ...c, flagged: true }]);
    expect(out[0]).toMatchObject({ unread: true, flagged: true });
  });
  it("ignores junk and self references", () => {
    const self = m("s", "2026-12-01T10:00:00Z", "<s@x>", "<s@x> garbage <nope>");
    expect(groupConversations([self, a])).toHaveLength(2);
  });
  it("singles keeps one row per message", () => {
    expect(singles([a, b, c]).map((x) => x.key)).toEqual(["a", "b", "c"]);
  });
});
