import { describe, expect, it } from "vitest";
import { ACTION_LABELS, ACTION_ORDER, DEFAULT_KEYS, effectiveKeys, keyAction, keyError, keyString } from "./keyboard";
import { highlightFor, ruleError, ruleLine, type Highlight } from "./highlights";
import { parseHighlights, parseShortcuts } from "./api";
import type { ListMessage } from "./types";

describe("keyAction with a custom map", () => {
  it("uses the new key and leaves the old one free", () => {
    const custom = { archive: "q" };
    expect(keyAction({ key: "q" }, custom)).toBe("archive");
    expect(keyAction({ key: "e" }, custom)).toBeNull();
    expect(keyAction({ key: "e" })).toBe("archive");
  });
  it("reads Shift, Ctrl/⌘ and named keys", () => {
    expect(keyAction({ key: "J", shiftKey: true }, { archive: "Shift+j" })).toBe("archive");
    expect(keyAction({ key: "j" }, { archive: "Shift+j" })).toBe("next");
    expect(keyAction({ key: "k", ctrlKey: true }, { undo: "Mod+k", palette: "Mod+z" })).toBe("undo");
    expect(keyAction({ key: "Enter" }, { open: "Delete" })).toBeNull();
    expect(keyAction({ key: "?", shiftKey: true })).toBe("help");      // Shift is part of "?" and "#"
    expect(keyAction({ key: "#", shiftKey: true })).toBe("trash");
  });
  it("keeps the fixed keys", () => {
    const custom = { next: "n", trash: "d" };
    expect(keyAction({ key: "ArrowDown" }, custom)).toBe("next");
    expect(keyAction({ key: "Delete" }, custom)).toBe("trash");
    expect(keyAction({ key: "ContextMenu" }, custom)).toBe("menu");
    expect(keyAction({ key: "Escape" }, custom)).toBe("escape");
    expect(keyAction({ key: "n", target: { tagName: "INPUT" } }, custom)).toBeNull();
  });
  it("never lets Alt or an unbound Ctrl/⌘ key fire a shortcut", () => {
    expect(keyAction({ key: "e", altKey: true })).toBeNull();
    expect(keyAction({ key: "w", metaKey: true }, { archive: "w" })).toBeNull();
  });
  it("has a label and a default for every action, and no default clashes", () => {
    for (const a of ACTION_ORDER) expect(ACTION_LABELS[a]).toBeTruthy();
    expect(new Set(Object.values(DEFAULT_KEYS)).size).toBe(ACTION_ORDER.length);
    expect(keyString({ key: "A", shiftKey: true })).toBe("Shift+a");
    expect(effectiveKeys({ archive: "q" }).archive).toBe("q");
  });
});

describe("conflicts and reserved keys", () => {
  it("names the action that already uses the key", () => {
    expect(keyError({}, "reply", "e")).toBe("Already used by Archive. Press another key or Esc.");
    expect(keyError({ archive: "q" }, "reply", "q")).toBe("Already used by Archive. Press another key or Esc.");
    expect(keyError({ archive: "q" }, "reply", "e")).toBeNull();            // the old key is free again
    expect(keyError({}, "trash", "ArrowUp")).toBe("Already used by Previous. Press another key or Esc.");
    expect(keyError({}, "archive", "e")).toBeNull();                         // same action, same key
  });
  it("keeps Enter for Open and refuses Escape with Shift", () => {
    for (const k of ["Enter", "Shift+Enter"]) expect(keyError({}, "archive", k), k).toMatch(/keeps that key/);
    expect(keyError({}, "open", "Shift+Enter")).toBeNull();
    expect(keyError({ open: "o" }, "open", "Enter")).toBeNull();
    expect(keyError({}, "archive", "Shift+Escape")).toMatch(/keeps that key/);
  });
  it("refuses keys the browser keeps", () => {
    for (const k of ["Mod+w", "Mod+t", "Mod+n", "Mod+q", "Mod+l", "Mod+r", "Mod+Shift+t", "Mod+1", "Alt+q", "Escape"]) {
      expect(keyError({}, "archive", k), k).toMatch(/keeps that key/);
    }
    expect(keyError({}, "archive", "Space")).toMatch(/cannot be a shortcut/);
    expect(keyError({}, "archive", "")).toMatch(/cannot be a shortcut/);
  });
});

describe("highlights", () => {
  const m = { from: { name: "Billing Team", email: "billing@lab.test" }, to: [{ name: "", email: "me@lab.test" }], tags: ["$label1"] } as unknown as ListMessage;
  const rule = (match: Highlight["match"], value: string, style: Highlight["style"] = "bold"): Highlight => ({ match, value, style });
  it("matches each field, ignoring case", () => {
    expect(highlightFor([rule("from", "BILLING")], m, "Work").bold).toBe(true);
    expect(highlightFor([rule("to", "me@")], m, "Work").bold).toBe(true);
    expect(highlightFor([rule("tag", "important")], m, "Work").bold).toBe(true);     // $label1 reads "Important"
    expect(highlightFor([rule("account", "work")], m, "Work").bold).toBe(true);
    expect(highlightFor([rule("from", "invoice"), rule("account", "home")], m, "Work")).toEqual({ bold: false, labels: [] });
  });
  it("tag rules give the rule's own text, once", () => {
    expect(highlightFor([rule("from", "billing", "tag"), rule("to", "me@", "tag"), rule("from", "billing", "tag")], m, "Work"))
      .toEqual({ bold: false, labels: ["billing", "me@"] });
  });
  it("reads as one line, and refuses bad rules", () => {
    expect(ruleLine(rule("from", "billing"))).toBe("From contains billing → bold");
    expect(ruleError([], "  ")).toBeTruthy();
    expect(ruleError([], "a\nb")).toBeTruthy();
    for (const bad of ["a\u202Eb", "a\u2066b", "a\u0085b"]) expect(ruleError([], bad), bad).toBeTruthy();
    expect(ruleError([], "x".repeat(201))).toBeTruthy();
    expect(ruleError(Array(50).fill(rule("from", "x")), "y")).toBeTruthy();
    expect(ruleError([], "ok")).toBeNull();
  });
  it("drops anything the contract does not allow when reading the server's answer", () => {
    expect(parseShortcuts({ archive: "q", nope: "x", reply: 3 })).toEqual({ archive: "q" });
    expect(parseShortcuts([1])).toEqual({});
    expect(parseHighlights([rule("from", "a"), { match: "subject", value: "x", style: "bold" }, { match: "from", value: "x", style: "red" }, null])).toEqual([rule("from", "a")]);
    expect(parseHighlights("x")).toEqual([]);
  });
});
