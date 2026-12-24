import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, parsePrefs } from "./prefs";
import { keyAction } from "./keyboard";
import { initialsOf } from "./ProfileMenu";

describe("prefs", () => {
  it("defaults when nothing or garbage is stored", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("not json")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("[1,2]")).toEqual(DEFAULT_PREFS);
  });
  it("keeps valid values and drops invalid ones", () => {
    const p = parsePrefs(JSON.stringify({ view: "compact", theme: "dark", markRead: "never", expanded: ["work", "<x>", 3, "a b"], listWidth: 5000 }));
    expect(p).toEqual({ view: "compact", theme: "dark", markRead: "never", expanded: ["work"], openFolders: [], listWidth: 720, threads: true, lightMail: true, textSize: "default", readingPane: "right", swipeLeft: "trash", swipeRight: "archive" });
    expect(parsePrefs(JSON.stringify({ readingPane: "below", swipeLeft: "snooze", swipeRight: "evil" }))).toMatchObject({ readingPane: "below", swipeLeft: "snooze", swipeRight: "archive" });
    expect(parsePrefs(JSON.stringify({ textSize: "larger" })).textSize).toBe("larger");
    expect(parsePrefs(JSON.stringify({ textSize: "huge" })).textSize).toBe("default");
    expect(parsePrefs(JSON.stringify({ listWidth: "wide" })).listWidth).toBeNull();
    expect(parsePrefs(JSON.stringify({ listWidth: null })).listWidth).toBeNull();
    expect(parsePrefs(JSON.stringify({ view: "huge", theme: "pink", markRead: "sometimes" }))).toEqual(DEFAULT_PREFS);
  });
  it("shows messages on a light background unless stored false", () => {
    expect(DEFAULT_PREFS.lightMail).toBe(true);
    expect(parsePrefs(JSON.stringify({ lightMail: false })).lightMail).toBe(false);
    expect(parsePrefs(JSON.stringify({ lightMail: "no" })).lightMail).toBe(true);
  });
  it("caps the remembered accounts", () => {
    const many = Array.from({ length: 80 }, (_, i) => `a${i}`);
    expect(parsePrefs(JSON.stringify({ expanded: many })).expanded).toHaveLength(50);
  });
  it("keeps well-formed open folders, drops junk, keeps the last 200", () => {
    expect(parsePrefs(JSON.stringify({ openFolders: ["a:494e", "no colon", "a b:494e", "a:", ":494e", "a:xyz", 5, "ok:0a1b"] })).openFolders).toEqual(["a:494e", "ok:0a1b"]);
    const many = Array.from({ length: 260 }, (_, i) => `a${i}:494e`);
    const kept = parsePrefs(JSON.stringify({ openFolders: many })).openFolders;
    expect(kept).toHaveLength(200);
    expect(kept[0]).toBe("a60:494e");
    expect(kept.at(-1)).toBe("a259:494e");
  });
});

describe("keyboard", () => {
  const input = { tagName: "INPUT" };
  it("maps keys", () => {
    expect(keyAction({ key: "j" })).toBe("next");
    expect(keyAction({ key: "ArrowUp" })).toBe("prev");
    expect(keyAction({ key: "u" })).toBe("toggleUnread");
    expect(keyAction({ key: "s" })).toBe("toggleFlag");
    expect(keyAction({ key: "?" })).toBe("help");
    expect(keyAction({ key: "x" })).toBe("check");
    expect(keyAction({ key: "q" })).toBeNull();
    expect(keyAction({ key: "e" })).toBe("archive");
    expect(keyAction({ key: "z", metaKey: true })).toBe("undo");
    expect(keyAction({ key: "F10", shiftKey: true })).toBe("menu");
  });
  it("leaves typing and browser shortcuts alone", () => {
    expect(keyAction({ key: "j", target: input })).toBeNull();
    expect(keyAction({ key: "s", target: { tagName: "DIV", isContentEditable: true } })).toBeNull();
    expect(keyAction({ key: "s", metaKey: true })).toBeNull();
    expect(keyAction({ key: "j", ctrlKey: true })).toBeNull();
    expect(keyAction({ key: "k", ctrlKey: true })).toBe("palette");
  });
  it("Escape always works", () => {
    expect(keyAction({ key: "Escape", target: input })).toBe("escape");
  });
});

describe("initials", () => {
  it("derives initials from the user name", () => {
    expect(initialsOf("alex@work.example")).toBe("AL");
    expect(initialsOf("labuser")).toBe("LA");
    expect(initialsOf("")).toBe("?");
  });
});

import { snoozePresets, utcStamp } from "./Menus";
describe("snooze presets", () => {
  it("offers sensible local times", () => {
    const wed = new Date(2026, 11, 16, 10, 0);   // Wednesday 10:00
    const p = snoozePresets(wed);
    expect(p.map((x) => x.id)).toEqual(["later", "tomorrow", "weekend", "week"]);
    expect(p[0]!.at.getHours()).toBe(18);
    expect(p[2]!.at.getDay()).toBe(6);
    expect(p[3]!.at.getDay()).toBe(1);
    const late = snoozePresets(new Date(2026, 11, 16, 17, 30));
    expect(late[0]!.id).toBe("tomorrow");
    const sat = snoozePresets(new Date(2026, 11, 19, 10, 0));
    expect(sat.some((x) => x.id === "weekend")).toBe(false);
    expect(utcStamp(new Date(Date.UTC(2026, 0, 2, 3, 4)))).toBe("202601020304");
  });
});
