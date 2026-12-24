import type { CSSProperties, KeyboardEvent as ReactKeyEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "./errors";
import { ACTION_LABELS, ACTION_ORDER, actionKeys, DEFAULT_KEYS, FIXED_SHORTCUTS, keyError, keyLabel, keyString, type Rebindable } from "./keyboard";
import { FIELD_LABEL, FIELDS, type Highlight, type HighlightField, ruleError, ruleLine } from "./highlights";
import { ACCOUNT_COLORS, COLOR_HEX, COLOR_NAME, cleanMono, type Look } from "./look";
import { type Prefs, SWIPE_ACTIONS, type SwipeAction } from "./prefs";
import { Segmented } from "./ProfileMenu";
import { moveId } from "./Sidebar";
import type { Client, IdentityFields } from "./api";
import type { About, Account, AccountStyle, ConnectionTest, FolderRole, FolderRow, ServerCheck, Settings as SettingsData } from "./types";
import { type Identity, sigFragment } from "./compose";
import { Confirm, ContextMenu, type MenuItem, Prompt } from "./Menus";

/**
 * Settings screen. What the new interface owns is edited here and applies at once:
 * appearance and reading per device, account order/colour/monogram in Cypht's settings.
 * Everything Cypht already manages well (servers and passwords, identities, filters, contacts…)
 * opens Cypht's own page, restyled, so credentials are only ever entered in Cypht's forms.
 */
export type SectionId =
  | "appearance" | "reading" | "accounts" | "identities" | "folders" | "filters"
  | "contacts" | "calendar" | "signin" | "pgp" | "shortcuts" | "highlights" | "backup" | "about";

type Section = { id: SectionId; label: string; words: string; pages?: string[] };
const NAV: { group: string; items: Section[] }[] = [
  { group: "General", items: [
    { id: "appearance", label: "Appearance", words: "theme dark light view compact comfortable text size font colour color reading pane layout" },
    { id: "reading", label: "Reading", words: "mark as read conversations threads images remote senders privacy swipe touch gestures" },
  ] },
  { group: "Mail", items: [
    { id: "accounts", label: "Accounts and servers", words: "imap smtp server password order monogram colour color test connection add remove" },
    { id: "identities", label: "Identities and signatures", words: "profiles from signature reply-to sign" },
    { id: "folders", label: "Folders", words: "subscribe special folders sent drafts trash archive", pages: ["folders"] },
    { id: "filters", label: "Filters and blocked senders", words: "sieve rules block spam", pages: ["sieve_filters", "block_list"] },
  ] },
  { group: "People and calendar", items: [
    { id: "contacts", label: "Contacts", words: "address book carddav ldap", pages: ["contacts"] },
    { id: "calendar", label: "Calendar", words: "events", pages: ["calendar"] },
  ] },
  { group: "Security", items: [
    { id: "signin", label: "Password and sign-in", words: "password two-factor 2fa", pages: ["change_password", "settings"] },
    { id: "pgp", label: "PGP keys", words: "encryption signing", pages: ["pgp"] },
  ] },
  { group: "Advanced", items: [
    { id: "shortcuts", label: "Keyboard shortcuts", words: "keys hotkeys rebind change reset" },
    { id: "highlights", label: "Highlights", words: "bold tag label rules list emphasis important sender" },
    { id: "backup", label: "Save and all settings", words: "export import save all cypht settings", pages: ["save", "settings"] },
    { id: "about", label: "About", words: "version update cypht" },
  ] },
];
export const SECTION_IDS = NAV.flatMap((g) => g.items.map((i) => i.id));

type Props = {
  section: SectionId | null;
  onSection: (s: SectionId | null) => void;
  onClose: () => void;
  narrow: boolean;
  about: About | null;
  prefs: Prefs;
  onPrefs: (p: Partial<Prefs>) => void;
  accounts: Account[] | null;
  looks: Map<string, Look>;
  settings: SettingsData;
  onReorder: (ids: string[]) => void;
  onStyle: (id: string, style: AccountStyle) => void;
  onImageSenders: (list: string[]) => void;
  onShortcuts: (map: SettingsData["shortcuts"]) => void;
  onHighlights: (rules: Highlight[]) => void;
  onOnlySubscribed: (on: boolean) => void;
  onFoldersChanged: () => void;
  onIdentities: (list: Identity[]) => void;
  client: Client;
};

export function Settings(p: Props) {
  const [q, setQ] = useState("");
  const pages = p.about?.pages ?? [];
  const available = (s: Section) => !s.pages || s.pages.some((x) => pages.includes(x));
  const groups = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return NAV.map((g) => ({ ...g, items: g.items.filter((s) => available(s) && words.every((w) => `${s.label} ${s.words}`.toLowerCase().includes(w))) }))
      .filter((g) => g.items.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, pages.join(",")]);
  const current = p.section ?? (p.narrow ? null : "appearance");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (p.section) heading.current?.focus(); }, [p.section]);
  const label = NAV.flatMap((g) => g.items).find((s) => s.id === current)?.label ?? "Settings";

  return (
    <div className="settings" data-open={current ? "section" : "nav"}
      onKeyDown={(e) => {
        const t = e.target as HTMLElement;
        if (e.key === "Escape" && !t.closest("input, textarea, select")) { e.stopPropagation(); p.onClose(); }
      }}>
      <nav className="set-nav" aria-label="Settings">
        <div className="set-top">
          <button className="tb" onClick={p.onClose}>Back to mail</button>
        </div>
        <h1 className="set-title">Settings</h1>
        <input className="set-search" type="search" placeholder="Search settings" aria-label="Search settings" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups.length === 0 && <p className="set-none">No settings match “{q}”.</p>}
        {groups.map((g) => (
          <div key={g.group} className="nav-group">
            <h2 className="nav-h">{g.group}</h2>
            {g.items.map((s) => (
              <button key={s.id} className="nav-item" aria-current={s.id === current ? "page" : undefined} onClick={() => p.onSection(s.id)}>
                <span className="nav-label">{s.label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      {current && (
        <main className="set-body" aria-labelledby="set-h">
          {p.narrow && <button className="tb set-back" onClick={() => p.onSection(null)}>All settings</button>}
          <h2 id="set-h" ref={heading} tabIndex={-1}>{label}</h2>
          <Body {...p} id={current} pages={pages} />
        </main>
      )}
    </div>
  );
}

function Body(p: Props & { id: SectionId; pages: string[] }) {
  switch (p.id) {
    case "appearance": return <Appearance {...p} />;
    case "reading": return <Reading {...p} />;
    case "accounts": return <Accounts {...p} />;
    case "shortcuts": return <Shortcuts {...p} />;
    case "highlights": return <Highlights {...p} />;
    case "about": return <AboutSection about={p.about} />;
    case "identities": return <Identities {...p} />;
    case "folders": return <Folders {...p} />;
    case "filters": return <Cypht pages={p.pages} links={[["sieve_filters", "Open filters"], ["block_list", "Open blocked senders"]]}>Server-side rules (Sieve) that sort, forward or block mail before it reaches you.</Cypht>;
    case "contacts": return <Cypht pages={p.pages} links={[["contacts", "Open contacts"]]}>Your address books, including CardDAV and LDAP sources.</Cypht>;
    case "calendar": return <Cypht pages={p.pages} links={[["calendar", "Open calendar"]]}>Cypht's calendar.</Cypht>;
    case "signin": return <Cypht pages={p.pages} links={[["change_password", "Change password"], ["settings", "Two-factor and other sign-in settings"]]}>Your Cypht password and, if enabled on this server, two-factor sign-in.</Cypht>;
    case "pgp": return <Cypht pages={p.pages} links={[["pgp", "Open PGP keys"]]}>Keys for encrypting and signing messages.</Cypht>;
    case "backup": return <Cypht pages={p.pages} links={[["save", "Save settings now"], ["settings", "All Cypht settings"]]}>Settings changed in this session are kept until you sign out, when you're asked for your password to save them. You can also save them now, or open every Cypht setting at once.</Cypht>;
  }
}

function Row({ title, hint, children }: { title: string; hint?: string | undefined; children: ReactNode }) {
  return <div className="set-row"><div className="set-row-t"><span className="set-row-h">{title}</span>{hint && <span className="set-row-d">{hint}</span>}</div><div className="set-row-c">{children}</div></div>;
}

function Appearance({ prefs, onPrefs, accounts, looks, onSection }: Props) {
  return (
    <>
      <p className="set-lede">These apply right away, on this device only.</p>
      <fieldset className="set-views">
        <legend className="set-row-h">View</legend>
        {([["comfortable", "Comfortable", "Three lines per message, with a preview"], ["compact", "Compact", "One line per message, more on screen"]] as const).map(([v, n, d]) => (
          <label key={v} className={`view-card${prefs.view === v ? " on" : ""}`}>
            <input type="radio" name="set-view" checked={prefs.view === v} onChange={() => onPrefs({ view: v })} />
            <span className={`view-demo ${v}`} aria-hidden="true">{Array.from({ length: v === "compact" ? 7 : 4 }, (_, i) => <span key={i}><i /><b /></span>)}</span>
            <span className="view-n">{n}</span><span className="view-d">{d}</span>
          </label>
        ))}
      </fieldset>
      <Row title="Theme" hint="Light, dark, or follow your device">
        <Segmented legend="Theme" name="set-theme" value={prefs.theme} onChange={(theme) => onPrefs({ theme })}
          choices={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "Match system" }]} />
      </Row>
      <Row title="Reading pane" hint="Where an opened message shows on wider screens">
        <Segmented legend="Reading pane" name="set-pane" value={prefs.readingPane} onChange={(readingPane) => onPrefs({ readingPane })}
          choices={[{ value: "right", label: "Right" }, { value: "below", label: "Below" }, { value: "off", label: "Off" }]} />
      </Row>
      <Row title="Text size" hint="Lists, messages and settings. Adds to your browser's own text size.">
        <Segmented legend="Text size" name="set-size" value={prefs.textSize} onChange={(textSize) => onPrefs({ textSize })}
          choices={[{ value: "default", label: "Default" }, { value: "large", label: "Large" }, { value: "larger", label: "Larger" }]} />
      </Row>
      {accounts && accounts.length > 0 && (
        <Row title="Account colours" hint="Shown next to each message so you can tell accounts apart">
          <div className="set-accts">
            {accounts.map((a) => { const l = looks.get(a.id); return <span key={a.id} className="set-acct"><span className="tile" style={{ "--h": l?.hex } as CSSProperties} aria-hidden="true">{l?.mono}</span>{a.name}</span>; })}
            <button className="link" onClick={() => onSection("accounts")}>Change in Accounts</button>
          </div>
        </Row>
      )}
    </>
  );
}

function Reading({ prefs, onPrefs, settings, onImageSenders }: Props) {
  return (
    <>
      <Row title="Conversations" hint="Group replies with the message they answer">
        <Segmented legend="Conversations" name="set-threads" value={prefs.threads ? "on" : "off"} onChange={(v) => onPrefs({ threads: v === "on" })}
          choices={[{ value: "on", label: "Grouped" }, { value: "off", label: "Separate" }]} />
      </Row>
      <Row title="Mark as read" hint="When an opened message stops counting as unread">
        <Segmented legend="Mark as read" name="set-read" value={prefs.markRead} onChange={(markRead) => onPrefs({ markRead })}
          choices={[{ value: "immediately", label: "On open" }, { value: "delay", label: "After 2 seconds" }, { value: "never", label: "Never" }]} />
      </Row>
      <Row title="Show messages on a light background" hint="In dark mode too. Applies on this device, in both interfaces">
        <Segmented legend="Show messages on a light background" name="set-light-mail" value={prefs.lightMail ? "on" : "off"} onChange={(v) => onPrefs({ lightMail: v === "on" })}
          choices={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />
      </Row>
      <Row title="Swipe left" hint="On touch screens">
        <select className="set-input" aria-label="Swipe left" value={prefs.swipeLeft} onChange={(e) => onPrefs({ swipeLeft: e.target.value as SwipeAction })}>
          {SWIPE_ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </Row>
      <Row title="Swipe right" hint="On touch screens">
        <select className="set-input" aria-label="Swipe right" value={prefs.swipeRight} onChange={(e) => onPrefs({ swipeRight: e.target.value as SwipeAction })}>
          {SWIPE_ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </Row>
      <div className="set-row set-col">
        <div className="set-row-t">
          <span className="set-row-h">Remote images</span>
          <span className="set-row-d">Images from the web are blocked until you choose to show them, and then they're fetched by the server, so senders don't see your address. Images from these senders show by themselves when your mail server confirms the sender:</span>
        </div>
        {settings.image_senders.length === 0
          ? <p className="set-empty">No senders yet. Choose “Always show from …” on a message to add one.</p>
          : <ul className="set-list">{settings.image_senders.map((s) => (
              <li key={s}><span>{s}</span><button className="link" aria-label={`Stop showing images from ${s}`} onClick={() => onImageSenders(settings.image_senders.filter((x) => x !== s))}>Remove</button></li>
            ))}</ul>}
        <p className="set-note">Saved with your Cypht settings when you sign out.</p>
      </div>
    </>
  );
}

const testText = (c: ServerCheck) => c.ok ? `Signed in, ${c.ms} ms` : c.error === "auth" ? "Connected, but the server refused the sign-in" : "Couldn't connect to the server";

function Accounts({ accounts, looks, settings, onReorder, onStyle, client, pages }: Props & { pages: string[] }) {
  const list = accounts ?? [];
  const [sel, setSel] = useState<string | null>(null);
  const id = sel && list.some((a) => a.id === sel) ? sel : list[0]?.id ?? null;
  const a = list.find((x) => x.id === id) ?? null;
  const look = a ? looks.get(a.id) : undefined;
  const [tests, setTests] = useState<Record<string, ConnectionTest | "busy" | { error: string }>>({});
  const [drag, setDrag] = useState<string | null>(null);
  const [mono, setMono] = useState("");
  useEffect(() => { setMono(look?.mono ?? ""); }, [id, look?.mono]);
  const ids = list.map((x) => x.id);
  const t = id ? tests[id] : undefined;

  const run = (acct: string) => {
    setTests((s) => ({ ...s, [acct]: "busy" }));
    client.test(acct).then((r) => setTests((s) => ({ ...s, [acct]: r })), (e) => setTests((s) => ({ ...s, [acct]: { error: errorText(e) } })));
  };
  const style = settings.account_style[id ?? ""] ?? {};
  const saveMono = () => {
    if (!a) return;
    const m = cleanMono(mono);
    const { mono: _drop, ...rest } = style;
    if (m === (style.mono ?? "")) { setMono(look?.mono ?? ""); return; }
    onStyle(a.id, m ? { ...rest, mono: m } : rest);
  };

  if (!list.length) return <p className="set-empty">No accounts yet. {pages.includes("servers") && <a href="?page=servers">Add an account</a>}</p>;
  return (
    <div className="set-accounts">
      <div className="set-acct-list">
        <div className="set-acct-h">
          <span className="set-row-d">Drag to change the order, or use Alt+Up and Alt+Down. The order is the same on every device.</span>
          {pages.includes("servers") && <a className="tb" href="?page=servers">Add account</a>}
        </div>
        <ul role="listbox" aria-label="Accounts" aria-orientation="vertical">
          {list.map((x, i) => {
            const l = looks.get(x.id);
            return (
              <li key={x.id} role="option" aria-selected={x.id === id} tabIndex={x.id === id ? 0 : -1} draggable
                className={`set-acct-row${x.id === id ? " on" : ""}${drag === x.id ? " dragging" : ""}`}
                aria-description={`${i + 1} of ${list.length}. Alt+Up or Alt+Down to reorder.`}
                onClick={() => setSel(x.id)}
                onKeyDown={(e) => {
                  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    e.preventDefault(); onReorder(moveId(ids, x.id, i + (e.key === "ArrowUp" ? -1 : 1)));
                    const el = e.currentTarget; requestAnimationFrame(() => el.focus()); return;
                  }
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    const next = list[i + (e.key === "ArrowUp" ? -1 : 1)];
                    if (next) { setSel(next.id); requestAnimationFrame(() => (e.currentTarget.parentElement?.querySelector(`[data-acct="${CSS.escape(next.id)}"]`) as HTMLElement | null)?.focus()); }
                  }
                }}
                data-acct={x.id}
                onDragStart={(e) => { e.dataTransfer.setData("text/plain", x.id); e.dataTransfer.effectAllowed = "move"; setDrag(x.id); }}
                onDragOver={(e) => { if (drag && drag !== x.id) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); if (drag && drag !== x.id) onReorder(moveId(ids, drag, i)); setDrag(null); }}
                onDragEnd={() => setDrag(null)}>
                <span className="tile big" style={{ "--h": l?.hex } as CSSProperties} aria-hidden="true">{l?.mono}</span>
                <span className="set-acct-t"><span className="set-acct-n">{x.name}</span><span className="set-acct-a">{x.address}</span>
                  <span className={x.connected ? "set-acct-s" : "set-acct-s bad"}>{x.connected ? "Connected" : "Not connected"}</span></span>
              </li>
            );
          })}
        </ul>
      </div>
      {a && look && (
        <section className="set-acct-detail" aria-label={a.name}>
          <div className="set-acct-head">
            <span className="tile big" style={{ "--h": look.hex } as CSSProperties} aria-hidden="true">{look.mono}</span>
            <div><div className="set-acct-n">{a.name}</div><div className="set-acct-a">{a.address}</div></div>
          </div>
          {!a.connected && <p className="set-alert" role="status">Cypht can't reach this account right now. Test the connection to see why, then fix the server or password in Cypht if needed.</p>}
          <Row title="Monogram" hint="One or two letters or digits">
            <input className="set-input mono" value={mono} maxLength={4} aria-label="Monogram"
              onChange={(e) => setMono(cleanMono(e.target.value))} onBlur={saveMono}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveMono(); } }} />
          </Row>
          <fieldset className="set-row swatches-row">
            <legend className="set-row-h">Colour</legend>
            <div className="swatches">
              {ACCOUNT_COLORS.map((c) => (
                <label key={c} className="swatch" title={COLOR_NAME[c]} style={{ "--h": COLOR_HEX[c] } as CSSProperties}>
                  <input type="radio" name="set-color" checked={look.color === c} aria-label={COLOR_NAME[c]} onChange={() => onStyle(a.id, { ...style, color: c })} />
                </label>
              ))}
            </div>
          </fieldset>
          <div className="set-row set-col">
            <div className="set-row-t"><span className="set-row-h">Servers</span></div>
            {t && t !== "busy" && "imap" in t ? (
              <dl className="set-servers">
                <Server label="Incoming (IMAP)" c={t.imap} />
                {t.smtp ? <Server label="Outgoing (SMTP)" c={t.smtp} /> : <div><dt>Outgoing (SMTP)</dt><dd>No identity of this account sends through an SMTP server.</dd></div>}
              </dl>
            ) : <p className="set-row-d">Test the connection to see the servers and check that signing in works.</p>}
            {t && typeof t === "object" && "error" in t && <p className="set-alert" role="alert">{t.error}</p>}
            <div className="set-actions">
              <button className="tb" disabled={t === "busy"} onClick={() => run(a.id)}>{t === "busy" ? "Testing…" : "Test connection"}</button>
              {pages.includes("servers") && <a className="tb" href="?page=servers">Edit server or password in Cypht</a>}
            </div>
            <p className="set-note" role="status" aria-live="polite">{t && t !== "busy" && "imap" in t ? `IMAP: ${testText(t.imap)}.${t.smtp ? ` SMTP: ${testText(t.smtp)}.` : ""}` : ""}</p>
          </div>
          {pages.includes("servers") && <p className="set-note">To remove this account, use Cypht's accounts page. Mail stays on the server.</p>}
        </section>
      )}
    </div>
  );
}

function Server({ label, c }: { label: string; c: ServerCheck }) {
  const s = c.server;
  return (
    <div>
      <dt>{label}</dt>
      <dd>{s ? `${s.host}${s.port ? `:${s.port}` : ""}, ${s.tls ? "TLS" : "no TLS"}${s.oauth ? ", OAuth" : ""}` : "—"}{s?.user ? <><br />{s.user}</> : null}</dd>
      <dd className={c.ok ? "ok" : "bad"}>{testText(c)}</dd>
    </div>
  );
}

function AboutSection({ about }: { about: About | null }) {
  if (!about) return <p className="set-row-d">Loading…</p>;
  return (
    <dl className="set-servers">
      <div><dt>Cypht</dt><dd>{about.cypht ?? "Unknown version"}</dd>
        {about.update ? <dd><a href={about.update.url} target="_blank" rel="noopener noreferrer">Version {about.update.version} is available</a></dd>
          : <dd>{about.update_check ? "Up to date" : "Update check turned off on this server"}</dd>}</div>
      <div><dt>Modern interface</dt><dd>{about.module}</dd></div>
      {about.user && <div><dt>Signed in as</dt><dd>{about.user}</dd></div>}
    </dl>
  );
}

const ROLES: { role: FolderRole; word: "sent" | "draft" | "trash" | "archive" | "junk"; label: string }[] = [
  { role: "sent", word: "sent", label: "Sent" }, { role: "drafts", word: "draft", label: "Drafts" }, { role: "trash", word: "trash", label: "Trash" },
  { role: "archive", word: "archive", label: "Archive" }, { role: "junk", word: "junk", label: "Junk" },
];
const folderError = (code: string | undefined) => code === "sieve_used" ? "A Sieve filter moves or copies mail into this folder or one inside it. Change the filter first."
  : code === "sieve_unavailable" ? "Couldn't check your Sieve filters, so nothing was deleted."
  : code === "inbox" ? "The Inbox can't be renamed or deleted."
  : code === "bad_name" ? "That name isn't allowed."
  : code === "exists" ? "A folder with that name already exists here."
  : code === "not_found" ? "That folder no longer exists. The list was reloaded."
  : code === "into_itself" ? "A folder can't go inside itself."
  : "The server refused that change.";

/**
 * Folders: subscriptions, Sent/Drafts/Trash/Archive/Junk and the folder tree of each account. Everything applies at once.
 * Roles are kept with your Cypht settings when you sign out. A role your server marks itself (SPECIAL-USE) shows again if you pick None.
 */
function Folders({ client, accounts, settings, onOnlySubscribed, onFoldersChanged }: Props & { pages: string[] }) {
  const accts = (accounts ?? []).filter((a) => a.type === "imap");
  const [acct, setAcct] = useState<string>(accts[0]?.id ?? "");
  const [rows, setRows] = useState<FolderRow[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; row: FolderRow } | null>(null);
  const [ask, setAsk] = useState<{ kind: "rename" | "sub" | "delete"; row: FolderRow } | null>(null);
  const id = acct || accts[0]?.id || "";
  const load = () => (id ? client.folders(id).then((r) => { setRows(r); setFailed(null); }, () => setFailed("Couldn't read this account's folders.")) : Promise.resolve());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(null); void load(); }, [client, id]);
  if (!id) return <p className="set-row-d">No mail accounts.</p>;
  const run = (job: Promise<{ ok: boolean; error?: string }>) => job.then((r) => { setErr(r.ok ? "" : folderError(r.error)); onFoldersChanged(); return load(); }, () => { setErr(folderError(undefined)); onFoldersChanged(); return load(); });
  const kids = new Map<string | null, FolderRow[]>();
  for (const r of rows ?? []) { const k = r.parent_hex && rows!.some((x) => x.hex === r.parent_hex) ? r.parent_hex : null; kids.set(k, [...(kids.get(k) ?? []), r]); }
  const flat: { row: FolderRow; depth: number }[] = [];
  const walk = (p: string | null, depth: number) => { for (const r of kids.get(p) ?? []) { flat.push({ row: r, depth }); walk(r.hex, depth + 1); } };
  walk(null, 0);
  const cur = flat.find((f) => f.row.hex === sel)?.row ?? flat[0]?.row ?? null;
  const items = (r: FolderRow): MenuItem[] => {
    const inbox = r.name.toUpperCase() === "INBOX" && !r.parent_hex;
    return [
      { label: "Rename…", disabled: inbox, onSelect: () => setAsk({ kind: "rename", row: r }) },
      { label: "New subfolder…", onSelect: () => setAsk({ kind: "sub", row: r }) },
      { label: "Use as", disabled: r.noselect, onSelect: () => undefined, sub: [
        ...ROLES.map((x) => ({ label: x.label, onSelect: () => void run(client.folder(id, "special", { folder: r.hex, role: x.word })) } as MenuItem)),
        "sep" as const,
        { label: "None", disabled: !r.special, onSelect: () => { const w = ROLES.find((x) => x.role === r.special)?.word; if (w) void run(client.folder(id, "unspecial", { role: w })); } },
      ] },
      "sep",
      { label: "Delete…", danger: true, disabled: inbox || r.sieve_used, onSelect: () => setAsk({ kind: "delete", row: r }) },
    ];
  };
  const nameError = (delim: string) => (v: string) => v.includes("/") || (delim && v.includes(delim)) ? `A name can't contain “${delim || "/"}”.` : v.length > 200 ? "That name is too long." : /[\x00-\x1f"\\*%]/.test(v) ? "That name has a character the server can't use." : null;
  return (
    <>
      <p className="set-lede">Choose which folders you subscribe to and which folder each account uses for Sent, Drafts, Trash, Archive and Junk. Changes apply as you make them; roles are kept with your Cypht settings when you sign out.</p>
      {err && <p className="set-alert" role="alert">{err}</p>}
      <div className="set-actions folders-bar">
        {accts.length > 1 && (
          <label className="set-row-d">Account <select className="set-input" aria-label="Account" value={id} onChange={(e) => { setAcct(e.target.value); setSel(null); }}>
            {accts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        )}
        <button className="tb" onClick={() => void run(client.folder(id, "detect"))}>Detect special folders</button>
        <label className="set-check"><input type="checkbox" checked={settings.only_subscribed_folders} onChange={(e) => onOnlySubscribed(e.target.checked)} /> Show only subscribed folders in the sidebar</label>
      </div>
      {failed ? <p className="set-alert" role="alert">{failed}</p> : !rows ? <p className="set-row-d">Loading…</p> : (
        <ul className="folder-tree" aria-label="Folders">
          {flat.length === 0 && <li className="set-empty">No folders.</li>}
          {flat.map(({ row: r, depth }, n) => (
            <li key={r.hex} data-folder={r.hex} tabIndex={r.hex === cur?.hex ? 0 : -1} className={`folder-row${r.hex === cur?.hex ? " on" : ""}`} style={{ paddingLeft: 10 + depth * 18 }}
              aria-label={`${r.name}${r.special ? `, ${ROLES.find((x) => x.role === r.special)?.label}` : ""}`}
              onFocus={(e) => { if (e.target === e.currentTarget) setSel(r.hex); }}
              onContextMenu={(e) => { e.preventDefault(); setSel(r.hex); setMenu({ x: e.clientX, y: e.clientY, row: r }); }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") { e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left + 24, y: b.bottom, row: r }); return; }
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const next = flat[n + (e.key === "ArrowUp" ? -1 : 1)];
                if (next) (e.currentTarget.parentElement?.querySelector(`[data-folder="${CSS.escape(next.row.hex)}"]`) as HTMLElement | null)?.focus();
              }}>
              <span className={`folder-n${r.noselect ? " dim" : ""}`}>{r.name}</span>
              {r.special && <span className="set-acct-s">{ROLES.find((x) => x.role === r.special)?.label}</span>}
              <label className="folder-sub"><input type="checkbox" checked={r.subscribed}
                aria-label={`Subscribe to ${r.name}`}
                onChange={(e) => void run(client.folder(id, e.target.checked ? "subscribe" : "unsubscribe", { folder: r.hex }))} /> <span aria-hidden="true">Subscribed</span></label>
              <button className="tb folder-more" aria-label={`Actions for ${r.name}`} aria-haspopup="menu" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom, row: r }); }}>⋯</button>
            </li>
          ))}
        </ul>
      )}
      <p className="set-note">Right-click a folder, or press Shift+F10 on it, for Rename, New subfolder, Delete and Use as.</p>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items(menu.row)} label={`Folder ${menu.row.name}`} onClose={() => setMenu(null)} />}
      {ask?.kind === "rename" && <Prompt title="Rename folder" label="Folder name" initial={ask.row.name} action="Rename" validate={nameError(ask.row.delim)}
        onClose={() => setAsk(null)} onSubmit={(v) => void run(client.folder(id, "rename", { folder: ask.row.hex, name: v }))} />}
      {ask?.kind === "sub" && <Prompt title={`New folder in ${ask.row.name}`} label="Folder name" action="Create" validate={nameError(ask.row.delim)}
        onClose={() => setAsk(null)} onSubmit={(v) => void run(client.folder(id, "create", { name: v, parent: ask.row.hex }))} />}
      {ask?.kind === "delete" && <Confirm title="Delete folder?" text={`Delete “${ask.row.name}” and its subfolders? The messages in them are deleted too.`} action="Delete folder"
        onClose={() => setAsk(null)} onConfirm={() => void run(client.folder(id, "delete", { folder: ask.row.hex }))} />}
    </>
  );
}

