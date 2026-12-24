import { describe, expect, it } from "vitest";
import { fuzzy, parseSearch, setFilter, setWhen, whenOf } from "./search";

const now = new Date(2027, 4, 31); // 31 May 2027, local time

describe("search box", () => {
  it("reads operators and leaves the rest as text", () => {
    expect(parseSearch('from:emma subject:"phase 3" is:unread has:attachment bill december'))
      .toEqual({ from: "emma", subject: "phase 3", unread: true, attachment: true, text: "bill december" });
    expect(parseSearch("after:2026-12-01 before:2026-12-31 tag:urgent is:flagged"))
      .toEqual({ since: "2026-12-01", before: "2026-12-31", tag: "urgent", flagged: true });
  });
  it("keeps unknown or malformed operators as text", () => {
    expect(parseSearch("label:x after:yesterday tag:a b")).toEqual({ text: "label:x after:yesterday b", tag: "a" });
    expect(parseSearch('"exact phrase" x')).toEqual({ text: "exact phrase x" });
    expect(parseSearch("   ")).toEqual({});
  });

  describe("when:", () => {
    it("turns the six periods into local YYYY-MM-DD dates, counted back from now", () => {
      expect(parseSearch("when:today", now)).toEqual({ since: "2027-05-31" });
      expect(parseSearch("when:yesterday", now)).toEqual({ since: "2027-05-30", before: "2027-05-31" });
      expect(parseSearch("when:7d", now)).toEqual({ since: "2027-05-25" });
      expect(parseSearch("when:30d", now)).toEqual({ since: "2027-05-02" });
      expect(parseSearch("when:12m", now)).toEqual({ since: "2026-05-31" });
    });
    it("lands a missing day on the month's last", () => {
      expect(parseSearch("when:3m", now)).toEqual({ since: "2027-02-28" });
      expect(parseSearch("when:3m", new Date(2024, 4, 31))).toEqual({ since: "2024-02-29" });
    });
    it("keeps other values as text, including tricky ones", () => {
      expect(parseSearch("when:foo", now)).toEqual({ text: "when:foo" });
      expect(parseSearch("when:constructor", now)).toEqual({ text: "when:constructor" });
    });
  });

  describe("filter helpers", () => {
    it("setFilter replaces every token of that filter, quotes kept", () => {
      expect(setFilter('subject:"phase 3" is:starred', "flagged", true)).toBe('subject:"phase 3" is:flagged');
      expect(setFilter('subject:"phase 3" is:flagged', "flagged", false)).toBe('subject:"phase 3"');
      expect(setFilter("is:unread bill", "unread", false)).toBe("bill");
      expect(setFilter("x has:attachments bill", "attachment", true)).toBe("x bill has:attachment");
    });
    it("setWhen removes after:/since:/before: and every valid when:", () => {
      expect(setWhen("after:2026-01-01 before:2026-02-01 bill", "7d")).toBe("bill when:7d");
      expect(setWhen("when:7d when:foo bill", "")).toBe("when:foo bill");
    });
    it("whenOf reads the last valid when:, or custom dates, or nothing", () => {
      expect(whenOf("bill when:7d is:unread")).toBe("7d");
      expect(whenOf("after:2026-01-01 bill")).toBe("custom");
      expect(whenOf("bill is:unread")).toBe("");
    });
  });
});

describe("palette matching", () => {
  it("prefers prefixes, then substrings, then subsequences", () => {
    expect(fuzzy("inv", "Invoices")).toBeGreaterThan(fuzzy("inv", "Projects / old Invoices"));
    expect(fuzzy("nm", "New message")).toBeGreaterThan(0);
    expect(fuzzy("zz", "Inbox")).toBe(-1);
  });
});
