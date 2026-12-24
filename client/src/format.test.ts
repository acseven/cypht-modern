import { describe, expect, it } from "vitest";
import { displayName, fileSize, hardenLinks, initials, listDate, messageDocument, monogram } from "./format";

describe("format", () => {
  it.each([["Studio", "ST"], ["Work", "WO"], ["Personal", "PE"], ["Gmail", "GM"], ["", "?"]])("monogram %s", (n, m) => expect(monogram(n)).toBe(m));
  it.each([["Maya Chen", "MC"], ["Ünïcödé Sender", "ÜS"], ["madonna", "MA"], ["   ", "?"]])("initials %s", (n, m) => expect(initials(n)).toBe(m));

  it("formats list dates relative to now", () => {
    const now = new Date(2026, 11, 20, 12, 0);
    expect(listDate(new Date(2026, 11, 20, 9, 14).toISOString(), now, "en-GB")).toBe("09:14");
    expect(listDate(new Date(2026, 11, 19, 9, 0).toISOString(), now, "en-GB")).toBe("Yesterday");
    expect(listDate(new Date(2026, 11, 16, 9, 0).toISOString(), now, "en-GB")).toBe("Wed");
    expect(listDate(new Date(2026, 10, 2, 9, 0).toISOString(), now, "en-GB")).toBe("2 Nov");
    expect(listDate(new Date(2025, 0, 5).toISOString(), now, "en-GB")).toBe("5 Jan 2025");
    expect(listDate(null, now)).toBe("");
    expect(listDate("garbage", now)).toBe("");
  });

  it("falls back for senders without a name", () => {
    expect(displayName({ name: "", email: "a@b.c" })).toBe("a@b.c");
    expect(displayName({ name: "", email: "" })).toBe("Unknown sender");
  });

  it.each([[18, "18 B"], [2048, "2 KB"], [1_800_000, "1.7 MB"]])("file size %d", (b, s) => expect(fileSize(b)).toBe(s));

  it("wraps message HTML with its own restrictive CSP", () => {
    const doc = messageDocument("<p>x</p>");
    expect(doc).toContain("default-src 'none'");
    expect(doc).not.toMatch(/script-src/);
    expect(doc).toContain('<base target="_blank">');
  });

  it("hardens links: new tab, no opener or referrer, real address as title, unsafe schemes dropped", () => {
    const doc = new DOMParser().parseFromString('<a href="https://evil.example/login">bank.example</a><a href="javascript:alert(1)">x</a><a href="mailto:a@b.c">m</a><a href="data:text/html,x">d</a>', "text/html");
    expect(hardenLinks(doc)).toBe(2);
    const [a, js, mail, data] = Array.from(doc.querySelectorAll("a"));
    expect([a!.target, a!.rel, a!.title]).toEqual(["_blank", "noopener noreferrer", "https://evil.example/login"]);
    expect(js!.hasAttribute("href")).toBe(false);
    expect(mail!.getAttribute("href")).toBe("mailto:a@b.c");
    expect(data!.hasAttribute("href")).toBe(false);
  });

  it("message document sets no-referrer", () => {
    expect(messageDocument("x")).toContain('name="referrer" content="no-referrer"');
  });

});
