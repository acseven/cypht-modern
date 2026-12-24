import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Account } from "./types";

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean; shortcut?: string; sub?: MenuItem[] } | "sep";

/**
 * Context menu at a point. Keyboard: arrows, Home/End, Enter, Escape; focus returns to where it came from.
 * Stays inside the window.
 */
export function ContextMenu({ x, y, items, label, onClose }: { x: number; y: number; items: MenuItem[]; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [trail, setTrail] = useState<{ label: string; items: MenuItem[] }[]>([]);   // submenus open in place; Left or Escape goes back
  const shown = trail.length ? trail[trail.length - 1]!.items : items;
  const back = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, innerHeight - r.height - 8)) });
    el.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [x, y]);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus(); }, [trail.length]);

  useEffect(() => {
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("touchstart", down);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("touchstart", down);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
      (back.current as HTMLElement | null)?.focus?.();
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => { all[(j + all.length) % all.length]?.focus(); e.preventDefault(); };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if ((e.key === "ArrowLeft" || e.key === "Escape") && trail.length) { e.preventDefault(); setTrail(trail.slice(0, -1)); }
    else if (e.key === "ArrowRight" && (document.activeElement as HTMLElement | null)?.getAttribute("aria-haspopup")) { e.preventDefault(); (document.activeElement as HTMLElement).click(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); onClose(); }
    e.stopPropagation();
  };

  return (
    <div ref={ref} className="ctx" role="menu" aria-label={trail.length ? trail[trail.length - 1]!.label : label} style={pos} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {shown.map((it, i) => it === "sep"
        ? <div key={i} className="ctx-sep" role="separator" />
        : <button key={`${trail.length}-${i}`} role="menuitem" className={it.danger ? "danger" : undefined} aria-disabled={it.disabled || undefined}
            aria-haspopup={it.sub ? "menu" : undefined}
            onClick={() => { if (it.disabled) return; if (it.sub) { setTrail([...trail, { label: it.label, items: it.sub }]); return; } onClose(); it.onSelect(); }}>
            <span>{it.label}</span>{it.sub ? <kbd aria-hidden="true">›</kbd> : it.shortcut && <kbd>{it.shortcut}</kbd>}
          </button>)}
    </div>
  );
}

/** Folder picker for "Move to" and "Copy to": type to filter across all accounts. */
export function FolderPicker({ accounts, title, exclude, onPick, onClose }: {
  accounts: Account[]; title: string; exclude?: { account: string; folder: string } | null;
  onPick: (dest: { account: string; folder: string }) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const options = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    return accounts.flatMap((a) => a.folders.filter((f) => f.selectable).map((f) => ({
      account: a, folder: f, label: f.role === "inbox" ? "Inbox" : f.name,
    }))).filter((o) => !(exclude && o.account.id === exclude.account && o.folder.path_hex === exclude.folder))
      .filter((o) => !needle || o.label.toLocaleLowerCase().includes(needle) || o.account.name.toLocaleLowerCase().includes(needle) || o.folder.path.toLocaleLowerCase().includes(needle));
  }, [accounts, q, exclude]);
  useEffect(() => setActive(0), [q]);
  const pick = (i: number) => { const o = options[i]; if (o) { onClose(); onPick({ account: o.account.id, folder: o.folder.path_hex }); } };

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal picker" role="dialog" aria-modal="true" aria-labelledby="pick-h" onClick={(e) => e.stopPropagation()}>
        <h2 id="pick-h">{title}</h2>
        <input className="picker-q" type="search" placeholder="Find a folder" aria-label="Find a folder" value={q} autoFocus
          aria-controls="pick-list" aria-activedescendant={options[active] ? `pick-${active}` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { setActive((i) => Math.min(options.length - 1, i + 1)); e.preventDefault(); }
            else if (e.key === "ArrowUp") { setActive((i) => Math.max(0, i - 1)); e.preventDefault(); }
            else if (e.key === "Enter") { pick(active); e.preventDefault(); }
            else if (e.key === "Escape") { onClose(); e.preventDefault(); }
            e.stopPropagation();
          }} />
        <ul id="pick-list" role="listbox" aria-label="Folders" className="picker-list">
          {options.map((o, i) => (
            <li key={`${o.account.id}:${o.folder.path_hex}`} id={`pick-${i}`} role="option" aria-selected={i === active}
              onMouseEnter={() => setActive(i)} onClick={() => pick(i)}>
              <span style={{ paddingLeft: o.folder.level * 14 }}>{o.label}</span><span className="picker-acc">{o.account.name}</span>
            </li>
          ))}
          {!options.length && <li className="empty">No folder matches.</li>}
        </ul>
      </div>
    </div>
  );
}