function Shortcuts({ settings, onShortcuts }: Props) {
  const custom = settings.shortcuts ?? {};
  const [edit, setEdit] = useState<Rebindable | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (edit) (document.querySelector(`[data-kbd="${edit}"]`) as HTMLElement | null)?.focus(); }, [edit]);
  const done = () => { setEdit(null); setMsg(""); };
  const capture = (a: Rebindable, e: ReactKeyEvent<HTMLButtonElement>) => {
    if (edit !== a || e.key === "Tab" || ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return;   // Tab leaves; a modifier waits for the real key
    e.preventDefault(); e.stopPropagation();                                                                  // so Esc cancels here and doesn't close Settings
    if (e.key === "Escape") { done(); return; }
    const k = keyString(e);
    const err = keyError(custom, a, k);
    if (err) { setMsg(err); return; }
    const next = { ...custom };
    if (k === DEFAULT_KEYS[a]) delete next[a]; else next[a] = k;
    onShortcuts(next);
    done();
  };
  const reset = (a: Rebindable) => { const next = { ...custom }; delete next[a]; onShortcuts(next); };
  return (
    <>
      <p className="set-lede">Select a shortcut, then press the key you want. Esc cancels. Changes apply at once, in this app only.</p>
      <ul className="kbd-list" aria-label="Keyboard shortcuts">
        {ACTION_ORDER.map((a) => {
          const editing = edit === a;
          const changed = custom[a] !== undefined && custom[a] !== DEFAULT_KEYS[a];
          return (
            <li key={a} className="kbd-item">
              <span className="kbd-label">{ACTION_LABELS[a]}</span>
              <button className={`kbd-key${editing ? " on" : ""}`} data-kbd={a} aria-describedby={editing && msg ? "kbd-msg" : undefined}
                aria-label={editing ? `${ACTION_LABELS[a]}: press the new key, or Esc to cancel` : `${ACTION_LABELS[a]}: ${actionKeys(a, custom)}. Change`}
                onClick={() => { setEdit(a); setMsg(""); }} onKeyDown={(e) => capture(a, e)} onBlur={() => { if (edit === a) done(); }}>
                {editing ? "Press a key…" : <kbd>{actionKeys(a, custom)}</kbd>}
              </button>
              {changed && <button className="tb" aria-label={`Reset ${ACTION_LABELS[a]} to ${keyLabel(DEFAULT_KEYS[a])}`} onClick={() => reset(a)}>Reset</button>}
              {editing && msg && <p id="kbd-msg" className="kbd-msg" role="alert">{msg}</p>}
            </li>
          );
        })}
      </ul>
      <h3 className="set-sub">Fixed keys</h3>
      <dl className="kbd set-kbd">{FIXED_SHORTCUTS.map((s) => <div key={s.keys}><dt><kbd>{s.keys}</kbd></dt><dd>{s.label}</dd></div>)}</dl>
    </>
  );
}

