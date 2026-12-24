import { useEffect, useId, useRef, useState } from "react";
import type { Prefs } from "./prefs";
import type { About } from "./types";
import type { Client } from "./api";
import { SaveDialog } from "./SaveBar";

type Props = {
  about: About | null;
  prefs: Prefs;
  onPrefs: (p: Partial<Prefs>) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  onShortcuts: () => void;
  onSettings: (section?: "accounts" | null) => void;
  pageKey: string;
  /** Ask the server whether settings changed and Cypht hasn't saved them yet. */
  checkUnsaved: () => Promise<boolean>;
  client: Pick<Client, "save">;
  /** Settings were saved: the "unsaved" flag can clear. */
  onSaved: () => void;
};

type Choice<T extends string> = { value: T; label: string };

export function Segmented<T extends string>({ legend, name, value, choices, onChange }: { legend: string; name: string; value: T; choices: Choice<T>[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="seg">
      <legend>{legend}</legend>
      <div className="seg-track">
        {choices.map((c) => (
          <label key={c.value} className={c.value === value ? "on" : undefined}>
            <input type="radio" name={name} value={c.value} checked={c.value === value} onChange={() => onChange(c.value)} />
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function initialsOf(user: string): string {
  const base = user.split("@")[0] ?? "";
  const parts = base.split(/[.\s_-]+/).filter(Boolean);
  const s = (parts.length > 1 ? (parts[0]![0]! + parts[1]![0]!) : base.slice(0, 2)).toUpperCase();
  return s || "?";
}

/** Bottom-left profile button and its menu: view, theme, reading, links, sign out, versions. */
export function ProfileMenu({ about, prefs, onPrefs, open, onOpen, onShortcuts, onSettings, pageKey, checkUnsaved, client, onSaved }: Props) {
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const outForm = useRef<HTMLFormElement>(null);
  const [checking, setChecking] = useState(false);
  // Ask the server: the client's copy of "unsaved" goes stale after identity, folder or Cypht-page changes.
  const signOut = () => {
    if (checking) return;
    const form = outForm.current;
    setChecking(true);
    checkUnsaved()
      .then((unsaved) => { if (unsaved) { onOpen(false); setConfirmOut(true); } else { form?.submit(); } })
      .catch(() => { onOpen(false); setConfirmOut(true); })   // cannot tell: ask, never sign out silently
      .finally(() => setChecking(false));
  };

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("input:checked, a, button")?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) onOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, onOpen]);

  const close = () => { onOpen(false); button.current?.focus(); };
  const [confirmOut, setConfirmOut] = useState(false);
  const user = about?.user ?? "";

  return (
    <div className="profile">
      {open && (
        <div ref={panel} id={menuId} className="menu" role="dialog" aria-label="Profile and settings"
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
          {user && <div className="menu-user">{user}</div>}
          <Segmented legend="View" name="view" value={prefs.view} onChange={(view) => onPrefs({ view })}
            choices={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
          <Segmented legend="Theme" name="theme" value={prefs.theme} onChange={(theme) => onPrefs({ theme })}
            choices={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          <Segmented legend="Conversations" name="threads" value={prefs.threads ? "on" : "off"} onChange={(v) => onPrefs({ threads: v === "on" })}
            choices={[{ value: "on", label: "Grouped" }, { value: "off", label: "Separate" }]} />
          <Segmented legend="Mark as read" name="markRead" value={prefs.markRead} onChange={(markRead) => onPrefs({ markRead })}
            choices={[{ value: "immediately", label: "On open" }, { value: "delay", label: "After 2 s" }, { value: "never", label: "Never" }]} />
          <nav className="menu-links" aria-label="More settings">
            <button type="button" onClick={() => onSettings("accounts")}>Accounts</button>
            <button type="button" onClick={() => onSettings(null)}>All settings</button>
            <button type="button" onClick={() => { onOpen(false); onShortcuts(); }}>Keyboard shortcuts</button>
            <a href="?page=message_list&list_path=combined_inbox">Classic interface</a>
          </nav>
          <form ref={outForm} method="POST" action="?page=logout" className="menu-out"
            onSubmit={(e) => { e.preventDefault(); signOut(); }}>
            <input type="hidden" name="hm_page_key" value={pageKey} />
            <input type="hidden" name="logout" value="1" />
            <button type="submit" aria-disabled={checking}>Sign out</button>
          </form>
        </div>
      )}
      <button ref={button} className="profile-btn" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => onOpen(!open)}>
        <span className="avatar" aria-hidden="true">{initialsOf(user)}</span>
        <span className="nav-label">{user || "Profile and settings"}</span>
      </button>
      {confirmOut && <SaveDialog client={client} pageKey={pageKey} signOut onClose={() => { setConfirmOut(false); button.current?.focus(); }} onSaved={onSaved} />}
      <p className="version">
        {about?.cypht ? <span>Cypht {about.cypht}</span> : null}
        <span>Modern {about?.module ?? ""}</span>
        {about?.update && <a href={about.update.url} target="_blank" rel="noopener noreferrer">{about.update.version} available</a>}
      </p>
    </div>
  );
}
