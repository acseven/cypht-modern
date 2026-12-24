import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { monogram } from "./format";
import type { Look } from "./look";
import { ContextMenu } from "./Menus";
import type { Conversation } from "./thread";
import type { Account, ListPath, SavedSearch, SearchQuery } from "./types";
import { tagLabel } from "./Menus";
import type { Dest } from "./useActions";

export type View = { path: ListPath; title: string; search?: { query: SearchQuery; raw: string; scope: "inboxes" | "everywhere" | "folder"; folder?: { path: ListPath; title: string } } };
export type FolderAction = { kind: "create" | "rename" | "delete" | "copyTree"; account: string; folder?: string; name?: string };

type Props = {
  accounts: Account[] | null;
  view: View;
  looks: Map<string, Look>;
  expanded: string[];
  openFolders: string[];
  onToggle: (id: string) => void;
  onToggleFolder: (key: string) => void;
  onSelect: (v: View) => void;
  /** "all" or one account id while a check for new mail runs, else null. */
  checking: string | null;
  onCheck: (id?: string) => void;
  /** Messages being dragged from the list, or null. */
  dragging: Conversation[] | null;
  onDrop: (dest: Dest, copy: boolean) => void;
  onReorder: (ids: string[]) => void;
  favorites: string[];
  onFavorites: (next: string[]) => void;
  saved: SavedSearch[];
  onRunSaved: (s: SavedSearch) => void;
  onRemoveSaved: (s: SavedSearch) => void;
  tags: string[];
  onTag: (tag: string) => void;
  onFolder: (a: FolderAction) => void;
  onFolderMove: (account: string, folder: string, parent: string) => void;
};
const FOLDER_TYPE = "application/x-modern-folder";

const inboxOf = (a: Account) => a.folders.find((f) => f.role === "inbox");
const folderPath = (a: Account, hex: string) => `imap_${a.id}_${hex}` as ListPath;
const ACCOUNT_TYPE = "application/x-modern-account";
const SPRING_MS = 700;

/** Move an id one place up or down (or to an index); returns the new order. */
export function moveId(ids: string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return ids;
  const out = ids.filter((x) => x !== id);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, id);
  return out;
}