function Highlights({ settings, onHighlights }: Props) {
  const rules = settings.highlights ?? [];
  const [field, setField] = useState<HighlightField>("from");
  const [style, setStyle] = useState<Highlight["style"]>("bold");
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const add = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const bad = ruleError(rules, value);
    if (bad) { setErr(bad); return; }
    onHighlights([...rules, { match: field, value: value.trim(), style }]);
    setValue(""); setErr("");
  };
  return (
    <>
      <p className="set-lede">Rules make matching messages stand out in the mail list: the row in bold, or a small tag with the rule's text. Text matching ignores case.</p>
      <ul className="hl-list" aria-label="Highlight rules">
        {rules.length === 0 && <li className="set-empty">No rules yet.</li>}
        {rules.map((r, n) => (
          <li key={`${n}-${r.match}-${r.value}`} className="hl-item">
            <span className="hl-line">{ruleLine(r)}</span>
            <button className="tb" aria-label={`Delete rule: ${ruleLine(r)}`} onClick={() => onHighlights(rules.filter((_, i) => i !== n))}>Delete</button>
          </li>
        ))}
      </ul>
      <form className="hl-add" onSubmit={add} aria-label="Add a rule">
        <select className="set-input" aria-label="Look in" value={field} onChange={(e) => setField(e.target.value as HighlightField)}>
          {FIELDS.map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
        </select>
        <span className="set-row-d" aria-hidden="true">contains</span>
        <input className="set-input hl-value" aria-label="Contains" placeholder="Text to look for" maxLength={200} value={value} onChange={(e) => { setValue(e.target.value); setErr(""); }} aria-invalid={err ? true : undefined} aria-describedby={err ? "hl-err" : undefined} />
        <select className="set-input" aria-label="Show as" value={style} onChange={(e) => setStyle(e.target.value as Highlight["style"])}>
          <option value="bold">Bold</option>
          <option value="tag">Tag</option>
        </select>
        <button className="tb" type="submit">Add rule</button>
      </form>
      {err && <p id="hl-err" className="set-alert" role="alert">{err}</p>}
    </>
  );
}