/** Ask before something that can't be undone. */
export function Confirm({ title, text, action, onConfirm, onClose }: { title: string; text: string; action: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="cf-h" aria-describedby="cf-p" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <h2 id="cf-h">{title}</h2>
        <p id="cf-p" className="modal-p">{text}</p>
        <div className="modal-actions">
          <button className="tb" autoFocus onClick={onClose}>Cancel</button>
          <button className="tb danger" onClick={() => { onClose(); onConfirm(); }}>{action}</button>
        </div>
      </div>
    </div>
  );
}

/** Ask for one line of text (folder names). */
export function Prompt({ title, label, initial = "", action, validate, onSubmit, onClose }: {
  title: string; label: string; initial?: string; action: string; validate?: (v: string) => string | null;
  onSubmit: (v: string) => void; onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const err = validate?.(v.trim()) ?? null;
  return (
    <div className="modal-scrim" onClick={onClose}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="pr-h" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (!err && v.trim()) { onClose(); onSubmit(v.trim()); } }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } e.stopPropagation(); }}>
        <h2 id="pr-h">{title}</h2>
        <label className="field">{label}<input value={v} autoFocus onChange={(e) => setV(e.target.value)} aria-invalid={!!err} aria-describedby={err ? "pr-err" : undefined} /></label>
        {err && v.trim() && <p id="pr-err" className="field-err">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="tb" onClick={onClose}>Cancel</button>
          <button type="submit" className="tb primary" disabled={!!err || !v.trim()}>{action}</button>
        </div>
      </form>
    </div>
  );
}

export type PaletteItem = { id: string; label: string; hint?: string; group: string; run: () => void };

/** ⌘K: find any action, folder or saved search by typing a few letters. */
export function Palette({ items, onClose, onSearch, score }: { items: PaletteItem[]; onClose: () => void; onSearch: (q: string) => void; score: (n: string, h: string) => number }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const list = useMemo(() => {
    const scored = items.map((it) => ({ it, s: q ? Math.max(score(q, it.label), score(q, `${it.group} ${it.label}`) - 50) : 0 }))
      .filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.it);
    return q.trim() ? [...list0(q), ...scored] : scored;
    function list0(t: string): PaletteItem[] { return [{ id: "search", label: `Search mail for “${t.trim()}”`, group: "Search", run: () => onSearch(t.trim()) }]; }
  }, [items, q, score, onSearch]);
  useEffect(() => setActive(0), [q]);
  const run = (i: number) => { const it = list[i]; if (it) { onClose(); it.run(); } };
  return (
    <div className="modal-scrim palette-scrim" onClick={onClose}>
      <div className="modal palette" role="dialog" aria-modal="true" aria-label="Command palette" onClick={(e) => e.stopPropagation()}>
        <input className="picker-q" type="search" placeholder="Type a command, folder or search" aria-label="Command" value={q} autoFocus
          role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={list[active] ? `pal-${active}` : undefined}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { setActive((i) => Math.min(list.length - 1, i + 1)); e.preventDefault(); }
            else if (e.key === "ArrowUp") { setActive((i) => Math.max(0, i - 1)); e.preventDefault(); }
            else if (e.key === "Enter") { run(active); e.preventDefault(); }
            else if (e.key === "Escape") { onClose(); e.preventDefault(); }
            e.stopPropagation();
          }} />
        <ul id="pal-list" role="listbox" aria-label="Results" className="picker-list palette-list">
          {list.map((it, i) => (
            <li key={it.id} id={`pal-${i}`} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => run(i)}>
              <span>{it.label}</span><span className="picker-acc">{it.hint ?? it.group}</span>
            </li>
          ))}
          {!list.length && <li className="empty">Nothing matches.</li>}
        </ul>
      </div>
    </div>
  );
}