/** The small circular-arrow button that checks for new mail. Never disabled, so focus stays; it ignores clicks while spinning. */
export function CheckButton({ label, spinning, onClick, always }: { label: string; spinning: boolean; onClick: () => void; always?: boolean }) {
  return (
    <button type="button" className="check-mail" title={label} aria-label={label} aria-busy={spinning || undefined} data-always={always || undefined}
      onClick={() => { if (!spinning) onClick(); }}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.61-3.89M11.9 1.7v2.4H9.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}

/**
 * Mailboxes. Accounts start collapsed. Folders accept dropped messages; hovering a
 * collapsed account while dragging opens it. Accounts reorder by drag, their menu, or Alt+Arrow.
 * The folder tree: rows come in the server's order, a folder shows once every folder above
 * it (its `under` chain) is open; which are open is remembered per device.
 */
export function Sidebar({ accounts, view, looks, expanded, openFolders, onToggle, onToggleFolder, onSelect, checking, onCheck, dragging, onDrop, onReorder, favorites, onFavorites, saved, onRunSaved, onRemoveSaved, tags, onTag, onFolder, onFolderMove }: Props) {
  const totalUnread = (accounts ?? []).reduce((n, a) => n + (inboxOf(a)?.unread ?? 0), 0);
  const [over, setOver] = useState<string | null>(null);
  const [acctDrag, setAcctDrag] = useState<string | null>(null);
  const [acctOver, setAcctOver] = useState<{ id: string; after: boolean } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [fmenu, setFmenu] = useState<{ x: number; y: number; account: string; hex: string; name: string; inbox: boolean } | null>(null);
  const [fdrag, setFdrag] = useState<{ account: string; hex: string } | null>(null);
  const [fover, setFover] = useState<string | null>(null);
  const [favMenu, setFavMenu] = useState<{ x: number; y: number; entry: string } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [hint, setHint] = useState<{ x: number; y: number; text: string } | null>(null);
  const spring = useRef<ReturnType<typeof setTimeout>>();
  // The folder waiting to spring open. By key: the browser enters the next row before it leaves the last one.
  const fspring = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const endSpring = (key?: string) => { if (fspring.current && (!key || fspring.current.key === key)) { clearTimeout(fspring.current.timer); fspring.current = null; } };
  useEffect(() => { if (!dragging && !fdrag) { setOver(null); setHint(null); clearTimeout(spring.current); endSpring(); } }, [dragging, fdrag]);

  const ids = (accounts ?? []).map((a) => a.id);
  const reorder = (id: string, to: number) => {
    const next = moveId(ids, id, to);
    if (next.join() === ids.join()) return;
    onReorder(next);
    const name = accounts?.find((a) => a.id === id)?.name ?? "Account";
    setAnnounce(`${name} moved to position ${next.indexOf(id) + 1} of ${next.length}.`);
  };

  // Drop target props for a folder. Same-account drops move; across accounts they move too
  // (copy then remove), Alt/Option copies. The label says which, beside the pointer.
  const target = (a: Account, hex: string, label: string, k = `${a.id}:${hex}`) => {
    if (!dragging) return {};
    const src = dragging[0]?.latest;
    const here = !!src && dragging.every((c) => c.members.every((m) => m.account === a.id && m.folder === hex));
    const where = src && src.account !== a.id ? ` in ${a.name}` : "";
    return {
      "data-drop": here ? "here" : over === k ? "over" : "ok",
      title: here ? "Already in this folder" : src && src.account !== a.id ? `Move to ${label} in ${a.name} (copies, then removes the original). Hold Alt to copy.` : `Move to ${label}. Hold Alt to copy.`,
      onDragOver: (e: React.DragEvent) => {
        if (here) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
        if (over !== k) setOver(k);
        const text = `${e.altKey ? "Copy to" : "Move to"} ${label}${where}`;
        if (hint?.text !== text || hint.x !== e.clientX || hint.y !== e.clientY) setHint({ x: e.clientX, y: e.clientY, text });
      },
      onDragLeave: () => { setOver((o) => (o === k ? null : o)); setHint(null); },
      onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(null); setHint(null); if (!here) onDrop({ account: a.id, folder: hex }, e.altKey); },
    };
  };

  const smart: View[] = [
    { path: "combined_inbox", title: "All inboxes" },
    { path: "unread", title: "Unread" },
    { path: "flagged", title: "Flagged" },
  ];
  // A favorite shows only while its account and a selectable folder with that path are loaded;
  // the others are not shown but stay saved.
  const favRows = favorites.map((entry) => {
    const a = (accounts ?? []).find((x) => x.id === entry.slice(0, entry.indexOf(":")));
    const f = a?.folders.find((x) => x.path_hex === entry.slice(entry.indexOf(":") + 1) && x.selectable);
    // A renamed, moved or deleted folder drops out of Favorites because its path changes; accepted.
    return a && f ? { entry, a, f, name: f.role === "inbox" ? "Inbox" : f.name } : null;
  }).filter((x) => x !== null);
  return (
    <>
      {favRows.length > 0 && (
        <div className="nav-group">
          <h2 className="nav-h">Favorites</h2>
          {favRows.map((r) => {
            const path = folderPath(r.a, r.f.path_hex);
            return (
              <button key={r.entry} className="nav-item" aria-current={view.path === path} onClick={() => onSelect({ path, title: `${r.name}, ${r.a.name}` })}
                onContextMenu={(e) => { e.preventDefault(); setFavMenu({ x: e.clientX, y: e.clientY, entry: r.entry }); }}
                {...target(r.a, r.f.path_hex, r.name, `fav:${r.entry}`)}>
                <span className="nav-label">{r.name}</span>
                {favRows.filter((o) => o.name.toLowerCase() === r.name.toLowerCase()).length >= 2 && <span className="fav-acct">{r.a.name}</span>}
                {r.f.unread ? <span className="count">{r.f.unread}</span> : null}
              </button>
            );
          })}
        </div>
      )}
      <div className="nav-group">
        {smart.map((v) => v.path === "combined_inbox" ? (
          <div key={v.path} className="smart-row">
            <button className="nav-item" aria-current={view.path === v.path} onClick={() => onSelect(v)}>
              <span className="nav-label">{v.title}</span>
              {totalUnread > 0 && <span className="count">{totalUnread}</span>}
            </button>
            <CheckButton label="Check all inboxes for new mail" spinning={checking === "all"} onClick={() => onCheck()} always />
          </div>
        ) : (
          <button key={v.path} className="nav-item" aria-current={view.path === v.path} onClick={() => onSelect(v)}>
            <span className="nav-label">{v.title}</span>
          </button>
        ))}
      </div>
      <div className="nav-group">
        <h2 className="nav-h">Accounts</h2>
        {accounts === null && <div className="skel small" aria-hidden="true" />}
        {accounts?.map((a, idx) => {
          const open = expanded.includes(a.id);
          const inbox = inboxOf(a);
          const inboxPath = inbox ? folderPath(a, inbox.path_hex) : null;
          const listId = `folders-${a.id}`;
          const look = looks.get(a.id);
          const color = look?.hex ?? "#666";
          const dropAcct = inbox ? target(a, inbox.path_hex, "Inbox", `${a.id}:account`) : {};
          const busy = a.loading === true && a.folders.length === 0;
          return (
            <div key={a.id} className="acct" aria-busy={busy || undefined} data-reorder={acctOver?.id === a.id ? (acctOver.after ? "after" : "before") : undefined}
              onDragOver={(e) => {
                if (fdrag && fdrag.account === a.id && (e.target as HTMLElement).closest(".acct-row")) { e.preventDefault(); return; }
                if (!acctDrag || acctDrag === a.id || !e.dataTransfer.types.includes(ACCOUNT_TYPE)) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                setAcctOver({ id: a.id, after: e.clientY > r.top + r.height / 2 });
              }}
              onDrop={(e) => {
                if (fdrag && fdrag.account === a.id && e.dataTransfer.types.includes(FOLDER_TYPE) && (e.target as HTMLElement).closest(".acct-row")) {
                  e.preventDefault(); const d = fdrag; setFdrag(null); onFolderMove(a.id, d.hex, ""); return;
                }
                if (!acctDrag || !acctOver || !e.dataTransfer.types.includes(ACCOUNT_TYPE)) return;
                e.preventDefault();
                const without = ids.filter((x) => x !== acctDrag);
                const at = without.indexOf(acctOver.id) + (acctOver.after ? 1 : 0);
                reorder(acctDrag, at);
                setAcctDrag(null); setAcctOver(null);
              }}>
              <div className="acct-row">
                <button className="chev" aria-expanded={open} aria-controls={listId} aria-label={`${open ? "Hide" : "Show"} folders of ${a.name}`} onClick={() => onToggle(a.id)}>
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                <button className="nav-item acct-name" aria-current={!open && inboxPath !== null && view.path === inboxPath}
                  disabled={!inboxPath} draggable={!dragging}
                  aria-description={`Account ${idx + 1} of ${ids.length}. Alt+Up or Alt+Down to reorder.`}
                  onClick={() => inboxPath && onSelect({ path: inboxPath, title: `Inbox, ${a.name}` })}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: a.id }); }}
                  onKeyDown={(e) => {
                    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                      e.preventDefault(); e.stopPropagation();
                      reorder(a.id, idx + (e.key === "ArrowUp" ? -1 : 1));
                      requestAnimationFrame(() => (e.target as HTMLElement).focus());
                    }
                  }}
                  onDragStart={(e) => { e.dataTransfer.setData(ACCOUNT_TYPE, a.id); e.dataTransfer.effectAllowed = "move"; setAcctDrag(a.id); }}
                  onDragEnd={() => { setAcctDrag(null); setAcctOver(null); }}
                  {...dropAcct}
                  onDragEnter={() => {
                    if (!dragging || open) return;
                    clearTimeout(spring.current);
                    spring.current = setTimeout(() => onToggle(a.id), SPRING_MS);   // spring-loaded: open while dragging over
                  }}>
                  <span className="tile" style={{ "--h": color } as CSSProperties} aria-hidden="true">{look?.mono ?? monogram(a.name)}</span>
                  <span className="nav-label">{a.name}</span>
                  {!a.connected && !busy ? <span className="count warn">Offline</span> : (inbox?.unread ? <span className="count">{inbox.unread}</span> : null)}
                </button>
                {!busy && <CheckButton label={`Check ${a.name} for new mail`} spinning={checking === "all" || checking === a.id} onClick={() => onCheck(a.id)} />}
              </div>
              {open && (() => {
                // Tree helpers: a row shows once every folder above it is open.
                const kidsOf = (p: string) => a.folders.filter((x) => x.under === p);
                const hasKids = (f: (typeof a.folders)[number]) => a.folders.some((x) => x.under === f.path);
                const visible = (f: (typeof a.folders)[number]) => {
                  for (let p = f.under; p; ) {
                    const u = a.folders.find((x) => x.path === p);
                    if (!u || !openFolders.includes(`${a.id}:${u.path_hex}`)) return false;
                    p = u.under;
                  }
                  return true;
                };
                const unreadBelow = (f: (typeof a.folders)[number]): boolean => kidsOf(f.path).some((x) => (x.unread ?? 0) > 0 || unreadBelow(x));
                const chevSvg = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
                return (
                  <div id={listId} role="group" aria-label={`Folders of ${a.name}`}>
                    {a.folders.filter(visible).map((f) => {
                      const key = `${a.id}:${f.path_hex}`;
                      const openF = openFolders.includes(key);
                      const path = folderPath(a, f.path_hex);
                      const name = f.role === "inbox" ? "Inbox" : f.name;
                      const mark = !openF && unreadBelow(f) && <span className="unread-in" aria-label="Unread mail inside" />;
                      const inner = <>
                        <span className="nav-label">{name}</span>
                        {mark}
                        {f.unread ? <span className="count">{f.unread}</span> : null}
                      </>;
                      const springable = (!!dragging || !!fdrag) && hasKids(f) && !openF;
                      return (
                        <div key={f.path} className="tree-row" style={{ paddingLeft: 12 + f.level * 14 }}
                          onDragOver={() => { if (!springable || fspring.current?.key === key) return; endSpring(); fspring.current = { key, timer: setTimeout(() => { fspring.current = null; onToggleFolder(key); }, SPRING_MS) }; }}
                          onDragLeave={() => endSpring(key)}
                          onDrop={() => endSpring()}>
                          {hasKids(f)
                            ? <button className="chev" aria-expanded={openF} aria-label={`${openF ? "Hide" : "Show"} folders in ${name}`} onClick={() => onToggleFolder(key)}>{chevSvg}</button>
                            : <span className="chev-gap" aria-hidden="true" />}
                          {f.selectable ? (
                            <button className="nav-item child" aria-current={view.path === path} onClick={() => onSelect({ path, title: `${name}, ${a.name}` })}
                              onContextMenu={(e) => { e.preventDefault(); setFmenu({ x: e.clientX, y: e.clientY, account: a.id, hex: f.path_hex, name: f.name, inbox: f.role === "inbox" }); }}
                              draggable={!dragging && f.role === null}
                              onDragStart={(e) => { e.dataTransfer.setData(FOLDER_TYPE, `${a.id}:${f.path_hex}`); e.dataTransfer.effectAllowed = "move"; setFdrag({ account: a.id, hex: f.path_hex }); }}
                              onDragEnd={() => { setFdrag(null); setFover(null); }}
                              data-fdrop={fdrag && fover === `${a.id}:${f.path_hex}` ? "over" : undefined}
                              {...(fdrag ? {
                                onDragOver: (e: React.DragEvent) => {
                                  if (fdrag.account !== a.id || fdrag.hex === f.path_hex || f.path_hex.startsWith(fdrag.hex)) return;
                                  e.preventDefault(); setFover(`${a.id}:${f.path_hex}`);
                                },
                                onDragLeave: () => setFover(null),
                                onDrop: (e: React.DragEvent) => { e.preventDefault(); setFover(null); const d = fdrag; setFdrag(null); if (d && d.account === a.id && d.hex !== f.path_hex) onFolderMove(a.id, d.hex, f.path_hex); },
                              } : target(a, f.path_hex, name))}>
                              {inner}
                            </button>
                          ) : (
                            <span className="nav-item child folder-label">{inner}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
      {saved.length > 0 && (
        <div className="nav-group">
          <h2 className="nav-h">Saved searches</h2>
          {saved.map((sv) => (
            <button key={sv.name} className="nav-item" aria-current={view.search?.raw === sv.q} onClick={() => onRunSaved(sv)}
              onContextMenu={(e) => { e.preventDefault(); if (window.confirm(`Remove the saved search “${sv.name}”?`)) onRemoveSaved(sv); }}>
              <span className="nav-label">{sv.name}</span>
            </button>
          ))}
        </div>
      )}
      {tags.length > 0 && (
        <div className="nav-group">
          <h2 className="nav-h">Tags</h2>
          {tags.map((t) => (
            <button key={t} className="nav-item" aria-current={view.search?.query.tag === t && Object.keys(view.search.query).length === 1} onClick={() => onTag(t)}>
              <span className="nav-label"><span className="tag-dot" aria-hidden="true" />{tagLabel(t)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="sr-only" aria-live="polite">{announce}</div>
      {fmenu && (() => {
        const entry = `${fmenu.account}:${fmenu.hex}`;
        const has = favorites.includes(entry);
        return <ContextMenu x={fmenu.x} y={fmenu.y} label="Folder actions" onClose={() => setFmenu(null)} items={[
          { label: has ? "Remove from favorites" : "Add to favorites", disabled: !has && favorites.length >= 50, onSelect: () => onFavorites(has ? favorites.filter((e) => e !== entry) : [...favorites, entry]) },
          "sep",
          { label: "New folder inside…", onSelect: () => onFolder({ kind: "create", account: fmenu.account, folder: fmenu.hex }) },
          { label: "Rename…", disabled: fmenu.inbox, onSelect: () => onFolder({ kind: "rename", account: fmenu.account, folder: fmenu.hex, name: fmenu.name }) },
          "sep",
          ...(accounts && accounts.length > 1 ? [{ label: "Copy to another account…", disabled: fmenu.inbox, onSelect: () => onFolder({ kind: "copyTree", account: fmenu.account, folder: fmenu.hex, name: fmenu.name }) }] : []),
          { label: "Delete folder…", danger: true, disabled: fmenu.inbox, onSelect: () => onFolder({ kind: "delete", account: fmenu.account, folder: fmenu.hex, name: fmenu.name }) },
        ]} />;
      })()}
      {favMenu && (() => {
        // Move swaps with the neighbour that is SHOWN; unresolved entries stay in the list.
        const i = favRows.findIndex((r) => r.entry === favMenu.entry);
        const swap = (dir: number) => {
          const other = favRows[i + dir]!;
          const next = favorites.slice();
          next[favorites.indexOf(favMenu.entry)] = other.entry;
          next[favorites.indexOf(other.entry)] = favMenu.entry;
          onFavorites(next);
        };
        return <ContextMenu x={favMenu.x} y={favMenu.y} label="Favorite actions" onClose={() => setFavMenu(null)} items={[
          { label: "Move up", disabled: i <= 0, onSelect: () => swap(-1) },
          { label: "Move down", disabled: i >= favRows.length - 1, onSelect: () => swap(1) },
          "sep",
          { label: "Remove from favorites", onSelect: () => onFavorites(favorites.filter((e) => e !== favMenu.entry)) },
        ]} />;
      })()}
      {menu && (() => {
        const i = ids.indexOf(menu.id);
        return <ContextMenu x={menu.x} y={menu.y} label="Account actions" onClose={() => setMenu(null)} items={[
          { label: "Move up", shortcut: "Alt+↑", disabled: i <= 0, onSelect: () => reorder(menu.id, i - 1) },
          { label: "Move down", shortcut: "Alt+↓", disabled: i >= ids.length - 1, onSelect: () => reorder(menu.id, i + 1) },
          "sep",
          { label: expanded.includes(menu.id) ? "Hide folders" : "Show folders", onSelect: () => onToggle(menu.id) },
          { label: "New folder…", onSelect: () => onFolder({ kind: "create", account: menu.id }) },
        ]} />;
      })()}
      {hint && <div className="drag-hint" aria-hidden="true" style={{ left: hint.x + 16, top: hint.y + 18 }}>{hint.text}</div>}
    </>
  );
}