function Cypht({ pages, links, children }: { pages: string[]; links: [string, string][]; children: ReactNode }) {
  const shown = links.filter(([pg]) => pages.includes(pg));
  return (
    <>
      <p className="set-lede">{children}</p>
      <div className="set-actions">{shown.map(([pg, l]) => <a key={pg} className="tb" href={`?page=${pg}`}>{l}</a>)}</div>
      <p className="set-note">Opens Cypht's page. Use “Open new interface” there to return.</p>
    </>
  );
}

/**
 * Identities (Cypht profiles). Every field applies as it is changed (text on blur or Enter); Cypht keeps the
 * change with your settings and writes it when you sign out. The signature keeps its Save button:
 * it is stored in the profile in the format Cypht uses for the current outgoing-mail setting.
 */
type IdData = { identities: Identity[]; format: "html" | "text"; smtp: { id: string; name: string }[] };
const idError = (e: unknown) => {
  const m = e instanceof Error ? e.message : "";
  return m.includes("duplicate") ? "Another identity already uses that address or reply-to with this outgoing server."
    : m.includes("locked") ? "Cypht made this identity from your account and keeps it while its outgoing server exists. Remove the server in Cypht first."
    : m.includes("not_found") ? "That identity or server no longer exists. The list was reloaded." : errorText(e);
};

