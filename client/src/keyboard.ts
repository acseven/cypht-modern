/** Keyboard shortcuts. Pure mapping so it can be tested without a DOM. */
export type KeyAction = "next" | "prev" | "open" | "back" | "toggleUnread" | "toggleFlag" | "help" | "escape" | "archive" | "trash" | "check" | "moveTo" | "menu" | "undo" | "selectAll" | "compose" | "reply" | "replyAll" | "forward" | "palette" | "search" | "tags" | "snooze";

/** Actions a person can give another key. Escape, Ctrl/⌘+Enter (send) and the menu key stay fixed. */
export type Rebindable = Exclude<KeyAction, "escape" | "back">;
/** Key strings: `[Mod+][Shift+][Alt+]key`. Mod is Ctrl or ⌘. Keep in step with MODERN_SHORTCUT_DEFAULTS in functions.php (a PHP test compares them). */
export const DEFAULT_KEYS: Record<Rebindable, string> = {
  next: "j",
  prev: "k",
  open: "Enter",
  toggleUnread: "u",
  toggleFlag: "s",
  compose: "c",
  reply: "r",
  replyAll: "a",
  forward: "f",
  check: "x",
  archive: "e",
  trash: "#",
  moveTo: "v",
  undo: "Mod+z",
  selectAll: "Mod+a",
  menu: "Shift+F10",
  palette: "Mod+k",
  search: "/",
  tags: "l",
  snooze: "b",
  help: "?",
};
/** Only what differs from DEFAULT_KEYS is stored. */
export type ShortcutMap = Partial<Record<Rebindable, string>>;
/** Second keys that always work, so no other action may take them. */
const ALIASES: Record<string, Rebindable> = { ArrowDown: "next", ArrowUp: "prev", Delete: "trash" };

export const ACTION_LABELS: Record<Rebindable, string> = {
  next: "Next message", prev: "Previous message", open: "Open message (phone and narrow windows)", toggleUnread: "Mark read or unread",
  toggleFlag: "Flag or unflag", compose: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward",
  check: "Select or unselect message", archive: "Archive", trash: "Move to Trash", moveTo: "Move to folder", undo: "Undo",
  selectAll: "Select all loaded messages", menu: "Open the menu for the message", palette: "Command palette: go anywhere, do anything",
  search: "Search mail", tags: "Tags", snooze: "Snooze", help: "Show shortcuts",
};
export const ACTION_ORDER = Object.keys(DEFAULT_KEYS) as Rebindable[];
/** Keys that cannot be changed, shown at the end of the list. */
export const FIXED_SHORTCUTS = [
  { keys: "⌘Enter / Ctrl+Enter", label: "Send (while writing)" },
  { keys: "Esc", label: "Close menus, back to the list" },
];

export function effectiveKeys(custom?: ShortcutMap): Record<Rebindable, string> {
  return { ...DEFAULT_KEYS, ...(custom ?? {}) };
}

/** How a key string reads on screen. */
export function keyLabel(key: string): string {
  const k = key.replace("Mod+", "⌘/Ctrl+").replace("ArrowUp", "↑").replace("ArrowDown", "↓");
  return k;
}
/** The key shown for an action, with its fixed second key. */
export function actionKeys(action: Rebindable, custom?: ShortcutMap): string {
  const alias = Object.keys(ALIASES).find((k) => ALIASES[k] === action);
  return keyLabel(effectiveKeys(custom)[action]) + (alias ? ` / ${keyLabel(alias)}` : "");
}

/** Every shortcut as shown in the help: what each key does now, then the fixed ones. */
export function shortcutRows(custom?: ShortcutMap): { keys: string; label: string }[] {
  return [...ACTION_ORDER.map((a) => ({ keys: actionKeys(a, custom), label: ACTION_LABELS[a] })), ...FIXED_SHORTCUTS];
}

const KEY_RE = /^(Mod\+)?(Shift\+)?(Alt\+)?([a-z0-9#/?]|Enter|Delete|Escape|ArrowUp|ArrowDown|F10)$/;

/**
 * Why a key cannot be a shortcut for `action`, as a sentence for the person; null when it can.
 * Same rules as the server (modern_parse_shortcuts), which has the last word.
 */
export function keyError(custom: ShortcutMap | undefined, action: Rebindable, key: string): string | null {
  if (!KEY_RE.test(key)) return "This key cannot be a shortcut. Press another key or Esc.";
  if (/Escape$/.test(key) || key.includes("Alt+") || (action !== "open" && /^(Shift\+)?Enter$/.test(key)) || (key.startsWith("Mod+") && !/^Mod\+[zak]$/.test(key))) return "The browser or this app keeps that key. Press another key or Esc.";
  const eff = effectiveKeys(custom);
  const other = ACTION_ORDER.find((a) => a !== action && eff[a] === key) ?? (ALIASES[key] !== action ? ALIASES[key] : undefined);
  if (other) return `Already used by ${actionName(other)}. Press another key or Esc.`;
  return null;
}
/** Short name of an action for sentences ("Archive", "Reply all"). */
export function actionName(a: Rebindable): string {
  return ({ next: "Next", prev: "Previous", open: "Open", toggleUnread: "Read or unread", toggleFlag: "Flag", compose: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward", check: "Select", archive: "Archive", trash: "Trash", moveTo: "Move to folder", undo: "Undo", selectAll: "Select all", menu: "Message menu", palette: "Command palette", search: "Search", tags: "Tags", snooze: "Snooze", help: "Shortcuts" } as Record<Rebindable, string>)[a];
}

type KeyLike = { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; target?: unknown };

function isTyping(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el !== "object") return false;
  const tag = (el.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/** The key string for a key event. Shift counts only for letters and digits (for "?" or "#" it is part of the character). */
export function keyString(e: KeyLike): string {
  let k = e.key; // Alt combos are never shortcuts (reserved), so Mac's Alt-letter symbols do not matter
  const single = k.length === 1;
  if (single) k = k.toLowerCase();
  const shift = !!e.shiftKey && (!single || /[a-z0-9]/.test(k));
  return (e.ctrlKey || e.metaKey ? "Mod+" : "") + (shift ? "Shift+" : "") + (e.altKey ? "Alt+" : "") + k;
}

export function keyAction(e: KeyLike, custom?: ShortcutMap): KeyAction | null {
  if (e.key === "Escape") return "escape";
  if (isTyping(e.target)) return null;
  if (e.key === "ContextMenu") return "menu";
  const k = keyString(e);
  const eff = effectiveKeys(custom);
  return ACTION_ORDER.find((a) => eff[a] === k) ?? ALIASES[k] ?? null;
}
