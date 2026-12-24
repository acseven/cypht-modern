import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Client, SendInput } from "./api";
import { editorText, editorToMarkdown, markdownToEditor, formatRecipients, type Identity, mentionsAttachment, parseRecipient, type Recipient, sigBlock, splitRecipients, swapPlainSig } from "./compose";
import { fileSize } from "./format";
import { SnoozePicker } from "./Menus";

export type ComposeState = {
  key: string;
  title: string;
  identity: string;
  to: Recipient[]; cc: Recipient[]; bcc: Recipient[];
  subject: string;
  format: "rich" | "plain";
  /** Starting content: text before the quote, and the quote (plain, already prefixed for replies). */
  intro: string;
  quote: string;
  /** Add the identity's signature when the editor is first filled (new messages, replies, forwards; not reopened drafts). */
  signature?: boolean;
  /** A reopened draft's body (this app's Markdown, or plain text); used instead of intro and quote. */
  body?: string;
  /** Attachments still being copied from the original message (forward, reopened draft). */
  copying?: number;
  inReplyTo?: string | undefined;
  replyTo?: { account: string; folder: string; uid: string } | undefined;
  draftId: number | null;
  attachments: { name: string; size: number }[];
  minimized: boolean;
  error?: string | undefined;
};

type Props = {
  client: Client;
  state: ComposeState;
  identities: Identity[];
  suggestions: string[];
  phone: boolean;
  onChange: (patch: Partial<ComposeState>) => void;
  onSend: (input: SendInput, snapshot: ComposeState) => void;
  onSchedule: (input: SendInput, at: Date, snapshot: ComposeState) => void;
  onDiscard: (s: ComposeState) => void;
  onClose: (savedDraft: boolean) => void;
};

const AUTOSAVE_MS = 4000;