/** Add or remove tags on messages. Tags are IMAP keywords, shared with other mail apps. */
export function TagPicker({ known, current, onToggle, onClose }: { known: string[]; current: Map<string, "all" | "some">; onToggle: (tag: string, add: boolean) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const valid = /^[A-Za-z0-9_$.-]{1,64}$/.test(q.trim());
  const shown = known.filter((t) => t.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal picker" role="dialog" aria-modal="true" aria-labelledby="tag-h" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } e.stopPropagation(); }}>
        <h2 id="tag-h">Tags</h2>
        <input className="picker-q" placeholder="Find or create a tag" aria-label="Find or create a tag" value={q} autoFocus onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && valid && !known.includes(q.trim())) { onToggle(q.trim(), true); setQ(""); } }} />
        <ul className="picker-list tag-list" aria-label="Tags">
          {shown.map((t) => {
            const st = current.get(t);
            return (
              <li key={t}><label className="tag-opt">
                <input type="checkbox" checked={st === "all"} ref={(el) => { if (el) el.indeterminate = st === "some"; }} onChange={(e) => onToggle(t, e.target.checked)} />
                <span className="tag-chip">{tagLabel(t)}</span>
              </label></li>
            );
          })}
          {q.trim() && !known.includes(q.trim()) && (
            <li>{valid
              ? <button type="button" className="link" onClick={() => { onToggle(q.trim(), true); setQ(""); }}>Create tag “{q.trim()}”</button>
              : <span className="field-err">Tags use letters, numbers, _ - . or $, no spaces.</span>}</li>
          )}
        </ul>
        <div className="modal-actions"><button className="tb" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

/** Thunderbird's built-in labels get their usual names. */
export function tagLabel(t: string): string {
  return ({ $label1: "Important", $label2: "Work", $label3: "Personal", $label4: "To do", $label5: "Later" } as Record<string, string>)[t.toLowerCase()] ?? t;
}

/** Snooze presets in local time; returns Date objects. Pure, for tests. */
export function snoozePresets(now: Date): { id: string; label: string; at: Date }[] {
  const at = (d: Date, h: number) => { const x = new Date(d); x.setHours(h, 0, 0, 0); return x; };
  const plus = (days: number) => { const x = new Date(now); x.setDate(x.getDate() + days); return x; };
  const out: { id: string; label: string; at: Date }[] = [];
  const evening = at(now, 18);
  if (evening.getTime() - now.getTime() > 60 * 60 * 1000) out.push({ id: "later", label: "Later today", at: evening });
  out.push({ id: "tomorrow", label: "Tomorrow morning", at: at(plus(1), 8) });
  const toSat = (6 - now.getDay() + 7) % 7 || 7;
  if (now.getDay() !== 6 && now.getDay() !== 0) out.push({ id: "weekend", label: "This weekend", at: at(plus(toSat), 9) });
  const toMon = (1 - now.getDay() + 7) % 7 || 7;
  out.push({ id: "week", label: "Next week", at: at(plus(toMon), 8) });
  return out;
}

/** A local Date as the server's snooze time: YYYYMMDDHHMM in UTC. */
export const utcStamp = (d: Date) => d.toISOString().replace(/[-:T]/g, "").slice(0, 12);

