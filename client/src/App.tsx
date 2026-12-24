import type { CSSProperties } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, type Client, parseRef } from "./api";
import { displayName, listDate, monogram } from "./format";
import { Icon, ICONS } from "./icons";
import { keyAction, shortcutRows } from "./keyboard";
import { type Highlight, highlightFor } from "./highlights";
import { accountLooks } from "./look";
import { copyTree } from "./treecopy";
import { errorText } from "./errors";
export { errorText };
import { mergeFresh, REFRESH_MS } from "./live";
import { type Conversation, groupConversations, singles } from "./thread";
import { useActions, type Dest } from "./useActions";
import { AccountPicker, BlockDialog, Confirm, ContextMenu, FolderPicker, type MenuItem, Palette, type PaletteItem, Prompt, SnoozePicker, TagPicker, tagLabel, utcStamp } from "./Menus";
import { fuzzy, isEmptyQuery, parseSearch, setFilter, setWhen, whenOf } from "./search";
import { Composer, type ComposeState } from "./Composer";
import { type ComposeMode, htmlToText, type Identity, parseRecipient, pickIdentity, prefixed, quoteBlock, replyTargets } from "./compose";
import type { SendInput } from "./api";
import { clampListWidth, LIST_MAX, LIST_MIN, SWIPE_ACTIONS, type SwipeAction, usePrefs } from "./prefs";
import { ProfileMenu } from "./ProfileMenu";
import { Reader } from "./Reader";
import { RecoverPage, SaveBar, SaveDialog } from "./SaveBar";
import { type FolderAction, Sidebar, type View } from "./Sidebar";
import { usePreviews } from "./usePreviews";
import type { About, Account, AccountStyle, Address, ListMessage, ListPath, Settings as SettingsData, SettingsPatch } from "./types";
import { SECTION_IDS, Settings, type SectionId } from "./Settings";


type Props = { client: Client; pageKey?: string; onSessionEnded?: () => void };

const defaultSessionEnded = () => window.location.assign("?page=home");

function useMedia(q: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia === "function" && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(q);
    const on = () => setMatches(m.matches);
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, [q]);
  return matches;
}

