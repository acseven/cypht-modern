import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ApiError, type Client } from "./api";

/** End the session without saving (Cypht's plain logout). */
export function logoutNow(pageKey: string) {
  const f = document.createElement("form");
  f.method = "POST"; f.action = "?page=logout";
  for (const [n, v] of [["hm_page_key", pageKey], ["logout", "1"]] as [string, string][]) {
    const i = document.createElement("input"); i.type = "hidden"; i.name = n; i.value = v; f.appendChild(i);
  }
  document.body.appendChild(f);
  f.submit();
}

/** "Your changes are not saved" bar. Not dismissible: it goes when the changes are saved. */
export function SaveBar({ unsaved, onSave }: { unsaved: boolean; onSave: () => void }) {
  // The live region stays in the page so a screen reader announces the text when it appears.
  return (
    <div className="savebar" role="status" aria-live="polite" hidden={!unsaved}>
      {unsaved && (
        <>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.5 15 14H1L8 1.5Zm0 4.5v4m0 1.8v.01" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>Your changes are not saved. They are lost when this session ends.</span>
          <button type="button" className="tb primary" onClick={onSave}>Save settings</button>
        </>
      )}
    </div>
  );
}

/** True when the server has Cypht's Recover Settings page. A context, because the sign-out dialog sits inside ProfileMenu. */
export const RecoverPage = createContext(false);

type Err = "wrong_password" | "locked" | "storage" | "conflict" | "recover" | "network" | "bad_request" | "logged_out" | "too_long" | null;
const TEXT: Record<string, string> = {
  wrong_password: "That password is not right. Your settings are not saved.",
  locked: "Too many wrong passwords. Wait a few minutes, then try again.",
  storage: "Your settings could not be saved. Try again.",
  network: "Could not reach the server. Try again.",
  bad_request: "The server did not accept that request. Reload the page and try again.",
  logged_out: "Your session has ended. Sign in again.",
  too_long: "That password is too long to send. The limit is 1000 bytes.",
};

const failure = (e: unknown): Err => e instanceof ApiError && (e.code === "bad_request" || e.code === "logged_out") ? e.code : "network";

/**
 * Asks for the password and saves through ajax_modern_save. `signOut`: the title and button say so,
 * and a good save ends the session. The password lives only in this component's state while it is open.
 */
// loadSaved is optional only in the type: ProfileMenu narrows its client to `save`, but passes the whole client.
export function SaveDialog({ client, pageKey, signOut, onClose, onSaved }: { client: Pick<Client, "save"> & Partial<Pick<Client, "loadSaved">>; pageKey: string; signOut: boolean; onClose: () => void; onSaved: () => void }) {
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Err>(null);
  const [loadErr, setLoadErr] = useState<Err>(null);
  const canRecover = useContext(RecoverPage);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!err || err === "conflict") field.current?.focus(); }, [err]);
  const run = (force: boolean) => {
    if (busy) return;
    if (new TextEncoder().encode(pass).length > 1000) { setErr("too_long"); return; }   // the server counts bytes
    setBusy(true); setErr(null); setLoadErr(null);
    client.save(pass, force)
      .then((r) => {
        if (r.ok) { setPass(""); onSaved(); if (signOut) logoutNow(pageKey); }
        else setErr(r.error);
      })
      .catch((e) => setErr(failure(e)))
      .finally(() => setBusy(false));
  };
  const load = () => {
    if (busy) return;
    setBusy(true); setLoadErr(null);
    client.loadSaved!(pass)
      .then((r) => {
        if (r.ok) { setPass(""); location.reload(); }   // stays busy: the page is going away
        else { setLoadErr(r.error); setBusy(false); }
      })
      .catch((e) => { setLoadErr(failure(e)); setBusy(false); });
  };
  const text = (code: Exclude<Err, null>) => code !== "recover" ? TEXT[code] : (
    <>Your saved settings can't be opened with this password, so nothing was saved. If your mail password changed, {canRecover
      ? <>open <a href="?page=recover_settings">Recover Settings</a>.</>
      : "ask the person who runs your server to enable Recover Settings."}</>
  );
  const title = signOut ? "Save your settings before signing out?" : "Save your settings";
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="save-h" onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
        <h2 id="save-h">{title}</h2>
        {err === "conflict" ? (
          <>
            <p className="modal-p" role="alert">Your settings were changed in another session.</p>
            <div className="modal-actions">
              <button type="button" className="tb" disabled={busy} onClick={load}>Load saved settings</button>
              <button type="button" className="tb primary" disabled={busy} onClick={() => run(true)}>Keep the settings in this tab</button>
            </div>
            <p className="modal-p">Loading replaces the changes in this tab with the saved settings.</p>
            {loadErr && <p className="modal-p save-err" role="alert">{loadErr === "storage" ? "The saved settings could not be loaded. Try again." : text(loadErr)}</p>}
          </>
        ) : (
          <form className="modal-form" onSubmit={(e) => { e.preventDefault(); run(false); }}>
            <p className="modal-p">{signOut ? "You changed settings in this session. Cypht needs your password to save them." : "Cypht needs your password to save the settings you changed in this session."}</p>
            <label className="field">Password
              <input ref={field} type="password" name="modern_pass" autoComplete="current-password" required autoFocus value={pass} onChange={(e) => setPass(e.target.value)} />
            </label>
            {err && <p className="modal-p save-err" role="alert">{text(err)}</p>}
            <div className="modal-actions">
              <button type="button" className="tb" onClick={onClose}>Cancel</button>
              {signOut && <button type="button" className="tb" onClick={() => logoutNow(pageKey)}>Sign out without saving</button>}
              <button type="submit" className="tb primary" aria-disabled={busy}>{signOut ? "Save and sign out" : "Save now"}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