/** Snooze: presets, or a date and time of your choice. */
export function SnoozePicker({ count, onPick, onClose, title, note, action = "Snooze", presets: only }: {
  count: number; onPick: (at: Date) => void; onClose: () => void; title?: string; note?: string; action?: string; presets?: string[];
}) {
  const now = new Date();
  const presets = snoozePresets(now).filter((p) => !only || only.includes(p.id));
  const [custom, setCustom] = useState("");
  const when = (d: Date) => d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const chosen = custom ? new Date(custom) : null;
  const err = chosen && (Number.isNaN(chosen.getTime()) || chosen.getTime() <= now.getTime() + 60000) ? "Pick a time in the future." : null;
  return (
    <div className="modal-scrim" onClick={onClose}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="sn-h" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (chosen && !err) { onClose(); onPick(chosen); } }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } e.stopPropagation(); }}>
        <h2 id="sn-h">{title ?? `Snooze ${count === 1 ? "message" : `${count} messages`} until`}</h2>
        <div className="snooze-list">
          {presets.map((p, i) => (
            <button key={p.id} type="button" className="snooze-opt" autoFocus={i === 0} onClick={() => { onClose(); onPick(p.at); }}>
              <span>{p.label}</span><span className="snooze-when">{when(p.at)}</span>
            </button>
          ))}
        </div>
        <label className="field">Pick a date and time<input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-invalid={!!err} /></label>
        {err && <p className="field-err">{err}</p>}
        <p className="set-note">{note ?? "Snoozed mail waits in a Snoozed folder and comes back to the inbox, unread, when this app is open at or after that time."}</p>
        <div className="modal-actions">
          <button type="button" className="tb" onClick={onClose}>Cancel</button>
          <button type="submit" className="tb primary" disabled={!chosen || !!err}>{action}</button>
        </div>
      </form>
    </div>
  );
}

/**
 * Block a message's sender (Cypht's Sieve block list). Whole domains aren't offered: Cypht can't remove a
 * domain block once added (upstream F10). Shows the current state first,
 * so blocking never unblocks; blocked senders can also be unblocked here.
 */
export function BlockDialog({ load, onDo, onClose }: {
  load: (scope: "sender") => Promise<{ target: string; blocked: boolean }>;
  onDo: (action: "block" | "unblock", scope: "sender") => void; onClose: () => void;
}) {
  const [st, setSt] = useState<{ sender: { target: string; blocked: boolean } } | "loading" | string>("loading");
  useEffect(() => {
    load("sender").then((sender) => setSt({ sender }), (e: unknown) => {
      const m = e instanceof Error ? e.message : "";
      setSt(m.includes("no_sieve") ? "Blocking needs Sieve filters on this account's mail server. Turn them on for the account in Cypht (Accounts), if your server offers them."
        : m.includes("sieve_off") ? "Blocking needs Sieve filters, which are turned off in Cypht's settings."
        : m.includes("no_sender") ? "This message has no sender address to block."
        : m.includes("bad_sender") ? "This address can't be blocked" : "The block list couldn't be read. Try again.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="bl-h" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } e.stopPropagation(); }}>
        <h2 id="bl-h">{typeof st === "object" ? (st.sender.blocked ? `${st.sender.target} is blocked` : `Block ${st.sender.target}?`) : "Block sender"}</h2>
        {st === "loading" && <p className="modal-p">Checking your block list…</p>}
        {typeof st === "string" && st !== "loading" && <p className="modal-p" role="alert">{st}</p>}
        {typeof st === "object" && (
          <p className="modal-p">{st.sender.blocked
            ? "Mail from them is filtered by your mail server. You can unblock it here or on Cypht's blocked senders page."
            : "Your mail server will filter new mail from them, on every device. This message stays where it is."}</p>
        )}
        <div className="modal-actions">
          <button className="tb" autoFocus onClick={onClose}>{typeof st === "object" ? "Cancel" : "Close"}</button>
          {typeof st === "object" && (st.sender.blocked
            ? <button className="tb primary" onClick={() => { onClose(); onDo("unblock", "sender"); }}>Unblock sender</button>
            : <button className="tb danger" onClick={() => { onClose(); onDo("block", "sender"); }}>Block sender</button>)}
        </div>
      </div>
    </div>
  );
}

/** Choose an account (copying a folder tree). */
export function AccountPicker({ title, note, accounts, onPick, onClose }: { title: string; note: string; accounts: Account[]; onPick: (a: Account) => void; onClose: () => void }) {
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ap-h" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } e.stopPropagation(); }}>
        <h2 id="ap-h">{title}</h2>
        <div className="snooze-list">
          {accounts.map((a, i) => (
            <button key={a.id} className="snooze-opt" autoFocus={i === 0} onClick={() => { onClose(); onPick(a); }}>
              <span>{a.name}</span><span className="snooze-when">{a.address}</span>
            </button>
          ))}
        </div>
        <p className="set-note">{note}</p>
        <div className="modal-actions"><button className="tb" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}