export function App({ client, pageKey = "", onSessionEnded = defaultSessionEnded }: Props) {
  const [prefs, setPrefs] = usePrefs();
  // Phone layout: one pane at a time. Matches the 699px breakpoint in styles.css.
  const narrowMedia = useMedia("(max-width: 699px)");
  const systemDark = useMedia("(prefers-color-scheme: dark)");
  const dark = prefs.theme === "dark" || (prefs.theme === "system" && systemDark);
  // "Reading pane: off" on a wide screen works like a phone: list, then the message on its own.
  const narrow = narrowMedia || prefs.readingPane === "off";
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [listBusy, setListBusy] = useState(false);
  const [about, setAbout] = useState<About | null>(null);
  const [settings, setSettings] = useState<SettingsData>({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false });
  const [view, setView] = useState<View>({ path: "combined_inbox", title: "All inboxes" });
  const [messages, setMessages] = useState<ListMessage[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pane, setPane] = useState<"list" | "reader">("list");
  const [drawer, setDrawer] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [manualUnread, setManualUnread] = useState<Set<string>>(() => new Set());
  // Multi-select: checked rows (by conversation key). Empty = the open message is the selection.
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; targets: Conversation[] } | null>(null);
  const [picker, setPicker] = useState<{ mode: "move" | "copy"; targets: Conversation[] } | null>(null);
  const [confirmDel, setConfirmDel] = useState<Conversation[] | null>(null);
  const [dragging, setDragging] = useState<Conversation[] | null>(null);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [composers, setComposers] = useState<ComposeState[]>([]);
  const [palette, setPalette] = useState(false);
  const [snoozing, setSnoozing] = useState<Conversation[] | null>(null);
  const [blocking, setBlocking] = useState<Conversation | null>(null);
  const [treeCopy, setTreeCopy] = useState<FolderAction | null>(null);
  // Settings screen: "#settings/<section>" so Back in the browser returns to mail.
  const readHash = (): { open: boolean; section: SectionId | null } => {
    const m = /^#settings(?:\/([a-z]+))?$/.exec(window.location.hash);
    return { open: !!m, section: m?.[1] && (SECTION_IDS as string[]).includes(m[1]) ? (m[1] as SectionId) : null };
  };
  const [settingsAt, setSettingsAt] = useState(readHash);
  useEffect(() => {
    const on = () => setSettingsAt(readHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const openSettings = useCallback((section: SectionId | null = null) => {
    setMenuOpen(false);
    const h = section ? `#settings/${section}` : "#settings";
    if (window.location.hash.startsWith("#settings")) history.replaceState(null, "", h); else history.pushState(null, "", h);
    setSettingsAt({ open: true, section });
  }, []);
  const closeSettings = useCallback(() => {
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setSettingsAt({ open: false, section: null });
  }, []);
  const [tagging, setTagging] = useState<Conversation[] | null>(null);
  const [folderAsk, setFolderAsk] = useState<FolderAction | null>(null);
  const [searchText, setSearchText] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  const viewRef = useRef(view);
  viewRef.current = view;

  // Any call that finds the session gone sends you to sign in, once.
  const ended = useRef(false);
  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.code === "logged_out" && !ended.current) {
      ended.current = true;
      onSessionEnded();
    }
    return errorText(e);
  }, [onSessionEnded]);

  // One loader for the accounts. A names read gives skeleton accounts, then every loading
  // account is read in parallel and replaced as its answer arrives. Never two reads of the same
  // account (or two names reads) at once: calls while one runs queue exactly one more.
  const reads = useRef({ names: false, namesAgain: false, ids: new Set<string>(), idsAgain: new Set<string>() });
  const readAccount = useCallback((id: string) => {
    const r = reads.current;
    if (r.ids.has(id)) { r.idsAgain.add(id); return; }
    r.ids.add(id);
    client.accounts({ id }).then((list) => {
      const a = list[0];
      if (!a) { throw new ApiError("contract", "accounts"); }
      setAccounts((cur) => (cur ?? []).map((x) => (x.id === a.id ? a : x)));
      if (typeof list.unsaved === "boolean") setSettings((cur) => (cur.unsaved === list.unsaved ? cur : { ...cur, unsaved: list.unsaved! }));
    }).catch((e) => {
      if (e instanceof ApiError && e.code === "logged_out") fail(e);
      setAccounts((cur) => (cur ?? []).map((x) => (x.id === id ? { ...x, loading: false, connected: x.folders.length > 0 ? x.connected : false } : x)));
    }).finally(() => {
      r.ids.delete(id);
      if (r.idsAgain.has(id)) { r.idsAgain.delete(id); readAccount(id); }
    });
  }, [client, fail]);
  const readNames = useCallback((first: boolean) => {
    const r = reads.current;
    if (r.names) { r.namesAgain = true; return; }
    r.names = true;
    client.accounts({ names: true }).then((list) => {
      setAccounts((cur) => list.map((a) => {
        if (!a.loading) return a;
        const prev = cur?.find((x) => x.id === a.id);
        return prev ? { ...a, folders: prev.folders, connected: prev.connected } : { ...a, folders: [], connected: true, loading: true };
      }));
      // The server is the source of truth for "unsaved"; the first read only ever sets it.
      if (typeof list.unsaved === "boolean") setSettings((cur) => (first ? { ...cur, unsaved: cur.unsaved || list.unsaved! } : (cur.unsaved === list.unsaved ? cur : { ...cur, unsaved: list.unsaved! })));
      for (const a of list) { if (a.loading) readAccount(a.id); }
    }).catch((e) => {
      if (first) setError(fail(e));
      else setAccounts((cur) => cur?.map((a) => (a.loading ? { ...a, loading: false } : a)) ?? cur);   // A failed check must end the spinner
    })
      .finally(() => {
        r.names = false;
        if (r.namesAgain) { r.namesAgain = false; readNames(false); }
      });
  }, [client, fail, readAccount]);
  const refreshAccounts = useCallback((id?: string) => {
    if (id !== undefined) { readAccount(id); return; }
    readNames(false);
  }, [readAccount, readNames]);

  useEffect(() => {
    readNames(true);
    client.about().then(setAbout).catch(() => undefined);
    client.settings().then((s) => setSettings((cur) => ({ ...s, unsaved: cur.unsaved || s.unsaved }))).catch(() => undefined);
    client.identities().then(setIdentities).catch(() => undefined);
  }, [client, fail, readNames]);

  useEffect(() => {
    let live = true;
    setMessages(null);
    setCursor(null);
    setError(null);
    const s = view.search;
    const load = s
      ? (() => {
          if (s.scope !== "folder" || !s.folder) return client.search(s.query, s.scope);
          const m = /^imap_(.+)_([0-9a-f]{2,})$/.exec(s.folder.path);
          return client.search(s.query, "folder", m ? { account: m[1]!, folder: m[2]! } : undefined);
        })().then((r) => ({ messages: r.messages, nextCursor: null as string | null }))
      : client.list(view.path);
    load
      .then((p) => { if (live) { setMessages(p.messages); setCursor(p.nextCursor); setSelected(null); } })
      .catch((e) => live && setError(fail(e)));
    return () => { live = false; };
  }, [client, view, fail]);

  const loadMore = useCallback(() => {
    if (!cursor || loadingMore) return;
    const forView = viewRef.current;
    setLoadingMore(true);
    client.list(forView.path, { cursor })
      .then((p) => {
        if (viewRef.current !== forView) return;
        setMessages((prev) => {
          const have = new Set((prev ?? []).map((m) => m.id));
          return [...(prev ?? []), ...p.messages.filter((m) => !have.has(m.id))];
        });
        setCursor(p.nextCursor);
      })
      .catch((e) => setError(fail(e)))
      .finally(() => setLoadingMore(false));
  }, [client, cursor, loadingMore, fail]);

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, messages]);

  const patch = useCallback((id: string, p: Partial<ListMessage>) => {
    setMessages((prev) => prev?.map((m) => (m.id === id ? { ...m, ...p } : m)) ?? prev);
  }, []);
  // Preview lines the list didn't carry arrive after it (never in compact view).
  usePreviews({ client, messages, setMessages, enabled: prefs.view !== "compact" });
  const markRead = useCallback((m: ListMessage) => { patch(m.id, { unread: false }); refreshAccounts(m.account); }, [patch, refreshAccounts]);

  const reload = useCallback(() => setView((v) => ({ ...v })), []);
  const actions = useActions({ client, accounts, setMessages, reload, refreshAccounts, fail });
  // Snooze: out of the list at once, back on failure; Undo brings it back now.
  const snooze = useCallback((targets: Conversation[], at: Date) => {
    const items = targets.flatMap((t) => t.members);
    const gone = new Set(items.map((m) => m.id));
    let before: ListMessage[] | null = null;
    setMessages((cur) => { before = cur; return cur ? cur.filter((m) => !gone.has(m.id)) : cur; });
    setChecked(new Set());
    if (selected && targets.some((t) => t.key === selected)) setSelected(null);
    client.snooze(items, utcStamp(at)).then((res) => {
      const failed = res.filter((r) => !r.ok).length;
      if (failed) { setMessages(before); actions.show({ text: `${failed === items.length ? "Couldn't snooze" : `${failed} couldn't be snoozed`}. Nothing was lost.`, error: true }); return; }
      const moved = res.flatMap((r) => (r.to ? [parseRef(r.to)] : [])).filter((x): x is NonNullable<typeof x> => !!x);
      actions.show({ text: `Snoozed until ${at.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`,
        undo: () => { client.wake(moved).then(() => { reload(); refreshAccounts(); }).catch((e) => actions.show({ text: fail(e), error: true })); } });
      refreshAccounts();
    }).catch((e) => { setMessages(before); actions.show({ text: fail(e), error: true }); });
  }, [client, selected, actions, reload, refreshAccounts, fail]);
  // Bring back due snoozed mail when the app opens and on each refresh.
  const wakeDue = useCallback(() => {
    client.wake().then((r) => { if (r.woken > 0) { reload(); refreshAccounts(); } }).catch(() => undefined);
    client.sendScheduled().catch(() => undefined);
  }, [client, reload, refreshAccounts]);
  useEffect(() => { wakeDue(); }, [wakeDue]);

  // One shared reader of the open list's first page, merged into what is loaded. The reply is
  // dropped when the view changed in the meantime. Returns null for a search (only accounts refresh).
  const readFirstPage = useCallback((forView: View) => {
    if (forView.search) return null;
    return client.list(forView.path).then((p) => {
      if (viewRef.current !== forView) return;
      setMessages((prev) => (prev ? mergeFresh(prev, p.messages) : prev));
    });
  }, [client]);
  // Live updates: every minute while the page is visible, and when you come back to it.
  // Only the first page is re-read; new mail is merged in, nothing you scrolled to is lost.
  const refresh = useCallback(() => {
    readFirstPage(viewRef.current)?.catch((e) => { if (e instanceof ApiError && e.code === "logged_out") fail(e); });
    refreshAccounts();
  }, [readFirstPage, fail, refreshAccounts]);

  // Check for new mail from the sidebar — the accounts in scope, and the open list when it
  // belongs to them. The timer stays silent on errors; this shows them.
  const checkMail = useCallback((id?: string) => {
    if (checking !== null) return;
    setChecking(id ?? "all");
    setAccounts((cur) => cur?.map((a) => (!id || a.id === id ? { ...a, loading: true } : a)) ?? cur);
    refreshAccounts(id);
    if (!id) wakeDue();
    const forView = viewRef.current;
    const listReq = !forView.search && (!id || !forView.path.startsWith("imap_") || forView.path.startsWith(`imap_${id}_`)) ? readFirstPage(forView) : null;
    if (listReq) {
      setListBusy(true);
      listReq.then(() => setListBusy(false), (e) => {
        setListBusy(false);
        actions.show({ text: `Couldn't check for new mail. ${fail(e)}`, error: true });
      });
    }
  }, [checking, setAccounts, refreshAccounts, wakeDue, readFirstPage, actions, fail]);
  // The spinner ends when the list request has ended and no account in scope is reading any more.
  useEffect(() => {
    if (!checking || listBusy) return;
    const busy = (accounts ?? []).some((a) => a.loading && (checking === "all" || a.id === checking));
    if (!busy) setChecking(null);
  }, [checking, listBusy, accounts]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") { refresh(); wakeDue(); } };
    const id = setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [refresh, wakeDue]);

  const looks = useMemo(() => accountLooks(accounts ?? [], settings.account_style), [accounts, settings.account_style]);
  const accName = useCallback((id: string) => accounts?.find((a) => a.id === id)?.name ?? "", [accounts]);
  // Rows are conversations or single messages, keyed by a stable key.
  // Account chips (unified views): show only some accounts' mail, instantly, from what's loaded.
  const [onlyAccounts, setOnlyAccounts] = useState<string[]>([]);
  const multi = !view.path.startsWith("imap_") && (accounts?.length ?? 0) > 1;
  const shown = useMemo(() => (messages && multi && onlyAccounts.length ? messages.filter((m) => onlyAccounts.includes(m.account)) : messages), [messages, multi, onlyAccounts]);
  const rows = useMemo<Conversation[] | null>(() => (shown ? (prefs.threads ? groupConversations(shown) : singles(shown)) : null), [shown, prefs.threads]);
  const current = rows?.find((r) => r.key === selected) ?? null;
  // Wide screens always show something; phones open on the list with nothing selected.
  useEffect(() => {
    if (!rows || narrow) return;
    if (!rows.some((r) => r.key === selected)) {
      // A message that joined a conversation keeps it selected.
      const holder = selected ? rows.find((r) => r.members.some((m) => m.id === selected)) : undefined;
      // Only if nothing was clicked since this render: a click must win over the automatic choice.
      setSelected((cur) => (cur === selected ? holder?.key ?? rows[0]?.key ?? null : cur));
    }
  }, [rows, selected, narrow]);

  // Optimistic: the row changes at once and goes back if the server says no.
  // On a conversation: "read" covers every message in it, "unread" and flags act on the newest.
  const toggle = useCallback((c: Conversation, field: "unread" | "flagged") => {
    const next = !(field === "unread" ? c.unread : c.latest.flagged);
    const targets = field === "unread" && !next ? c.members.filter((m) => m.unread) : [c.latest];
    const action = field === "unread" ? (next ? "unread" : "read") : (next ? "flag" : "unflag");
    if (field === "unread") setManualUnread((s) => { const n = new Set(s); if (next) n.add(c.key); else n.delete(c.key); return n; });
    for (const m of targets) {
      patch(m.id, { [field]: next });
      client.flag(m, action).then((ok) => { if (!ok) patch(m.id, { [field]: !next }); else if (field === "unread") refreshAccounts(m.account); })
        .catch((e) => { patch(m.id, { [field]: !next }); setError(fail(e)); });
    }
  }, [client, patch, fail, refreshAccounts]);

  const saveSettings = useCallback((patch: SettingsPatch) => {
    setSettings((cur) => ({ ...cur, ...patch, unsaved: true }));
    client.settings(patch).then(setSettings).catch((e) => { setError(fail(e)); client.settings().then(setSettings, () => undefined); });
  }, [client, fail]);
  // Account order: one order for every device, kept in Cypht settings.
  const reorderAccounts = useCallback((ids: string[]) => {
    setAccounts((cur) => (cur ? ids.map((id) => cur.find((a) => a.id === id)).filter((a): a is Account => !!a) : cur));
    saveSettings({ account_order: ids });
  }, [saveSettings]);
  const runSearch = useCallback((raw: string, scope: "inboxes" | "everywhere" | "folder" = "inboxes", folder?: { path: ListPath; title: string }) => {
    const query = parseSearch(raw);
    if (isEmptyQuery(query)) return;
    setSearchText(raw);
    setView({ path: "search", title: `Search: ${raw}`, search: { query, raw, scope, ...(folder ? { folder } : {}) } });
    setDrawer(false); setPane("list"); setChecked(new Set());
  }, []);
  // Search starts in the folder you are in — a folder view searches it, a search keeps its scope.
  const searchHere = useCallback((raw: string) => {
    const v = viewRef.current;
    if (v.search) runSearch(raw, v.search.scope, v.search.folder);
    else if (/^imap_.+_([0-9a-f]{2,})$/.test(v.path)) runSearch(raw, "folder", { path: v.path, title: v.title });
    else runSearch(raw);
  }, [runSearch]);
  const saveSearch = useCallback((name: string) => {
    if (!view.search) return;
    const next = [...settings.saved_searches.filter((x) => x.name !== name), { name, q: view.search.raw }].slice(-50);
    saveSettings({ saved_searches: next });
  }, [view.search, settings.saved_searches, saveSettings]);
  const setAccountStyle = useCallback((id: string, style: AccountStyle) => {
    saveSettings({ account_style: { ...settings.account_style, [id]: style } });
  }, [saveSettings, settings.account_style]);
  const alwaysImages = useCallback((sender: string) => {
    setSettings((cur) => {
      if (cur.image_senders.includes(sender)) return cur;
      const image_senders = [...cur.image_senders, sender];
      client.settings({ image_senders }).then(setSettings).catch((e) => setError(fail(e)));
      return { ...cur, image_senders, unsaved: true };
    });
  }, [client, fail]);
  // Click opens; Cmd/Ctrl-click adds or removes; Shift-click selects a range (from the last clicked row).
  const openMessage = useCallback((key: string, mods?: { meta: boolean; shift: boolean }) => {
    if (mods?.meta || (mods?.shift && anchor.current)) {
      setChecked((cur) => {
        const n = new Set(cur);
        if (cur.size === 0 && selected && !mods.shift) n.add(selected);
        if (mods.shift && anchor.current && rows) {
          const a = rows.findIndex((r) => r.key === anchor.current), b = rows.findIndex((r) => r.key === key);
          if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) n.add(rows[i]!.key);
        } else if (n.has(key)) n.delete(key); else n.add(key);
        return n;
      });
      if (!mods.shift) anchor.current = key;
      return;
    }
    anchor.current = key;
    setChecked(new Set());
    setSelected(key); setPane("reader");
  }, [rows, selected]);

  const targetsFor = useCallback((key?: string): Conversation[] => {
    if (!rows) return [];
    if (key && !checked.has(key)) { const r = rows.find((x) => x.key === key); return r ? [r] : []; }
    if (checked.size) return rows.filter((r) => checked.has(r.key));
    return current ? [current] : [];
  }, [rows, checked, current]);

  // Before removing rows, move the selection to the next row that stays, like Mail.
  const act = useCallback((action: "move" | "copy" | "trash" | "archive" | "delete", targets: Conversation[], dest?: Dest, confirmed = false) => {
    if (!targets.length || !rows) return;
    if (action === "delete" && !confirmed) { setConfirmDel(targets); return; }
    if (action !== "copy") {
      const gone = new Set(targets.map((t) => t.key));
      const at = rows.findIndex((r) => r.key === selected);
      if (selected && gone.has(selected)) {
        const next = rows.slice(at + 1).find((r) => !gone.has(r.key)) ?? rows.slice(0, at).reverse().find((r) => !gone.has(r.key));
        setSelected(next?.key ?? null);
      }
      setChecked(new Set());
    }
    void actions.run(action, targets, dest);
  }, [rows, selected, actions]);

  // Quick actions on a row: a pointer shortcut only — targets like the menu, selection kept.
  const onRowAct = useCallback((key: string, what: "archive" | "trash" | "move" | "read" | "flag" | "snooze") => {
    const ts = targetsFor(key);
    if (!ts.length) return;
    if (what === "archive") act("archive", ts);
    else if (what === "trash") act("trash", ts);
    else if (what === "move") setPicker({ mode: "move", targets: ts });
    else if (what === "snooze") setSnoozing(ts);
    else {
      const anyUnread = ts.some((t) => t.unread), anyFlagged = ts.some((t) => t.flagged);
      if (what === "read") ts.forEach((t) => (t.unread === anyUnread) && toggle(t, "unread"));
      else ts.forEach((t) => (t.flagged === anyFlagged) && toggle(t, "flagged"));
    }
  }, [targetsFor, act, toggle]);

  // ---- Compose ----
  const seq = useRef(0);
  const openCompose = useCallback(async (mode: ComposeMode, conv?: Conversation | null) => {
    const key = `c${++seq.current}`;
    const base: ComposeState = { key, title: "New message", identity: pickIdentity(identities, view.path.startsWith("imap_") ? view.path.split("_")[1] : null)?.id ?? "",
      to: [], cc: [], bcc: [], subject: "", format: "rich", intro: "", quote: "", draftId: null, attachments: [], minimized: false };
    if (mode === "new" || !conv) {
      setComposers((cs) => [...cs.map((c) => ({ ...c, minimized: true })), { ...base, signature: true }]);
      return;
    }
    const item = conv.latest;
    try {
      const msg = await client.message(item);
      const ident = pickIdentity(identities, item.account, [...msg.to, ...msg.cc].map((a) => a.email));
      const own = identities.map((i) => i.address);
      const { to, cc } = replyTargets(msg, mode, own);
      const files = mode === "forward" ? msg.attachments.filter((a) => !a.inline) : [];
      const state: ComposeState = { ...base, identity: ident?.id ?? "", to, cc,
        title: mode === "forward" ? "Forward" : mode === "replyAll" ? "Reply all" : "Reply",
        subject: prefixed(msg.subject || item.subject, mode), signature: true, quote: quoteBlock(msg, mode),
        inReplyTo: mode === "forward" ? undefined : (msg.message_id || item.message_id || undefined),
        replyTo: mode === "forward" ? undefined : { account: item.account, folder: item.folder, uid: item.uid },
        copying: files.length };
      setComposers((cs) => [...cs.map((c) => ({ ...c, minimized: true })), state]);
      if (files.length) copyAttachments(key, item, files.map((a) => a.part));
    } catch (e) { actions.show({ text: fail(e), error: true }); }
  }, [client, identities, view.path, actions, fail]);

  /** Copy attachments of a message into a composer (forward, reopened draft). */
  const copyAttachments = useCallback((key: string, item: ListMessage, parts: string[]) => {
    client.reattach(item, parts).then((res) => {
      const ok = res.filter((r) => r.ok && r.name).map((r) => ({ name: r.name!, size: r.size ?? 0 }));
      const failed = res.length - ok.length + Math.max(0, parts.length - res.length);
      setComposers((cs) => cs.map((c) => (c.key === key ? { ...c, copying: 0, attachments: [...c.attachments, ...ok],
        error: failed ? `${failed} attachment${failed === 1 ? "" : "s"} from the original couldn't be added (25 MB per file).` : c.error } : c)));
    }, () => setComposers((cs) => cs.map((c) => (c.key === key ? { ...c, copying: 0, error: "Attachments from the original couldn't be added." } : c))));
  }, [client]);

  /** Reopen a saved draft: its recipients, subject, text and attachments; saving replaces it in Drafts. */
  const openDraft = useCallback(async (conv: Conversation) => {
    const item = conv.latest;
    try {
      const msg = await client.message(item);
      const ident = identities.find((i) => i.address.toLowerCase() === msg.from.email.toLowerCase()) ?? pickIdentity(identities, item.account);
      const acct = accounts?.find((a) => a.id === item.account);
      const inDrafts = acct?.folders.some((f) => f.path_hex === item.folder && f.role === "drafts") ?? false;
      const files = msg.attachments.filter((a) => !a.inline);
      const key = `c${++seq.current}`;
      const tok = (list: Address[] | undefined) => (list ?? []).map((a) => parseRecipient(a.name ? `"${a.name.replace(/"/g, "")}" <${a.email}>` : a.email));
      const state: ComposeState = {
        key, title: "Draft", identity: ident?.id ?? "", to: tok(msg.to), cc: tok(msg.cc), bcc: tok(msg.bcc), subject: msg.subject,
        format: "rich", intro: "", quote: "", body: msg.text ?? (msg.html ? htmlToText(msg.html) : ""),
        inReplyTo: msg.in_reply_to || undefined,
        // Saving again replaces this draft only when it's in the sending account's Drafts folder.
        draftId: inDrafts && ident?.account === item.account && /^\d+$/.test(item.uid) ? Number(item.uid) : null,
        attachments: [], minimized: false, copying: files.length,
      };
      setComposers((cs) => [...cs.map((c) => ({ ...c, minimized: true })), state]);
      if (files.length) copyAttachments(key, item, files.map((a) => a.part));
    } catch (e) { actions.show({ text: fail(e), error: true }); }
  }, [client, identities, accounts, actions, fail, copyAttachments]);

  const patchComposer = useCallback((key: string, p: Partial<ComposeState>) => setComposers((cs) => cs.map((c) => (c.key === key ? { ...c, ...p } : c))), []);
  const draftRef = (s: ComposeState) => {
    const acc = identities.find((i) => i.id === s.identity)?.account;
    const f = acc ? accounts?.find((a) => a.id === acc)?.folders.find((x) => x.role === "drafts") : undefined;
    return acc && f && s.draftId ? { account: acc, folder: f.path_hex, uid: String(s.draftId) } : null;
  };
  // Sending waits 5 seconds so it can be undone; then Cypht sends it, saves the Sent copy and marks the original answered.
  const sendLater = useCallback((input: SendInput, snapshot: ComposeState) => {
    setComposers((cs) => cs.filter((c) => c.key !== snapshot.key));
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      client.send(input).then((r) => {
        if (r.sent) { actions.show({ text: "Sent." }); if (snapshot.replyTo) refresh(); }
        else {
          const why = r.messages.filter((m) => m.type !== "info").map((m) => m.text).join(" ") || "The message wasn't sent.";
          setComposers((cs) => [...cs, { ...snapshot, minimized: false, error: why }]);
          actions.show({ text: "Not sent. Your message is open again.", error: true });
        }
      }).catch((e) => { setComposers((cs) => [...cs, { ...snapshot, minimized: false, error: fail(e) }]); });
    }, 5000);
    actions.show({ text: "Sending…", undo: () => { cancelled = true; clearTimeout(timer); actions.dismiss(); setComposers((cs) => [...cs, { ...snapshot, minimized: false }]); } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, actions, fail]);
  // Send later: Cypht stores it in the account's Scheduled folder and sends it when due.
  const schedule = useCallback((input: SendInput, at: Date, snapshot: ComposeState) => {
    setComposers((cs) => cs.filter((c) => c.key !== snapshot.key));
    client.saveDraft({ ...input, draftId: null, schedule: at.toISOString().slice(0, 16) + ":00Z" }).then((r) => {
      const bad = r.messages.find((m) => m.type !== "info" && /ERR|unable|no valid/i.test(m.text));
      if (!r.draftId || bad) { setComposers((cs) => [...cs, { ...snapshot, minimized: false, error: bad?.text.replace(/^ERR/, "") || "It couldn't be scheduled." }]); return; }
      const ref = draftRef(snapshot);
      if (ref) void client.move("delete", [ref]).catch(() => undefined);   // the autosaved draft isn't needed any more
      for (const a of snapshot.attachments) void client.removeAttachment(a.name).catch(() => undefined);
      actions.show({ text: `Scheduled for ${at.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.` });
      refreshAccounts();
    }).catch((e) => setComposers((cs) => [...cs, { ...snapshot, minimized: false, error: fail(e) }]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, actions, fail, identities, accounts, refreshAccounts]);
  const discard = useCallback((s: ComposeState) => {
    setComposers((cs) => cs.filter((c) => c.key !== s.key));
    const ref = draftRef(s);
    if (ref) void client.move("delete", [ref]).catch(() => undefined);
    for (const a of s.attachments) void client.removeAttachment(a.name).catch(() => undefined);
    actions.show({ text: "Draft discarded." });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, actions, identities, accounts]);
  const suggestions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of messages ?? []) {
      for (const a of [m.from, ...m.to]) if (a.email && !seen.has(a.email.toLowerCase())) seen.set(a.email.toLowerCase(), a.name ? `${a.name} <${a.email}>` : a.email);
    }
    return [...seen.values()];
  }, [messages]);

  const selectView = useCallback((v: View) => { setView(v); setDrawer(false); setPane("list"); setChecked(new Set()); anchor.current = null; }, []);
  // Filters edit the search text, which is the only state; an empty query clears like the results bar's Clear.
  const clearSearch = useCallback(() => {
    setSearchText("");
    const s = view.search;
    if (!s) return;
    if (s.folder) selectView({ path: s.folder.path, title: s.folder.title });
    else selectView({ path: "combined_inbox", title: "All inboxes" });
  }, [view.search, selectView]);
  const applySearchText = useCallback((next: string) => {
    if (isEmptyQuery(parseSearch(next))) clearSearch();
    else searchHere(next);
  }, [clearSearch, searchHere]);
  // ---- Tags (IMAP keywords) ----
  const knownTags = useMemo(() => {
    const set = new Set<string>();
    for (const m of messages ?? []) for (const t of m.tags ?? []) set.add(t);
    return [...set].sort((a, b) => tagLabel(a).localeCompare(tagLabel(b)));
  }, [messages]);
  const toggleTag = useCallback((targets: Conversation[], tag: string, add: boolean) => {
    const items = targets.flatMap((c) => c.members);
    for (const m of items) patch(m.id, { tags: add ? [...new Set([...(m.tags ?? []), tag])] : (m.tags ?? []).filter((t) => t !== tag) });
    setTagging((cur) => cur && cur.map((c) => ({ ...c, members: c.members.map((m) => ({ ...m, tags: add ? [...new Set([...(m.tags ?? []), tag])] : (m.tags ?? []).filter((t) => t !== tag) })) })));
    client.tag(items, add ? "add" : "remove", tag).then((rs) => {
      if (rs.some((r) => !r.ok)) { actions.show({ text: "Some messages couldn't be tagged. The server may not allow tags in that folder.", error: true }); reload(); }
    }).catch((e) => actions.show({ text: fail(e), error: true }));
  }, [client, patch, actions, fail, reload]);

  // ---- Folders ----
  const doFolder = useCallback((a: FolderAction, name?: string) => {
    const done = (ok: boolean, text: string, err?: string) => {
      actions.show(ok ? { text } : { text: err === "bad_name" ? "That name can't be used for a folder." : err === "into_itself" ? "A folder can't go inside itself." : "The server refused the change.", error: true });
      if (ok) refreshAccounts();
    };
    if (a.kind === "create") client.folder(a.account, "create", { name: name!, parent: a.folder ?? null }).then((r) => done(r.ok, `Created “${name}”.`, r.error)).catch((e) => actions.show({ text: fail(e), error: true }));
    if (a.kind === "rename") client.folder(a.account, "rename", { folder: a.folder!, name: name! }).then((r) => done(r.ok, `Renamed to “${name}”.`, r.error)).catch((e) => actions.show({ text: fail(e), error: true }));
    if (a.kind === "delete") client.folder(a.account, "delete", { folder: a.folder! }).then((r) => done(r.ok, `Deleted “${a.name}”.`, r.error)).catch((e) => actions.show({ text: fail(e), error: true }));
  }, [client, actions, fail, refreshAccounts]);
  const moveFolder = useCallback((account: string, hex: string, parent: string) => {
    const f = accounts?.find((x) => x.id === account)?.folders.find((x) => x.path_hex === hex);
    if (!f) return;
    client.folder(account, "rename", { folder: hex, name: f.name, parent }).then((r) => {
      actions.show(r.ok ? { text: `Moved “${f.name}”.` } : { text: r.error === "into_itself" ? "A folder can't go inside itself." : "The server refused the move.", error: true });
      if (r.ok) refreshAccounts();
    }).catch((e) => actions.show({ text: fail(e), error: true }));
  }, [client, accounts, actions, fail, refreshAccounts]);

  // ---- ⌘K palette ----
  const isDraft = useCallback((c: Conversation) => c.latest.draft
    || !!accounts?.find((a) => a.id === c.latest.account)?.folders.some((f) => f.path_hex === c.latest.folder && f.role === "drafts"), [accounts]);
  const paletteItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      { id: "new", label: "New message", group: "Action", hint: "c", run: () => void openCompose("new") },
      { id: "all", label: "All inboxes", group: "Go to", run: () => selectView({ path: "combined_inbox", title: "All inboxes" }) },
      { id: "unread", label: "Unread", group: "Go to", run: () => selectView({ path: "unread", title: "Unread" }) },
      { id: "flagged", label: "Flagged", group: "Go to", run: () => selectView({ path: "flagged", title: "Flagged" }) },
      { id: "view", label: prefs.view === "compact" ? "Comfortable view" : "Compact view", group: "View", run: () => setPrefs({ view: prefs.view === "compact" ? "comfortable" : "compact" }) },
      { id: "theme", label: "Dark theme", group: "View", run: () => setPrefs({ theme: "dark" }) },
      { id: "theme-l", label: "Light theme", group: "View", run: () => setPrefs({ theme: "light" }) },
      { id: "theme-s", label: "Theme follows system", group: "View", run: () => setPrefs({ theme: "system" }) },
      { id: "keys", label: "Keyboard shortcuts", group: "Help", hint: "?", run: () => setHelp(true) },
      { id: "settings", label: "Settings", group: "Go to", run: () => openSettings() },
      { id: "settings-accts", label: "Accounts and servers", hint: "Settings", group: "Go to", run: () => openSettings("accounts") },
    ];
    if (current) {
      items.push(
        { id: "reply", label: "Reply", group: "Message", hint: "r", run: () => void openCompose("reply", current) },
        { id: "fwd", label: "Forward", group: "Message", hint: "f", run: () => void openCompose("forward", current) },
        { id: "arch", label: "Archive", group: "Message", hint: "e", run: () => act("archive", targetsFor()) },
        { id: "snooze", label: "Snooze…", group: "Message", hint: "b", run: () => setSnoozing(targetsFor()) },
        { id: "tag", label: "Tags…", group: "Message", hint: "l", run: () => setTagging(targetsFor()) },
      );
    }
    for (const a of accounts ?? []) {
      for (const f of a.folders.filter((x) => x.selectable)) {
        const name = f.role === "inbox" ? "Inbox" : f.path;
        items.push({ id: `go-${a.id}-${f.path_hex}`, label: name, hint: a.name, group: "Go to", run: () => selectView({ path: `imap_${a.id}_${f.path_hex}`, title: `${f.role === "inbox" ? "Inbox" : f.name}, ${a.name}` }) });
        if (current) items.push({ id: `mv-${a.id}-${f.path_hex}`, label: `Move to ${name}`, hint: a.name, group: "Move", run: () => act("move", targetsFor(), { account: a.id, folder: f.path_hex }) });
      }
    }
    for (const sv of settings.saved_searches) items.push({ id: `sv-${sv.name}`, label: sv.name, hint: "Saved search", group: "Search", run: () => runSearch(sv.q) });
    for (const t of knownTags) items.push({ id: `tag-${t}`, label: `Tag: ${tagLabel(t)}`, group: "Search", run: () => runSearch(`tag:${t}`, "everywhere") });
    return items;
  }, [accounts, current, settings.saved_searches, knownTags, prefs.view, openCompose, selectView, setPrefs, act, targetsFor, runSearch, openSettings]);

  const sameFolder = (ts: Conversation[]): Dest | null => {
    const f = ts[0]?.latest;
    return f && ts.every((t) => t.members.every((m) => m.account === f.account && m.folder === f.folder)) ? { account: f.account, folder: f.folder } : null;
  };
  const menuFor = useCallback((targets: Conversation[]): MenuItem[] => {
    const one = targets.length === 1 ? targets[0]! : null;
    const anyUnread = targets.some((t) => t.unread);
    const anyFlagged = targets.some((t) => t.flagged);
    return [
      ...(one && isDraft(one) ? [{ label: "Edit draft", onSelect: () => void openDraft(one) } as MenuItem] : []),
      ...(one ? [{ label: "Open", onSelect: () => openMessage(one.key) } as MenuItem,
        { label: "Reply", shortcut: "r", onSelect: () => void openCompose("reply", one) } as MenuItem,
        { label: "Reply all", shortcut: "a", onSelect: () => void openCompose("replyAll", one) } as MenuItem,
        { label: "Forward", shortcut: "f", onSelect: () => void openCompose("forward", one) } as MenuItem, "sep" as const] : []),
      { label: anyUnread ? "Mark as read" : "Mark as unread", shortcut: "u", onSelect: () => targets.forEach((t) => (t.unread === anyUnread) && toggle(t, "unread")) },
      { label: anyFlagged ? "Remove flag" : "Flag", shortcut: "s", onSelect: () => targets.forEach((t) => (t.flagged === anyFlagged) && toggle(t, "flagged")) },
      "sep",
      { label: "Archive", shortcut: "e", onSelect: () => act("archive", targets) },
      { label: "Snooze…", shortcut: "b", onSelect: () => setSnoozing(targets) },
      ...(one && about?.pages.includes("block_list") ? [{ label: "Block sender…", onSelect: () => setBlocking(one) } as MenuItem] : []),
      { label: "Move to…", shortcut: "v", onSelect: () => setPicker({ mode: "move", targets }) },
      { label: "Copy to…", onSelect: () => setPicker({ mode: "copy", targets }) },
      { label: "Tags…", shortcut: "l", onSelect: () => setTagging(targets) },
      "sep",
      { label: "Move to Trash", shortcut: "#", onSelect: () => act("trash", targets) },
      { label: "Delete permanently…", danger: true, onSelect: () => setConfirmDel(targets) },
    ];
  }, [act, openMessage, toggle, openCompose, isDraft, openDraft, about]);

  const onRowContext = useCallback((key: string, x: number, y: number) => {
    if (!checked.has(key)) { setChecked(new Set()); setSelected(key); }
    setCtx({ x, y, targets: targetsFor(key) });
  }, [checked, targetsFor]);
  const onRowDragStart = useCallback((key: string, e: React.DragEvent) => {
    const ts = targetsFor(key);
    setDragging(ts);
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData("text/plain", ts.map((t) => t.latest.subject).join("\n"));
    const n = ts.reduce((k, t) => k + t.members.length, 0);
    const ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.textContent = n === 1 ? (ts[0]!.latest.subject || "1 message") : `${n} messages`;
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 12, 12);
    setTimeout(() => ghost.remove(), 0);
  }, [targetsFor]);
  const onSwipe = useCallback((key: string, dir: "left" | "right") => {
    const what = dir === "left" ? prefs.swipeLeft : prefs.swipeRight;
    const t = targetsFor(key);
    if (what === "trash" || what === "archive") act(what, t);
    else if (what === "snooze") setSnoozing(t);
    else if (what === "read" && t[0]) toggle(t[0], "unread");
    else if (what === "flag" && t[0]) toggle(t[0], "flagged");
  }, [act, targetsFor, prefs.swipeLeft, prefs.swipeRight, toggle]);
  const swipeLabels = useMemo(() => {
    const l = (a: SwipeAction) => (a === "none" ? null : SWIPE_ACTIONS.find((x) => x.value === a)!.label);
    return { left: l(prefs.swipeLeft), right: l(prefs.swipeRight) };
  }, [prefs.swipeLeft, prefs.swipeRight]);
  const onDropTo = useCallback((dest: Dest, copy: boolean) => {
    const ts = dragging;
    setDragging(null);
    if (ts?.length) act(copy ? "copy" : "move", ts, dest);
  }, [dragging, act]);
  const toggleExpanded = useCallback((id: string) => {
    setPrefs({ expanded: prefs.expanded.includes(id) ? prefs.expanded.filter((x) => x !== id) : [...prefs.expanded, id] });
  }, [prefs.expanded, setPrefs]);
  // Folder tree: one entry per open folder; closing keeps the ones below it remembered.
  const toggleFolder = useCallback((key: string) => {
    setPrefs({ openFolders: prefs.openFolders.includes(key) ? prefs.openFolders.filter((x) => x !== key) : [...prefs.openFolders, key] });
  }, [prefs.openFolders, setPrefs]);

  const rowsRef = useRef<HTMLDivElement>(null);

  // Windowed list: rows have one fixed height (measured from a hidden sample row, so it follows
  // the view, zoom and text size) and only the rows near the viewport are in the DOM.
  // If the height can't be measured (tests, very old browsers) every row is rendered.
  const probe = useRef<HTMLDivElement>(null);
  const [rowH, setRowH] = useState(0);
  const [win, setWin] = useState({ top: 0, h: 900 });
  useEffect(() => {
    const el = probe.current;
    if (!el) return;
    const measure = () => setRowH(el.offsetHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [prefs.view]);
  const frameReq = useRef(0);
  const onRowsScroll = useCallback(() => {
    cancelAnimationFrame(frameReq.current);
    frameReq.current = requestAnimationFrame(() => {
      const el = rowsRef.current;
      if (el) setWin({ top: el.scrollTop, h: el.clientHeight });
    });
  }, []);
  useEffect(() => { onRowsScroll(); }, [onRowsScroll, rowH, view]);
  const move = useCallback((delta: number) => {
    if (!rows?.length) return;
    const i = rows.findIndex((r) => r.key === selected);
    const next = rows[Math.min(rows.length - 1, Math.max(0, (i < 0 ? 0 : i + delta)))];
    if (!next) return;
    setSelected(next.key);
    const el = rowsRef.current;
    const j = rows.indexOf(next);
    // Roving focus: if a row had the keyboard focus, it moves with the selection.
    if (el && el.contains(document.activeElement) && (document.activeElement as HTMLElement).getAttribute("role") === "option") {
      requestAnimationFrame(() => el.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.key)}"]`)?.focus());
    }
    if (el && rowH > 0) {
      const top = j * rowH, bottom = top + rowH;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    } else {
      el?.querySelector(`[data-id="${CSS.escape(next.key)}"]`)?.scrollIntoView?.({ block: "nearest" });
    }
    if (i >= rows.length - 5) loadMore();
  }, [rows, selected, loadMore, rowH]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = keyAction(e, settings.shortcuts);
      if (!a) return;
      if (settingsAt.open) { if (a === "palette") { setPalette(true); e.preventDefault(); } return; }
      if (help || menuOpen || ctx || picker || confirmDel || palette || tagging || folderAsk || snoozing || blocking || treeCopy) { if (a === "escape") { setHelp(false); setMenuOpen(false); } return; }
      if (a === "palette") { setPalette(true); e.preventDefault(); return; }
      if (a === "undo") { if (actions.toast?.undo) { actions.toast.undo(); e.preventDefault(); } return; }
      switch (a) {
        case "next": move(1); break;
        case "prev": move(-1); break;
        case "open": if (current && (e.target as HTMLElement | null)?.closest?.("button, a, input") == null) setPane("reader"); else return; break;
        case "escape": if (checked.size) setChecked(new Set()); else { setPane("list"); setDrawer(false); } break;
        case "archive": act("archive", targetsFor()); break;
        case "trash": act("trash", targetsFor()); break;
        case "moveTo": { const t = targetsFor(); if (t.length) setPicker({ mode: "move", targets: t }); break; }
        case "check": if (current) setChecked((c) => { const n = new Set(c); if (n.has(current.key)) n.delete(current.key); else n.add(current.key); return n; }); break;
        case "selectAll": if (rows) setChecked(new Set(rows.map((r) => r.key))); break;
        case "compose": void openCompose("new"); break;
        case "search": searchBox.current?.focus(); break;
        case "tags": { const t = targetsFor(); if (t.length) setTagging(t); break; }
        case "snooze": { const t = targetsFor(); if (t.length) setSnoozing(t); break; }
        case "reply": case "replyAll": case "forward": if (current) void openCompose(a, current); break;
        case "menu": {
          const t = targetsFor();
          const el = current && rowsRef.current?.querySelector(`[data-id="${CSS.escape(current.key)}"]`);
          const r = el?.getBoundingClientRect();
          if (t.length) setCtx({ x: r ? r.left + 40 : 200, y: r ? r.bottom : 200, targets: t });
          break;
        }
        case "toggleUnread": if (current) toggle(current, "unread"); break;
        case "toggleFlag": if (current) toggle(current, "flagged"); break;
        case "help": setHelp(true); break;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, current, toggle, help, menuOpen, ctx, picker, confirmDel, actions, act, targetsFor, checked, rows, openCompose, palette, tagging, folderAsk, settingsAt.open, snoozing, blocking, treeCopy, settings.shortcuts]);

  const closeSave = () => { setSaving(false); setTimeout(() => document.querySelector<HTMLElement>(".savebar button")?.focus(), 0); };
  const saveBar = <SaveBar unsaved={settings.unsaved} onSave={() => setSaving(true)} />;
  const canRecover = about?.pages.includes("recover_settings") ?? false;
  const saveDialog = saving && settings.unsaved
    ? <RecoverPage.Provider value={canRecover}><SaveDialog client={client} pageKey={pageKey} signOut={false} onClose={closeSave} onSaved={() => { setSaving(false); setSettings((cur) => ({ ...cur, unsaved: false })); }} /></RecoverPage.Provider>
    : null;

  if (settingsAt.open) {
    return (
      <>
        <div className="app">
        {saveBar}
        <Settings section={settingsAt.section} onSection={(sec) => openSettings(sec)} onClose={closeSettings} narrow={narrow}
          about={about} prefs={prefs} onPrefs={setPrefs} accounts={accounts} looks={looks} settings={settings}
          onReorder={reorderAccounts} onStyle={setAccountStyle} onImageSenders={(image_senders) => saveSettings({ image_senders })} onShortcuts={(shortcuts) => saveSettings({ shortcuts })} onHighlights={(highlights) => saveSettings({ highlights })} onOnlySubscribed={(only_subscribed_folders) => { setSettings((cur) => ({ ...cur, only_subscribed_folders })); client.settings({ only_subscribed_folders }).then((r) => { setSettings(r); refreshAccounts(); }).catch((e) => { setSettings((cur) => ({ ...cur, only_subscribed_folders: !only_subscribed_folders })); setError(fail(e)); }); }} onFoldersChanged={() => refreshAccounts()} onIdentities={setIdentities} client={client} />
        </div>
        {saveDialog}
        {palette && <Palette items={paletteItems.map((it) => (it.id.startsWith("settings") ? it : { ...it, run: () => { closeSettings(); it.run(); } }))} score={fuzzy} onClose={() => setPalette(false)} onSearch={(q) => { closeSettings(); searchHere(q); }} />}
        {error && <div className="toast" role="alert">{error}</div>}
      </>
    );
  }

  return (
    <div className="app">
    {saveBar}
    <div className="shell" data-pane={pane} data-drawer={drawer || undefined} data-reading={prefs.readingPane}>
      <aside className="side" aria-label="Mailboxes">
        <nav className="side-scroll" aria-label="Mailboxes">
          <Sidebar accounts={accounts} view={view} looks={looks} expanded={prefs.expanded} openFolders={prefs.openFolders} onToggle={toggleExpanded} onToggleFolder={toggleFolder} onSelect={selectView} checking={checking} onCheck={checkMail}
            dragging={dragging} onDrop={onDropTo} onReorder={reorderAccounts}
            saved={settings.saved_searches} onRunSaved={(sv) => runSearch(sv.q)}
            onRemoveSaved={(sv) => saveSettings({ saved_searches: settings.saved_searches.filter((x) => x.name !== sv.name) })}
            favorites={settings.favorites} onFavorites={(favorites) => saveSettings({ favorites })}
            tags={knownTags} onTag={(t) => runSearch(`tag:${t}`, "everywhere")}
            onFolder={(a) => (a.kind === "copyTree" ? setTreeCopy(a) : setFolderAsk(a))} onFolderMove={moveFolder} />
        </nav>
        <RecoverPage.Provider value={canRecover}>
          <ProfileMenu about={about} prefs={prefs} onPrefs={setPrefs} open={menuOpen} onOpen={setMenuOpen} onShortcuts={() => setHelp(true)} onSettings={openSettings} pageKey={pageKey} client={client} onSaved={() => setSettings((cur) => ({ ...cur, unsaved: false }))} checkUnsaved={() => client.settings().then((s) => { const local = settings.unsaved; setSettings((cur) => ({ ...s, unsaved: cur.unsaved || s.unsaved })); return local || s.unsaved; })} />
        </RecoverPage.Provider>
      </aside>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}

      <section className="list" aria-label="Messages" aria-busy={messages === null || undefined} style={prefs.listWidth ? { flexBasis: prefs.listWidth } : undefined}>
        <div className="list-h">
          <button className="tb menu-btn" aria-label="Mailboxes" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
          <h1>{view.title}</h1>
          <button className="tb new-msg" onClick={() => void openCompose("new")} aria-keyshortcuts="c" title="New message (c)">New message</button>
        </div>
        {(() => {
          const inFolder = view.search ? (view.search.scope === "folder" && view.search.folder ? view.search.folder.title : null) : (view.path.startsWith("imap_") ? view.title : null);
          const searchLabel = inFolder ? `Search in ${inFolder}` : "Search mail";
          const parsed = parseSearch(searchText);
          const unread = parsed.unread === true, flagged = parsed.flagged === true, attachment = parsed.attachment === true;
          const when = whenOf(searchText);
          const n = (when ? 1 : 0) + (unread ? 1 : 0) + (flagged ? 1 : 0) + (attachment ? 1 : 0);
          return (
            <form className="searchbar" role="search" onSubmit={(e) => { e.preventDefault(); searchHere(searchText); }}>
              <input ref={searchBox} type="search" placeholder={searchLabel} aria-label={searchLabel} value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Escape") { (e.target as HTMLInputElement).blur(); } e.stopPropagation(); }} />
              <button type="button" className="tb" title="Filters" aria-expanded={filtersOpen} aria-controls="search-filters"
                onClick={() => setFiltersOpen(!filtersOpen)}>
                <span className="ico"><Icon d={ICONS.filter} /></span><span className="lbl">Filters</span>{!filtersOpen && n > 0 ? ` (${n})` : ""}
              </button>
              {filtersOpen && (
                <div id="search-filters" className="filters" role="group" aria-label="Search filters">
                  <select aria-label="Time" className={when ? "chip on" : "chip"} value={when}
                    onChange={(e) => { if (e.target.value !== "custom") applySearchText(setWhen(searchText, e.target.value)); }}
                    onKeyDown={(e) => e.stopPropagation()}>
                    <option value="">Any time</option>
                    <option value="today">Today</option>
                    <option value="yesterday">Yesterday</option>
                    <option value="7d">Last 7 days</option>
                    <option value="30d">Last 30 days</option>
                    <option value="3m">Last 3 months</option>
                    <option value="12m">Last 12 months</option>
                    {when === "custom" && <option value="custom">Custom dates</option>}
                  </select>
                  <button type="button" className="chip" aria-pressed={unread} title="Unread" onClick={() => applySearchText(setFilter(searchText, "unread", !unread))}><span className="ico"><Icon d={ICONS.markUnread} /></span><span className="lbl">Unread</span></button>
                  <button type="button" className="chip" aria-pressed={flagged} title="Flagged" onClick={() => applySearchText(setFilter(searchText, "flagged", !flagged))}><span className="ico"><Icon d={ICONS.flag} /></span><span className="lbl">Flagged</span></button>
                  <button type="button" className="chip" aria-pressed={attachment} title="With attachments" onClick={() => applySearchText(setFilter(searchText, "attachment", !attachment))}><span className="ico"><Icon d={ICONS.clip} /></span><span className="lbl">With attachments</span></button>
                </div>
              )}
            </form>
          );
        })()}
        {multi && accounts && (
          <div className="chips" role="group" aria-label="Show accounts">
            <button className="chip" aria-pressed={onlyAccounts.length === 0} onClick={() => setOnlyAccounts([])}>All</button>
            {accounts.map((a) => {
              const on = onlyAccounts.includes(a.id);
              return (
                <button key={a.id} className="chip" aria-pressed={on} style={{ "--h": looks.get(a.id)?.hex } as CSSProperties}
                  onClick={(e) => setOnlyAccounts((cur) => (e.metaKey || e.ctrlKey || e.shiftKey
                    ? (on ? cur.filter((x) => x !== a.id) : [...cur, a.id])
                    : (on && cur.length === 1 ? [] : [a.id])))}>
                  <span className="chip-dot" aria-hidden="true" />{a.name}
                </button>
              );
            })}
          </div>
        )}
        {view.search && (() => {
          const s = view.search;
          const inTitle = s.scope === "folder" && s.folder ? ` in ${s.folder.title}` : "";
          return (
            <div className="results-bar">
              <span>{messages ? `${messages.length === 200 ? "200+" : messages.length} found${inTitle}` : "Searching…"}</span>
              {s.scope === "everywhere"
                ? <button className="link" onClick={() => runSearch(s.raw, s.folder ? "folder" : "inboxes", s.folder)}>{s.folder ? `Search only in ${s.folder.title}` : "Search inboxes only"}</button>
                : <button className="link" onClick={() => runSearch(s.raw, "everywhere", s.folder)}>Search all folders</button>}
              <button className="link" onClick={() => setFolderAsk({ kind: "create", account: "__saved__" })}>Save search</button>
              <button className="link" onClick={clearSearch}>Clear</button>
            </div>
          );
        })()}
        {checked.size > 0 && (() => {
          const ts = targetsFor();
          return (
            <div className="selbar" role="toolbar" aria-label={`${checked.size} selected`}>
              <span className="selbar-n" aria-live="polite">{checked.size} selected</span>
              <button className="tb" onClick={() => act("archive", ts)}>Archive</button>
              <button className="tb" onClick={() => setPicker({ mode: "move", targets: ts })}>Move to…</button>
              <button className="tb" onClick={() => act("trash", ts)}>Trash</button>
              <button className="tb" aria-label="More actions" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setCtx({ x: r.left, y: r.bottom + 4, targets: ts }); }}>More</button>
              <button className="tb" onClick={() => setChecked(new Set())}>Done</button>
            </div>
          );
        })()}
        <div className="rows" ref={rowsRef} onScroll={onRowsScroll} data-dragging={dragging || undefined}>
          {error && <div className="error" role="alert">{error}</div>}
          {!error && messages === null && <>
            <span className="sr-only" role="status">Loading messages</span>
            {Array.from({ length: 8 }, (_, i) => <SkelRow key={i} />)}
          </>}
          {messages?.length === 0 && <div className="empty">No messages here.</div>}
          <div className="probe" aria-hidden="true">
            <div ref={probe} className="row"><span className="dot" /><span className="tile">AA</span>
              <span className="body"><span className="line"><span className="from">Sample</span><span className="when">12:00</span></span>
                <span className="subj">Sample</span><span className="prev">Sample</span></span></div>
          </div>
          {rows && rows.length > 0 && (() => {
            const n = rows.length;
            const virtual = rowH > 0;
            const first = virtual ? Math.max(0, Math.floor(win.top / rowH) - 12) : 0;
            const last = virtual ? Math.min(n, Math.ceil((win.top + win.h) / rowH) + 12) : n;
            const shown = rows.slice(first, last);
            const hasSel = shown.some((r) => r.key === selected);
            return (
              <div className="vlist" role="listbox" aria-multiselectable="true" aria-label={view.title} style={virtual ? { height: n * rowH } : undefined}>
                {rows.slice(first, last).map((c, k) => (
                  <Row key={c.key} c={c} index={first + k} total={n} top={virtual ? (first + k) * rowH : null} height={virtual ? rowH : null}
                    selected={c.key === selected} tabStop={c.key === selected || (!hasSel && k === 0)} checked={checked.has(c.key)} account={accName(c.latest.account)} color={looks.get(c.latest.account)?.hex} mono={looks.get(c.latest.account)?.mono}
                    onOpen={openMessage} onContext={onRowContext} onDragStart={onRowDragStart} onDragEnd={() => setDragging(null)} onSwipe={onSwipe} onAct={onRowAct} touch={narrowMedia} swipeLabels={swipeLabels}
                    {...rowHighlight(settings.highlights, c, accName(c.latest.account))} />
                ))}
              </div>
            );
          })()}
          {cursor && <div ref={sentinel} className="more">{loadingMore ? <>
            <span className="sr-only" role="status">Loading older messages</span>
            <SkelRow /><SkelRow /><SkelRow />
          </> : <button className="nav-item" onClick={loadMore}>Load older messages</button>}</div>}
        </div>
      </section>

      <Splitter width={prefs.listWidth} onWidth={(listWidth) => setPrefs({ listWidth })} />
      <main className="reader" aria-label="Message">
        {current
          ? <Reader key={current.key} client={client} conversation={current} accountName={accName} color={(id) => looks.get(id)?.hex ?? "#888"} mono={(id) => looks.get(id)?.mono ?? monogram(accName(id))}
              accounts={accounts ?? []} markRead={prefs.markRead} visible={!narrow || pane === "reader"} autoRead={!manualUnread.has(current.key)} onRead={markRead}
              onToggleUnread={() => toggle(current, "unread")} onToggleFlag={() => toggle(current, "flagged")}
              onArchive={() => act("archive", [current])} onTrash={() => act("trash", [current])}
              onMove={() => setPicker({ mode: "move", targets: [current] })}
              onMore={(x, y) => setCtx({ x, y, targets: [current] })}
              onBack={() => setPane("list")} onError={fail}
              imageSenders={settings.image_senders} onAlwaysImages={alwaysImages}
              mailTone={dark ? (prefs.lightMail ? "paper" : "invert") : undefined}
              onReply={(m) => void openCompose(m, current)}
              onEditDraft={isDraft(current) ? () => void openDraft(current) : undefined} />
          : <div className="empty">Select a message to read it.</div>}
      </main>

      {composers.map((c) => (
        <Composer key={c.key} client={client} state={c} identities={identities} suggestions={suggestions} phone={narrow}
          onChange={(p) => patchComposer(c.key, p)} onSend={sendLater} onSchedule={schedule} onDiscard={discard}
          onClose={(saved) => { setComposers((cs) => cs.filter((x) => x.key !== c.key)); actions.show({ text: saved ? "Draft saved." : "Closed." }); }} />
      ))}
      {composers.some((c) => c.minimized) && (
        <div className="tray" aria-label="Drafts being written">
          {composers.filter((c) => c.minimized).map((c) => (
            <button key={c.key} className="tray-chip" onClick={() => setComposers((cs) => cs.map((x) => ({ ...x, minimized: x.key !== c.key })))}>
              {c.subject || c.title}
            </button>
          ))}
        </div>
      )}
      {treeCopy && accounts && (
        <AccountPicker title={`Copy "${treeCopy.name}" and its folders to`} accounts={accounts.filter((x) => x.id !== treeCopy.account)}
          note="Every message is copied; nothing changes in the original. A folder with the same name must not exist there yet."
          onClose={() => setTreeCopy(null)}
          onPick={(dest) => {
            const src = accounts.find((x) => x.id === treeCopy.account);
            const root = src?.folders.find((f) => f.path_hex === treeCopy.folder);
            if (!src || !root) return;
            actions.show({ text: `Copying "${root.name}" to ${dest.name}…` });
            copyTree(client, src, root, dest, (pr) => actions.show({ text: `Copying to ${dest.name}: ${pr.copied} messages${pr.failed ? `, ${pr.failed} failed` : ""} (${pr.folder})…` }))
              .then((r) => { refreshAccounts(); actions.show({ text: `Copied ${r.folders} folder${r.folders === 1 ? "" : "s"} and ${r.copied} messages to ${dest.name}.${r.failed ? ` ${r.failed} couldn't be copied.` : ""}`, error: r.failed > 0 }); })
              .catch((e) => { refreshAccounts(); actions.show({ text: e instanceof Error && !(e instanceof ApiError) ? e.message : fail(e), error: true }); });
          }} />
      )}
      {blocking && <BlockDialog load={(scope) => client.block(blocking.latest, "status", scope)} onClose={() => setBlocking(null)}
        onDo={(action, scope) => {
          const m = blocking.latest;
          client.block(m, action, scope).then((r) => {
            const what = r.target;
            actions.show({ text: r.blocked ? `${what} blocked.` : `${what} unblocked.`,
              ...(r.changed ? { undo: () => { void client.block(m, r.blocked ? "unblock" : "block", scope).then(() => actions.show({ text: "Undone." })).catch((e) => actions.show({ text: fail(e), error: true })); } } : {}) });
          }).catch((e) => actions.show({ text: fail(e), error: true }));
        }} />}
      {snoozing && <SnoozePicker count={snoozing.length} onPick={(at) => snooze(snoozing, at)} onClose={() => setSnoozing(null)} />}
      {palette && <Palette items={paletteItems} score={fuzzy} onClose={() => setPalette(false)} onSearch={(q) => searchHere(q)} />}
      {tagging && (() => {
        const all = tagging.flatMap((c) => c.members);
        const cur = new Map<string, "all" | "some">();
        for (const t of new Set([...knownTags, ...all.flatMap((m) => m.tags ?? [])])) {
          const n = all.filter((m) => m.tags?.includes(t)).length;
          if (n) cur.set(t, n === all.length ? "all" : "some");
        }
        return <TagPicker known={[...new Set([...knownTags, ...all.flatMap((m) => m.tags ?? [])])]} current={cur}
          onToggle={(t, add) => toggleTag(tagging, t, add)} onClose={() => setTagging(null)} />;
      })()}
      {folderAsk && folderAsk.account === "__saved__" && (
        <Prompt title="Save search" label="Name" initial={view.search?.raw ?? ""} action="Save" onClose={() => setFolderAsk(null)}
          validate={(v) => (v.length > 80 ? "Use 80 characters or fewer." : null)} onSubmit={saveSearch} />
      )}
      {folderAsk && folderAsk.account !== "__saved__" && folderAsk.kind !== "delete" && (
        <Prompt title={folderAsk.kind === "create" ? "New folder" : "Rename folder"} label="Folder name" initial={folderAsk.name ?? ""}
          action={folderAsk.kind === "create" ? "Create" : "Rename"} onClose={() => setFolderAsk(null)}
          validate={(v) => (/[/\\*%]/.test(v) ? "Folder names can't contain / \\ * or %." : /^inbox$/i.test(v) ? "That name is reserved." : v.length > 200 ? "That name is too long." : null)}
          onSubmit={(name) => doFolder(folderAsk, name)} />
      )}
      {folderAsk && folderAsk.kind === "delete" && (
        <Confirm title={`Delete the folder “${folderAsk.name}”?`} text="The folder and every message in it are removed from the server. This can't be undone."
          action="Delete folder" onConfirm={() => doFolder(folderAsk)} onClose={() => setFolderAsk(null)} />
      )}
      {ctx && <ContextMenu x={ctx.x} y={ctx.y} items={menuFor(ctx.targets)} label="Message actions" onClose={() => setCtx(null)} />}
      {picker && accounts && <FolderPicker accounts={accounts} title={picker.mode === "move" ? "Move to folder" : "Copy to folder"}
        exclude={picker.mode === "move" ? sameFolder(picker.targets) : null}
        onPick={(d) => act(picker.mode, picker.targets, d)} onClose={() => setPicker(null)} />}
      {confirmDel && <Confirm title={confirmDel.length === 1 ? "Delete this message permanently?" : `Delete ${confirmDel.length} conversations permanently?`}
        text="They're removed from the server right away and can't be recovered, not even with Undo." action="Delete permanently"
        onConfirm={() => act("delete", confirmDel, undefined, true)} onClose={() => setConfirmDel(null)} />}
      {actions.toast && (
        <div className="toast" role="status" aria-live="polite" data-error={actions.toast.error || undefined}>
          <span>{actions.toast.text}</span>
          {actions.toast.undo && <button className="link" onClick={actions.toast.undo}>Undo</button>}
          <button className="toast-x" aria-label="Dismiss" onClick={actions.dismiss}>×</button>
        </div>
      )}
      {help && (
        <div className="modal-scrim" onClick={() => setHelp(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="kbd-h" onClick={(e) => e.stopPropagation()}>
            <h2 id="kbd-h">Keyboard shortcuts</h2>
            <dl className="kbd">{shortcutRows(settings.shortcuts).map((s) => <div key={s.keys}><dt><kbd>{s.keys}</kbd></dt><dd>{s.label}</dd></div>)}</dl>
            <button className="tb" autoFocus onClick={() => setHelp(false)}>Close</button>
          </div>
        </div>
      )}
      {saveDialog}
    </div>
    </div>
  );
}

/** Drag (or arrow keys) to resize the message list; double-click resets. Width remembered per device. */
function Splitter({ width, onWidth }: { width: number | null; onWidth: (w: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const current = () => width ?? ref.current?.previousElementSibling?.getBoundingClientRect().width ?? 410;
  const onPointerDown = (e: React.PointerEvent) => {
    const list = ref.current?.previousElementSibling as HTMLElement | null;
    if (!list) return;
    e.preventDefault();
    const left = list.getBoundingClientRect().left;
    const move = (ev: PointerEvent) => onWidth(clampListWidth(ev.clientX - left));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.classList.remove("resizing"); };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div ref={ref} className="splitter" role="separator" aria-orientation="vertical" aria-label="Resize message list" tabIndex={0}
      aria-valuemin={LIST_MIN} aria-valuemax={LIST_MAX} aria-valuenow={Math.round(current())}
      onPointerDown={onPointerDown} onDoubleClick={() => onWidth(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        if (e.key === "ArrowLeft") { onWidth(clampListWidth(current() - step)); e.preventDefault(); e.stopPropagation(); }
        if (e.key === "ArrowRight") { onWidth(clampListWidth(current() + step)); e.preventDefault(); e.stopPropagation(); }
        if (e.key === "Home") { onWidth(null); e.preventDefault(); }
      }} />
  );
}

type RowProps = {
  c: Conversation; index: number; total: number; top: number | null; height: number | null; selected: boolean; checked: boolean;
  account: string; color: string | undefined; mono: string | undefined; touch: boolean;
  onOpen: (key: string, mods?: { meta: boolean; shift: boolean }) => void;
  onContext: (key: string, x: number, y: number) => void;
  onDragStart: (key: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onSwipe: (key: string, dir: "left" | "right") => void;
  /** Quick actions: pointer shortcut only, hidden from the accessibility tree. */
  onAct: (key: string, what: "archive" | "trash" | "move" | "read" | "flag" | "snooze") => void;
  swipeLabels: { left: string | null; right: string | null };
  /** Highlight rules (Settings): bold row, and labels joined by newlines (a rule's text never has one). */
  hlBold: boolean; hlLabels: string;
  /** One row is in the Tab order (the selected one); arrows and j/k move between rows. */
  tabStop: boolean;
};

function rowHighlight(rules: Highlight[] | undefined, c: Conversation, account: string) {
  const h = rules?.length ? highlightFor(rules, c.latest, account) : { bold: false, labels: [] as string[] };
  return { hlBold: h.bold, hlLabels: h.labels.join("\n") };
}

const SWIPE_PX = 96, LONG_PRESS_MS = 500;

/** Loading rows: the shape of a row, shimmering. */
const SkelRow = () => (
  <div className="row skel-row" aria-hidden="true">
    <span className="sk sk-tile" />
    <span className="body">
      <span className="sk sk-a" /><span className="sk sk-b" /><span className="sk sk-c" />
    </span>
  </div>
);

/**
 * One list row. Memoised so moving the selection re-renders two rows, not the whole list.
 * Mouse: click, Cmd/Ctrl/Shift-click, right-click, drag to a folder.
 * Touch: tap, long-press for the menu, swipe left for Trash and right for Archive.
 */
const Row = memo(function Row({ c, index, total, top, height, selected, checked, account, color, mono, touch, onOpen, onContext, onDragStart, onDragEnd, onSwipe, onAct, swipeLabels, tabStop, hlBold, hlLabels }: RowProps) {
  const m = c.latest;
  const n = c.members.length;
  const [dx, setDx] = useState(0);
  const gesture = useRef<{ x: number; y: number; id: number; timer: ReturnType<typeof setTimeout> | undefined; swiping: boolean; long: boolean } | null>(null);
  const end = () => { if (gesture.current) clearTimeout(gesture.current.timer); gesture.current = null; };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch") return;
    const g = { x: e.clientX, y: e.clientY, id: e.pointerId, swiping: false, long: false, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    g.timer = setTimeout(() => { g.long = true; onContext(c.key, g.x, g.y); }, LONG_PRESS_MS);
    gesture.current = g;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    const mx = e.clientX - g.x, my = e.clientY - g.y;
    if (!g.swiping && Math.abs(my) > 10) { end(); setDx(0); return; }       // vertical: let the list scroll
    if (Math.abs(mx) > 10) { clearTimeout(g.timer); g.swiping = true; }
    if (g.swiping) setDx(Math.max(-160, Math.min(160, mx)));
  };
  const onPointerUp = () => {
    const g = gesture.current;
    if (g?.swiping && Math.abs(dx) >= SWIPE_PX && (dx < 0 ? swipeLabels.left : swipeLabels.right)) onSwipe(c.key, dx < 0 ? "left" : "right");
    end(); setDx(0);
  };

  const pos = top === null ? undefined : { position: "absolute" as const, top: 0, height: height ?? undefined };
  const swipeHint = dx === 0 ? null : dx < 0 ? swipeLabels.left : swipeLabels.right;
  return (
    <div className="row-wrap" style={pos ? { ...pos, left: 0, right: 0, transform: `translateY(${top}px)` } : undefined}
      data-swipe={swipeHint ? (dx < 0 ? "left" : "right") : undefined} data-armed={Math.abs(dx) >= SWIPE_PX || undefined}>
      {swipeHint && <span className="swipe-label" aria-hidden="true">{swipeHint}</span>}
      <button data-id={c.key} role="option" tabIndex={tabStop ? 0 : -1} aria-selected={selected || checked} aria-posinset={index + 1} aria-setsize={total}
        style={{ height: height ?? undefined, transform: dx ? `translateX(${dx}px)` : undefined }}
        className={`row${c.unread ? " unread" : ""}${checked ? " checked" : ""}${hlBold ? " hl-bold" : ""}`} draggable={!touch}
        onClick={(e) => { if (gesture.current?.long) return; onOpen(c.key, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey }); }}
        onContextMenu={(e) => { e.preventDefault(); if (!touch) onContext(c.key, e.clientX, e.clientY); }}
        onDragStart={(e) => onDragStart(c.key, e)} onDragEnd={onDragEnd}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { end(); setDx(0); }}>
        <span className={`dot${c.unread ? " on" : ""}`} aria-label={c.unread ? "Unread" : undefined} />
        <span className="tile" title={account} style={{ "--h": color } as CSSProperties}>{mono ?? monogram(account)}</span>
        <span className="body">
          <span className="line">
            <span className="from">{displayName(m.from)}</span>
            {n > 1 && <span className="thread-n" aria-label={`${n} messages`}>{n}</span>}
            {c.flagged && <span className="flag" aria-label="Flagged">
              <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 11V1.6M3 2h6.5L8 4.25 9.5 6.5H3" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round" /></svg>
            </span>}
            <span className="when">{listDate(m.date)}</span>
          </span>
          <span className="subj">
            {hlBold && <span className="sr-only">Highlighted. </span>}
            {hlLabels && hlLabels.split("\n").map((t) => <span key={`hl-${t}`} className="tag-chip hl-chip" title={t}>{t}</span>)}
            {(() => { const tags = [...new Set(c.members.flatMap((x) => x.tags ?? []))]; return tags.length ? tags.slice(0, 3).map((t) => <span key={t} className="tag-chip">{tagLabel(t)}</span>) : null; })()}
            {m.subject || "(no subject)"}
          </span>
          {m.preview && <span className="prev">{m.preview}</span>}
        </span>
      </button>
      {!touch && (
        <span className="row-acts" aria-hidden="true">
          <button type="button" tabIndex={-1} title="Archive" onClick={() => onAct(c.key, "archive")}><Icon d={ICONS.archive} /></button>
          <button type="button" tabIndex={-1} title="Move to Trash" onClick={() => onAct(c.key, "trash")}><Icon d={ICONS.trash} /></button>
          <button type="button" tabIndex={-1} title="Move to…" onClick={() => onAct(c.key, "move")}><Icon d={ICONS.move} /></button>
          <button type="button" tabIndex={-1} title={c.unread ? "Mark as read" : "Mark as unread"} onClick={() => onAct(c.key, "read")}>
            <Icon d={c.unread ? ICONS.markRead : ICONS.markUnread} />
          </button>
          <button type="button" tabIndex={-1} title={c.flagged ? "Remove flag" : "Flag"} onClick={() => onAct(c.key, "flag")}><Icon d={ICONS.flag} /></button>
          <button type="button" tabIndex={-1} title="Snooze…" onClick={() => onAct(c.key, "snooze")}><Icon d="M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM8 5v3.2l2.2 1.3" /></button>
        </span>
      )}
    </div>
  );
});