function Identities({ client, accounts, onIdentities }: Props & { pages: string[] }) {
  const [data, setData] = useState<IdData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [asking, setAsking] = useState(false);
  const load = () => client.identitiesWithFormat().then((d) => { setData(d); onIdentities(d.identities); setFailed(null); }, (e) => setFailed(errorText(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [client]);
  if (failed) return <p className="set-alert" role="alert">{failed}</p>;
  if (!data) return <p className="set-row-d">Loading…</p>;
  // One entry per Cypht profile; an SMTP server with no profile has no identity to edit.
  const seen = new Set<string>();
  const list = data.identities.filter((i) => i.profile_id && !seen.has(i.profile_id) && seen.add(i.profile_id));
  const cur = list.find((i) => i.profile_id === sel) ?? list[0] ?? null;
  const accts = accounts ?? [];
  const run = (job: Promise<unknown>, then?: () => void) => job.then(() => { setErr(""); then?.(); return load(); }, (e) => { setErr(idError(e)); void load(); });
  const fields = (i: Identity, over: Partial<IdentityFields>): IdentityFields => ({
    name: i.name, address: i.address, replyto: i.replyto, account: i.account ?? "", smtp: i.smtp ?? "", remark: i.remark, ...over });
  const create = (address: string, acct = accts[0]) => {
    const a = acct; const smtp = data.smtp[0];
    if (!a || !smtp) { setErr("Add an account and an outgoing server in Cypht first."); return; }
    const name = address.split("@")[0] || address;
    void run(client.saveIdentity({ name, address, replyto: address, account: a.id, smtp: smtp.id, remark: "" }).then((row) => { if (row?.profile_id) setSel(row.profile_id); }), () => setAsking(false));
  };
  const add = () => {
    // the first account whose address has no identity yet; otherwise ask for an address
    const a = accts.find((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.address) && !list.some((i) => i.address === x.address));
    if (a) create(a.address, a); else setAsking(true);
  };
  return (
    <>
      <p className="set-lede">Who you send as. Changes apply as you make them, and are kept with your Cypht settings when you sign out.</p>
      {err && <p className="set-alert" role="alert">{err}</p>}
      <div className="set-accounts">
        <div className="set-acct-list">
          {list.length === 0 && <p className="set-empty">No identities yet.</p>}
          <ul role="listbox" aria-label="Identities" aria-orientation="vertical">
            {list.map((x, i) => (
              <li key={x.profile_id} role="option" aria-selected={x.profile_id === cur?.profile_id} tabIndex={x.profile_id === cur?.profile_id ? 0 : -1}
                className={`set-acct-row${x.profile_id === cur?.profile_id ? " on" : ""}`} data-ident={x.profile_id!}
                onClick={() => setSel(x.profile_id)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                  e.preventDefault();
                  const next = list[i + (e.key === "ArrowUp" ? -1 : 1)];
                  if (next) { setSel(next.profile_id); requestAnimationFrame(() => (e.currentTarget.parentElement?.querySelector(`[data-ident="${CSS.escape(next.profile_id!)}"]`) as HTMLElement | null)?.focus()); }
                }}>
                <span className="set-acct-t"><span className="set-acct-n">{x.name || x.address}</span><span className="set-acct-a">{x.address}</span>
                  {x.default && <span className="set-acct-s">Default</span>}</span>
              </li>
            ))}
          </ul>
          {asking ? (
            <form className="set-actions" onSubmit={(e) => { e.preventDefault(); const v = (new FormData(e.currentTarget).get("addr") as string).trim(); if (v) create(v); }}>
              <input name="addr" type="email" className="set-input" aria-label="E-mail address for the new identity" placeholder="name@example.test" autoFocus />
              <button className="tb" type="submit">Add</button>
              <button className="tb" type="button" onClick={() => setAsking(false)}>Cancel</button>
            </form>
          ) : <div className="set-actions"><button className="tb" onClick={add}>Add identity</button></div>}
        </div>
        {cur && (
          <section className="set-acct-detail" aria-label={cur.name || cur.address}>
            <IdentityDetail key={`${cur.profile_id}-${data.format}`} ident={cur} data={data} accts={accts} fields={fields}
              onSave={(over) => run(client.saveIdentity(fields(cur, over), cur.profile_id!))}
              onDefault={() => run(client.identityAction("default", cur.profile_id!))}
              onDelete={() => run(client.identityAction("delete", cur.profile_id!), () => setSel(null))}
              client={client}
              onSaved={(views) => {
                const next = { ...data, identities: data.identities.map((x) => (x.profile_id === cur.profile_id ? { ...x, ...views } : x)) };
                setData(next); onIdentities(next.identities);
              }}
              onStale={() => void load()} />
          </section>
        )}
      </div>
    </>
  );
}

function IdentityDetail({ ident, data, accts, onSave, onDefault, onDelete, client, onSaved, onStale }: {
  ident: Identity; data: IdData; accts: Account[]; fields: (i: Identity, o: Partial<IdentityFields>) => IdentityFields;
  onSave: (o: Partial<IdentityFields>) => void; onDefault: () => void; onDelete: () => void;
  client: Client; onSaved: (v: Pick<Identity, "sig_kind" | "sig_html" | "sig_text">) => void; onStale: () => void;
}) {
  const [v, setV] = useState({ name: ident.name, address: ident.address, replyto: ident.replyto, remark: ident.remark });
  const [confirm, setConfirm] = useState(false);
  const [missing, setMissing] = useState("");
  const text = (k: keyof typeof v, label: string, hint?: string, multi?: boolean) => {
    const commit = () => {
      if (v[k] === ident[k]) return;
      if (k !== "remark" && !v[k].trim()) { setMissing(`${label} is required.`); setV({ ...v, [k]: ident[k] }); return; }
      setMissing(""); onSave({ [k]: v[k] });
    };
    const props = { className: "set-input", "aria-label": label, value: v[k], onChange: (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }), onBlur: commit };
    return <Row title={label} hint={hint}>{multi
      ? <textarea {...props} rows={2} maxLength={1000} />
      : <input {...props} maxLength={k === "name" ? 200 : 320} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />}</Row>;
  };
  return (
    <>
      <div className="set-acct-head"><div><div className="set-acct-n">{ident.name || ident.address}</div><div className="set-acct-a">{ident.address}</div></div></div>
      {text("name", "Name")}
      {text("address", "Address")}
      {text("replyto", "Reply-to", "Replies go here")}
      {missing && <p className="set-alert" role="alert">{missing}</p>}
      <Row title="Account" hint="Where this identity belongs">
        <select className="set-input" aria-label="Account" value={ident.account ?? ""} onChange={(e) => onSave({ account: e.target.value })}>
          {!ident.account && <option value="">Unknown</option>}
          {accts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </Row>
      <Row title="Send through" hint="Outgoing server">
        <select className="set-input" aria-label="Send through" value={ident.smtp ?? ""} onChange={(e) => onSave({ smtp: e.target.value })}>
          {data.smtp.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Row>
      {text("remark", "Remark", "Only you see this", true)}
      <Row title="Default" hint="Used for new messages">
        {ident.default ? <span className="set-row-d">This is your default identity</span> : <button className="tb" onClick={onDefault}>Use as default</button>}
      </Row>
      <SignatureEditor key={`${ident.profile_id}-${data.format}`} ident={ident} format={data.format} client={client} onSaved={onSaved} onStale={onStale} />
      <div className="set-row">
        {confirm ? (
          <div className="set-actions">
            <span className="set-row-d">Delete this identity? Its signature goes with it.</span>
            <button className="tb" onClick={() => { setConfirm(false); onDelete(); }}>Delete</button>
            <button className="tb" onClick={() => setConfirm(false)}>Keep</button>
          </div>
        ) : <button className="tb" disabled={ident.locked} onClick={() => setConfirm(true)}>Delete identity</button>}
        {ident.locked && <span className="set-row-d">Cypht made this one from your account, so it stays while the outgoing server exists.</span>}
      </div>
    </>
  );
}

function SignatureEditor({ ident, format, client, onSaved, onStale }: {
  ident: Identity; format: "html" | "text"; client: Client;
  onSaved: (v: Pick<Identity, "sig_kind" | "sig_html" | "sig_text">) => void; onStale: () => void;
}) {
  const rich = useRef<HTMLDivElement>(null);
  const plain = useRef<HTMLTextAreaElement>(null);
  const [state, setState] = useState<"" | "dirty" | "saving" | "saved" | "error">("");
  const [msg, setMsg] = useState("");
  const label = `Signature for ${ident.name && ident.name !== ident.address ? `${ident.name} <${ident.address}>` : ident.address}`;
  // Fill once, from the server's safe views: never from the stored raw value.
  useEffect(() => {
    if (format === "html" && rich.current && !rich.current.dataset.filled) { rich.current.replaceChildren(sigFragment(ident.sig_html)); rich.current.dataset.filled = "1"; }
    if (format === "text" && plain.current && !plain.current.dataset.filled) { plain.current.value = ident.sig_text; plain.current.dataset.filled = "1"; }
  }, [format, ident.sig_html, ident.sig_text]);
  const mismatch = (ident.sig_text || ident.sig_html) && ident.sig_kind !== format;
  const cmd = (c: "bold" | "italic" | "createLink", v?: string) => { rich.current?.focus(); document.execCommand(c, false, v); setState("dirty"); };
  const save = () => {
    const value = format === "html" ? (rich.current?.innerHTML ?? "") : (plain.current?.value ?? "");
    setState("saving");
    client.saveSignature(ident.profile_id!, format, value).then((v) => {
      setState("saved"); setMsg("");
      onSaved(v);
      if (format === "html" && rich.current) rich.current.replaceChildren(sigFragment(v.sig_html));   // show what was stored
    }, (e: unknown) => {
      setState("error");
      const m = e instanceof Error ? e.message : "";
      if (m.includes("format_changed")) { setMsg("Cypht's outgoing mail format changed in another window. Your text is still here: copy it, then reload this page."); onStale(); }
      else if (m.includes("too_long")) setMsg("That signature is too long. Keep it under 10,000 characters.");
      else setMsg(errorText(e));
    });
  };
  return (
    <div className="set-row set-col sig-edit">
      <div className="set-row-t">
        <span className="set-row-h">{ident.name || ident.address}</span>
        <span className="set-row-d">{ident.address}</span>
      </div>
      {mismatch && (
        <p className="set-note sig-mismatch">
          {format === "text"
            ? "This signature was saved as formatted text, but Cypht now sends plain text. It's shown as plain text here; saving stores it that way."
            : "This signature was saved as plain text, but Cypht now sends formatted mail. Saving stores it as formatted text."}
        </p>
      )}
      {format === "html" ? (
        <>
          <div className="fmt" role="toolbar" aria-label={`${label}: formatting`}>
            <button type="button" aria-label="Bold" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("bold")}><b>B</b></button>
            <button type="button" aria-label="Italic" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("italic")}><i>I</i></button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => {
              const url = window.prompt("Link address (https://…)");
              if (url && /^(https?:\/\/|mailto:)/i.test(url.trim())) cmd("createLink", url.trim());
            }}>Link</button>
          </div>
          <div ref={rich} className="sig-box" contentEditable role="textbox" aria-multiline="true" aria-label={label}
            onInput={() => setState("dirty")}
            onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }} />
          <p className="set-note">Bold, italic, links and line breaks. Colours and fonts set in Cypht are kept there but not sent from this app.</p>
        </>
      ) : (
        <>
          <textarea ref={plain} className="sig-box" rows={4} aria-label={label} onInput={() => setState("dirty")} />
          <p className="set-note">Plain text, because Cypht is set to send plain-text mail (Outbound mail format in Cypht's settings).</p>
        </>
      )}
      <div className="set-actions">
        <button className="tb" disabled={state === "saving" || state === "" || state === "saved"} onClick={save}>{state === "saving" ? "Saving…" : "Save signature"}</button>
        <span className="set-note" role="status" aria-live="polite">{state === "saved" ? "Saved. Cypht keeps it with your settings when you sign out." : state === "dirty" ? "Not saved yet" : ""}</span>
      </div>
      {state === "error" && <p className="set-alert" role="alert">{msg}</p>}
    </div>
  );
}
