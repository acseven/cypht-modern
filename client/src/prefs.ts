import { useCallback, useEffect, useState } from "react";
import type { MarkReadSetting } from "./format";

/** Per-device preferences (decision: view and theme are remembered per device). */
export type Prefs = {
  view: "comfortable" | "compact";
  theme: "system" | "light" | "dark";
  markRead: MarkReadSetting;
  expanded: string[];
  /** Message list width in px on tablet and desktop; null = the layout's default. */
  listWidth: number | null;
  /** Group messages into conversations. */
  threads: boolean;
  /** Messages show on a light background, also in dark mode. */
  lightMail: boolean;
  /** Text size on this device, on top of the browser's own setting. */
  textSize: "default" | "large" | "larger";
  /** Where an opened message shows on wide screens. */
  readingPane: "right" | "below" | "off";
  /** Which folders are open in the sidebar tree: `<account id>:<path hex>` entries. */
  openFolders: string[];
  /** What a swipe does on touch screens. */
  swipeLeft: SwipeAction;
  swipeRight: SwipeAction;
};
export type SwipeAction = "trash" | "archive" | "read" | "flag" | "snooze" | "none";
export const SWIPE_ACTIONS: { value: SwipeAction; label: string }[] = [
  { value: "archive", label: "Archive" }, { value: "trash", label: "Trash" }, { value: "read", label: "Read or unread" },
  { value: "flag", label: "Flag" }, { value: "snooze", label: "Snooze" }, { value: "none", label: "Nothing" },
];
const isSwipe = (v: unknown): v is SwipeAction => SWIPE_ACTIONS.some((a) => a.value === v);

export const LIST_MIN = 280;
export const LIST_MAX = 720;
export const clampListWidth = (w: number) => Math.round(Math.min(LIST_MAX, Math.max(LIST_MIN, w)));

export const DEFAULT_PREFS: Prefs = { view: "comfortable", theme: "system", markRead: "delay", expanded: [], openFolders: [], listWidth: null, threads: true, lightMail: true, textSize: "default", readingPane: "right", swipeLeft: "trash", swipeRight: "archive" };
const KEY = "modern.prefs";

/** Parse stored preferences defensively: unknown values fall back to defaults. */
export function parsePrefs(raw: string | null): Prefs {
  let v: Record<string, unknown> = {};
  try { const p = raw ? JSON.parse(raw) : {}; if (p && typeof p === "object") v = p as Record<string, unknown>; } catch { /* default */ }
  return {
    view: v.view === "compact" ? "compact" : "comfortable",
    theme: v.theme === "light" || v.theme === "dark" ? v.theme : "system",
    markRead: v.markRead === "immediately" || v.markRead === "never" ? v.markRead : "delay",
    threads: v.threads !== false,
    lightMail: v.lightMail !== false,
    textSize: v.textSize === "large" || v.textSize === "larger" ? v.textSize : "default",
    readingPane: v.readingPane === "below" || v.readingPane === "off" ? v.readingPane : "right",
    swipeLeft: isSwipe(v.swipeLeft) ? v.swipeLeft : "trash",
    swipeRight: isSwipe(v.swipeRight) ? v.swipeRight : "archive",
    listWidth: typeof v.listWidth === "number" && Number.isFinite(v.listWidth) ? clampListWidth(v.listWidth) : null,
    expanded: Array.isArray(v.expanded) ? v.expanded.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 50) : [],
    openFolders: Array.isArray(v.openFolders) ? v.openFolders.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}:[0-9a-f]{2,1000}$/.test(x)).slice(-200) : [],
  };
}

export function loadPrefs(): Prefs {
  try { return parsePrefs(localStorage.getItem(KEY)); } catch { return DEFAULT_PREFS; }
}

export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const update = useCallback((p: Partial<Prefs>) => setPrefs((cur) => ({ ...cur, ...p })), []);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch { /* private mode: keep in memory */ }
    const root = document.documentElement;
    if (prefs.theme === "system") delete root.dataset.theme; else root.dataset.theme = prefs.theme;
    root.dataset.view = prefs.view;
    if (prefs.textSize === "default") delete root.dataset.size; else root.dataset.size = prefs.textSize;
  }, [prefs]);
  return [prefs, update];
}