/** Upload, trying again after a dropped connection (3 tries, waiting 1 s then 3 s). Refusals aren't retried. */
export async function attachWithRetry(client: Pick<Client, "attach">, f: File, waits = [1000, 3000]): Promise<{ name: string; size: number }> {
  for (let i = 0; ; i++) {
    try { return await client.attach(f); } catch (e) {
      if ((e as { code?: string })?.code !== "network" || i >= waits.length) throw e;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}
const COPYING = "Attachments from the original are still being added.";

/**
 * Build the editor's starting HTML from plain text, safely (text nodes only). The signature goes after
 * your text and above the quoted message, in one block so it can be swapped. Replies quote in a collapsible block.
 */
function fillEditor(el: HTMLElement, intro: string, quote: string, sig: HTMLElement | null) {
  el.replaceChildren();
  const para = (t: string) => { const d = document.createElement("div"); if (t) d.textContent = t; else d.append(document.createElement("br")); return d; };
  (intro ? intro.split("\n") : [""]).forEach((l) => el.append(para(l)));
  if (sig) { el.append(para("")); el.append(sig); }
  if (!quote) return;
  if (intro) el.append(para(""));
  const lines = quote.split("\n");
  if (lines[0] !== undefined && !lines[0].startsWith(">")) el.append(para(lines.shift()!));
  if (lines.length && lines.every((l) => l.startsWith(">"))) {
    const q = document.createElement("blockquote");
    q.className = "quoted";
    lines.forEach((l) => q.append(para(l.replace(/^> ?/, ""))));
    el.append(q);
  } else {
    lines.forEach((l) => el.append(para(l)));
  }
}

/** Token field for To, Cc and Bcc: commits on Enter, Tab, comma or paste; suggests known addresses. */
function Recipients({ label, value, onChange, suggestions, lookup, autoFocus, fieldId }: { label: string; value: Recipient[]; onChange: (r: Recipient[]) => void; suggestions: string[]; lookup?: ((q: string) => Promise<string[]>) | undefined; autoFocus?: boolean; fieldId: string }) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ q: string; list: string[] }>({ q: "", list: [] });
  const listId = useId();
  // Address-book matches, fetched after a short pause in typing.
  useEffect(() => {
    const q = text.trim();
    if (!lookup || q.length < 2) return;
    const t = setTimeout(() => { lookup(q).then((list) => setFound({ q, list })).catch(() => undefined); }, 200);
    return () => clearTimeout(t);
  }, [text, lookup]);
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (q.length < 2) return [];
    const have = new Set(value.map((r) => r.email.toLowerCase()));
    const book = found.q.toLowerCase() === q ? found.list : [];
    const seen = new Set<string>();
    return [...book, ...suggestions.filter((s) => s.toLowerCase().includes(q))].filter((s) => {
      const e = parseRecipient(s).email.toLowerCase();
      if (have.has(e) || seen.has(e)) return false;
      seen.add(e); return true;
    }).slice(0, 8);
  }, [text, suggestions, value, found]);
  const commit = (raw: string) => {
    const add = splitRecipients(raw);
    if (add.length) onChange([...value, ...add]);
    setText(""); setActive(0);
  };
  return (
    <div className="rcpt" onDragOver={(e) => { if (e.dataTransfer.types.includes("application/x-modern-recipient")) e.preventDefault(); }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData("application/x-modern-recipient");
        if (raw) { e.preventDefault(); const r = parseRecipient(raw); if (!value.some((v) => v.email === r.email)) onChange([...value, r]); }
      }}>
      <label htmlFor={fieldId} className="rcpt-l">{label}</label>
      <div className="rcpt-box">
        {value.map((r, i) => (
          <span key={`${r.email}-${i}`} className={`tok${r.valid ? "" : " bad"}`} draggable title={r.valid ? r.email : `Not a valid address: ${r.raw}`}
            onDragStart={(e) => e.dataTransfer.setData("application/x-modern-recipient", r.raw)}
            onDragEnd={(e) => { if (e.dataTransfer.dropEffect !== "none") onChange(value.filter((_, j) => j !== i)); }}>
            {r.name || r.email}
            <button type="button" aria-label={`Remove ${r.name || r.email}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>×</button>
          </span>
        ))}
        <input id={fieldId} type="email" multiple autoComplete="off" autoFocus={autoFocus} value={text}
          role="combobox" aria-expanded={matches.length > 0} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
          onChange={(e) => { const v = e.target.value; if (/[,;\n]/.test(v)) commit(v); else setText(v); }}
          onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[,;\n]/.test(t)) { e.preventDefault(); commit(text + t); } }}
          onBlur={() => { if (text.trim()) commit(text); }}
          onKeyDown={(e) => {
            if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length); return; }
            if ((e.key === "Enter" || e.key === "Tab") && (text.trim() || matches.length)) {
              if (matches[active] && e.key === "Enter") { e.preventDefault(); commit(matches[active]!); return; }
              if (text.trim()) { if (e.key === "Enter") e.preventDefault(); commit(text); }
            }
            if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
          }} />
      </div>
      {matches.length > 0 && (
        <ul id={listId} role="listbox" className="rcpt-sug" aria-label="Suggestions">
          {matches.map((m, i) => (
            <li key={m} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); commit(m); }}>{m}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One composer: docked sheet on desktop, full screen on phones. */
export function Composer({ client, state, identities, suggestions, phone, onChange, onSend, onSchedule, onDiscard, onClose }: Props) {
  const editor = useRef<HTMLDivElement>(null);
  const plain = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [showCc, setShowCc] = useState(state.cc.length + state.bcc.length > 0);
  const [saveState, setSaveState] = useState<"" | "saving" | "saved" | "failed">("");
  const [uploading, setUploading] = useState<string[]>([]);
  const [warn, setWarn] = useState<string | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [showQuote, setShowQuote] = useState(false);
  const [later, setLater] = useState(false);
  const dirty = useRef(false);
  useEffect(() => { if (!state.copying) setWarn((w) => (w === COPYING ? null : w)); }, [state.copying]);
  const sId = useId();
  const lookup = useCallback((q: string) => client.contacts(q).then((cs) => cs.map((c) => (c.name ? `${/[,;]/.test(c.name) ? `"${c.name}"` : c.name} <${c.email}>` : c.email))), [client]);
  const ids = { to: `${sId}-to`, cc: `${sId}-cc`, bcc: `${sId}-bcc`, subj: `${sId}-subj`, from: `${sId}-from` };

  // Fill the editor once; afterwards it is the person's. The signature is remembered as inserted, so a
  // change of identity can swap it, but only while it's untouched.
  const sigSnap = useRef<{ identity: string; html: string; text: string } | null>(null);
  const [sigNote, setSigNote] = useState(false);
  useEffect(() => {
    const ident = identities.find((i) => i.id === state.identity);
    const wantSig = !!state.signature;
    if (wantSig && identities.length === 0) return;   // wait for identities, so the signature isn't missed
    if (state.format === "rich" && editor.current && !editor.current.dataset.filled && state.body !== undefined) {
      markdownToEditor(state.body, editor.current);
      editor.current.dataset.filled = "1";
    }
    if (state.format === "rich" && editor.current && !editor.current.dataset.filled) {
      const sig = wantSig ? sigBlock(ident) : null;
      fillEditor(editor.current, state.intro, state.quote, sig);
      if (sig) sigSnap.current = { identity: state.identity, html: sig.innerHTML, text: ident?.sig_text ?? "" };
      editor.current.dataset.filled = "1";
    }
    if (state.format === "plain" && plain.current && !plain.current.dataset.filled) {
      const sigText = wantSig ? (ident?.sig_text ?? "") : "";
      plain.current.value = [state.intro, sigText, state.quote].filter(Boolean).join("\n\n");
      if (wantSig) sigSnap.current = { identity: state.identity, html: "", text: sigText };
      plain.current.dataset.filled = "1";
    }
  }, [state.format, state.intro, state.quote, state.signature, state.identity, identities, state.body]);

  /** From changed: put the new identity's signature in place of the old one, unless the person edited it. */
  const swapSig = (next: string) => {
    const snap = sigSnap.current;
    const ident = identities.find((i) => i.id === next);
    if (!snap || snap.identity === next) return;
    if (state.format === "rich") {
      const el = editor.current?.querySelector<HTMLElement>("[data-sig]");
      if (!el || el.innerHTML !== snap.html) { setSigNote(true); return; }
      const fresh = sigBlock(ident);
      el.replaceChildren(...Array.from(fresh.childNodes));
      sigSnap.current = { identity: next, html: el.innerHTML, text: ident?.sig_text ?? "" };
    } else if (plain.current) {
      const nextText = ident?.sig_text ?? "";
      const body = snap.text ? swapPlainSig(plain.current.value, snap.text, nextText) : null;
      if (body === null) { if (snap.text || nextText) setSigNote(true); return; }
      plain.current.value = body;
      sigSnap.current = { identity: next, html: "", text: nextText };
    }
    setSigNote(false);
  };

  const body = useCallback((): { text: string; format: "plain" | "markdown" } => {
    if (state.format === "plain") return { text: plain.current?.value ?? "", format: "plain" };
    return { text: editor.current ? editorToMarkdown(editor.current) : "", format: "markdown" };
  }, [state.format]);

  const input = useCallback((): SendInput => {
    const b = body();
    return {
      identity: state.identity, to: formatRecipients(state.to), cc: formatRecipients(state.cc), bcc: formatRecipients(state.bcc),
      subject: state.subject.replace(/[\r\n]+/g, " "), body: b.text, format: b.format, draftId: state.draftId,
      attachments: state.attachments.map((a) => a.name), inReplyTo: state.inReplyTo, replyTo: state.replyTo,
    };
  }, [body, state]);

  // Autosave to Drafts every few seconds while there are changes. One timer for the composer's life;
  // it reads the latest content through refs.
  const touch = () => { dirty.current = true; setSaveState(""); };
  const latest = useRef({ input, onChange, identity: state.identity });
  latest.current = { input, onChange, identity: state.identity };
  useEffect(() => {
    const t = setInterval(() => {
      const l = latest.current;
      if (!dirty.current || !l.identity) return;
      dirty.current = false;
      setSaveState("saving");
      client.saveDraft(l.input()).then((r) => {
        if (r.draftId) { latest.current.onChange({ draftId: r.draftId }); setSaveState("saved"); } else setSaveState("failed");
      }).catch(() => setSaveState("failed"));
    }, AUTOSAVE_MS);
    return () => clearInterval(t);
  }, [client]);

  const latestAtt = useRef(state.attachments);
  latestAtt.current = state.attachments;
  const addFiles = (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      setUploading((u) => [...u, f.name]);
      attachWithRetry(client, f)
        .then((a) => { latestAtt.current = [...latestAtt.current, a]; onChange({ attachments: latestAtt.current }); touch(); })
        .catch((e) => setWarn(e?.code === "too_large" ? `${f.name} is larger than 25 MB.` : `${f.name} couldn't be attached.`))
        .finally(() => setUploading((u) => u.filter((n) => n !== f.name)));
    }
  };

  const trySend = (force = false, at?: Date) => {
    const all = [...state.to, ...state.cc, ...state.bcc];
    if (!all.length) { setWarn("Add at least one recipient."); return; }
    const bad = all.find((r) => !r.valid);
    if (bad) { setWarn(`"${bad.raw}" isn't a valid address.`); return; }
    if (!identities.some((i) => i.id === state.identity)) { setWarn("Choose who this is from."); return; }
    const text = state.format === "plain" ? (plain.current?.value ?? "") : (editor.current ? editorText(editor.current) : "");
    const ownText = text.split(/\n(?:On .* wrote:|---------- Forwarded message)/)[0] ?? text;
    if (!force && !state.attachments.length && mentionsAttachment(ownText + " " + state.subject)) { setWarn("attach"); return; }
    if (!force && !state.subject.trim()) { setWarn("subject"); return; }
    if (state.copying) { setWarn(COPYING); return; }
    if (at) {
      if (state.bcc.length) { setWarn("Remove the Bcc recipients to send later: Send later is not supported with Bcc. You can also send now."); return; }
      onSchedule(input(), at, state);
      return;
    }
    onSend(input(), state);
  };

  const cmd = (c: "bold" | "italic" | "insertUnorderedList" | "insertOrderedList" | "formatBlock" | "createLink", v?: string) => {
    editor.current?.focus();
    // execCommand is old but is still the only way to edit contentEditable with native undo; content is converted to Markdown on send.
    document.execCommand(c, false, v);
    touch();
  };
  const link = () => {
    const url = window.prompt("Link address (https://…)");
    if (url && /^(https?:\/\/|mailto:)/i.test(url.trim())) cmd("createLink", url.trim());
  };

  if (state.minimized) return null;
  const from = identities.find((i) => i.id === state.identity);

  return (
    <section className={`composer${phone ? " phone" : ""}${maximized ? " max" : ""}`} role="dialog" aria-label={state.title}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); trySend(); }
        else if (e.key === "Escape" && !(e.target as HTMLElement).closest(".rcpt")) { e.stopPropagation(); onChange({ minimized: true }); }
        else if (state.format === "rich" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
          if (e.key === "b") { e.preventDefault(); cmd("bold"); }
          else if (e.key === "i") { e.preventDefault(); cmd("italic"); }
          else if (e.key === "k") { e.preventDefault(); link(); }
        }
        e.stopPropagation();   // list shortcuts don't fire while writing
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } }}>
      <header className="composer-h">
        <h2>{state.title}</h2>
        <span className="composer-save" aria-live="polite">{saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved to Drafts" : saveState === "failed" ? "Draft not saved" : ""}</span>
        {!phone && <button className="icon" aria-label="Minimise" onClick={() => onChange({ minimized: true })}>–</button>}
        {!phone && <button className="icon" aria-label={maximized ? "Restore size" : "Maximise"} onClick={() => setMaximized((m) => !m)}>{maximized ? "⤡" : "⤢"}</button>}
        <button className="icon" aria-label="Close and keep draft" onClick={() => {
          if (!dirty.current) { onClose(state.draftId !== null); return; }
          dirty.current = false;
          client.saveDraft(input()).then((r) => onClose(!!r.draftId)).catch(() => onClose(false));
        }}>×</button>
      </header>
      <div className="composer-fields">
        <div className="rcpt">
          <label htmlFor={ids.from} className="rcpt-l">From</label>
          <select id={ids.from} className="from-pick" value={state.identity} onChange={(e) => { swapSig(e.target.value); onChange({ identity: e.target.value }); touch(); }}>
            {identities.map((i) => <option key={i.id} value={i.id}>{i.name && i.name !== i.address ? `${i.name} <${i.address}>` : i.address}</option>)}
          </select>
        </div>
        <Recipients lookup={lookup} label="To" fieldId={ids.to} value={state.to} onChange={(to) => { onChange({ to }); touch(); }} suggestions={suggestions} autoFocus={state.to.length === 0} />
        {showCc ? <>
          <Recipients lookup={lookup} label="Cc" fieldId={ids.cc} value={state.cc} onChange={(cc) => { onChange({ cc }); touch(); }} suggestions={suggestions} />
          <Recipients lookup={lookup} label="Bcc" fieldId={ids.bcc} value={state.bcc} onChange={(bcc) => { onChange({ bcc }); touch(); }} suggestions={suggestions} />
        </> : <button type="button" className="link cc-toggle" onClick={() => setShowCc(true)}>Cc and Bcc</button>}
        <div className="rcpt">
          <label htmlFor={ids.subj} className="rcpt-l">Subject</label>
          <input id={ids.subj} className="subj-in" value={state.subject} maxLength={900} autoFocus={state.to.length > 0 && !state.subject}
            onChange={(e) => { onChange({ subject: e.target.value.replace(/[\r\n]+/g, " ") }); touch(); }} />
        </div>
      </div>
      {state.format === "rich" && (
        <div className="fmt" role="toolbar" aria-label="Formatting">
          <button type="button" aria-label="Bold" title="Bold (⌘B)" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("bold")}><b>B</b></button>
          <button type="button" aria-label="Italic" title="Italic (⌘I)" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("italic")}><i>I</i></button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("insertUnorderedList")}>Bullets</button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("insertOrderedList")}>Numbers</button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("formatBlock", "blockquote")}>Quote</button>
          <button type="button" title="Link (⌘K)" onMouseDown={(e) => e.preventDefault()} onClick={link}>Link</button>
          <span className="tb-gap" />
          <button type="button" className="link" onClick={() => {
            if (!window.confirm("Switch to plain text? Formatting will be removed.")) return;
            const t = editor.current ? editorText(editor.current) : "";
            // The signature is already in the text: don't add it again, but keep it swappable while unchanged.
            const sigEl = editor.current?.querySelector<HTMLElement>("[data-sig]");
            if (sigSnap.current) sigSnap.current = sigEl && sigEl.innerHTML === sigSnap.current.html
              ? { ...sigSnap.current, html: "", text: editorText(sigEl) } : null;
            onChange({ format: "plain", intro: t, quote: "", signature: false }); touch();
          }}>Plain text</button>
        </div>
      )}
      {state.format === "rich"
        ? <div ref={editor} className="editor" contentEditable role="textbox" aria-multiline="true" aria-label="Message"
            data-quote={state.quote && !showQuote ? "hidden" : undefined}
            onInput={touch}
            onPaste={(e) => {
              // Pasted content comes in as text only: no foreign markup, scripts or tracking images.
              // Pasted images (screenshots) become attachments: Cypht's mail builder can't embed images in the body.
              e.preventDefault();
              const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
              if (imgs.length) { addFiles(imgs.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `Pasted image ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}${imgs.length > 1 ? `-${i + 1}` : ""}.${(f.type.split("/")[1] ?? "png").replace("jpeg", "jpg")}`, { type: f.type })))); return; }
              document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
            }} />
        : <textarea ref={plain} className="editor plain" aria-label="Message" onInput={touch} />}
      {state.format === "rich" && state.quote && state.quote.includes("\n>") && (
        <button type="button" className="link quote-toggle" aria-expanded={showQuote} onClick={() => setShowQuote((v) => !v)}>
          {showQuote ? "Hide quoted text" : "Show quoted text"}
        </button>
      )}
      {(state.attachments.length > 0 || uploading.length > 0 || (state.copying ?? 0) > 0) && (
        <ul className="att compose-att" aria-label="Attachments">
          {state.attachments.map((a) => (
            <li key={a.name}>{a.name} <span>{fileSize(a.size)}</span>
              <button type="button" className="icon" aria-label={`Remove ${a.name}`} onClick={() => {
                onChange({ attachments: state.attachments.filter((x) => x.name !== a.name) }); touch();
                void client.removeAttachment(a.name).catch(() => undefined);
              }}>×</button>
            </li>
          ))}
          {uploading.map((n) => <li key={`up-${n}`} className="uploading">{n} <span>Uploading…</span></li>)}
          {(state.copying ?? 0) > 0 && <li className="uploading">Adding {state.copying} attachment{state.copying === 1 ? "" : "s"} from the original… <span /></li>}
        </ul>
      )}
      {sigNote && <p className="composer-note" role="status">Your edited signature was kept. Change it by hand if it should match the new sender.</p>}
      {warn && state.error && <div className="notice composer-warn" role="alert"><span>{state.error}</span></div>}
      {(warn || state.error) && (
        <div className="notice composer-warn" role="alert">
          {warn === "attach" ? <><span>You mention an attachment, but nothing is attached.</span>
            <span className="notice-actions"><button className="link" onClick={() => { setWarn(null); files.current?.click(); }}>Attach a file</button><button className="link" onClick={() => { setWarn(null); trySend(true); }}>Send anyway</button></span></>
          : warn === "subject" ? <><span>This message has no subject.</span>
            <span className="notice-actions"><button className="link" onClick={() => { setWarn(null); trySend(true); }}>Send without subject</button></span></>
          : <span>{warn ?? state.error}</span>}
        </div>
      )}
      <footer className="composer-f">
        <button className="tb primary" onClick={() => trySend()} title="Send (⌘Enter)">Send</button>
        <button className="tb" onClick={() => setLater(true)}>Send later</button>
        <input ref={files} type="file" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
        <button className="tb" onClick={() => files.current?.click()}>Attach</button>
        <span className="tb-gap" />
        <span className="composer-from" aria-hidden="true">{from?.address}</span>
        <button className="tb" onClick={() => onDiscard(state)}>Discard</button>
      </footer>
      {later && <SnoozePicker count={1} title="Send later" action="Schedule" presets={["tomorrow", "week"]}
        note="Cypht sends it from your account's Scheduled folder when this app (or Cypht) is open at or after that time. Until then you can delete it there."
        onPick={(at) => trySend(true, at)} onClose={() => setLater(false)} />}
    </section>
  );
}
