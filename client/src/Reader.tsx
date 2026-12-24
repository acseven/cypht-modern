import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Client } from "./api";
import { displayName, fileSize, hardenLinks, listDate, MARK_READ_DELAY_MS, messageDocument, monogram, type MarkReadSetting } from "./format";
import { Icon, ICONS } from "./icons";
import type { Conversation } from "./thread";
import type { Account, Attachment, ListMessage, Message } from "./types";

type BodyProps = {
  client: Client;
  item: ListMessage;
  onError: (e: unknown) => string;
  /** Senders whose remote images load automatically when the server verified them (through the server proxy). */
  imageSenders: string[];
  onAlwaysImages: (sender: string) => void;
  onLoaded?: () => void;
  /** Dark theme only: the message on white ("paper"), or HTML mail turned dark ("invert"). */
  mailTone?: MailTone | undefined;
};
export type MailTone = "paper" | "invert";

/** One message's content: sanitised HTML in a script-less frame, or plain text, plus images and attachments. */
export function MessageBody({ client, item, onError, imageSenders, onAlwaysImages, onLoaded, mailTone }: BodyProps) {
  const [msg, setMsg] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(200);
  const frame = useRef<HTMLIFrameElement>(null);
  const [images, setImages] = useState<Map<number, string> | null>(null);
  const [imgState, setImgState] = useState<"idle" | "loading" | "done" | "failed">("idle");
  const sender = item.from.email.toLowerCase();

  const loadImages = useCallback(() => {
    setImgState("loading");
    client.images(item).then((m) => { setImages(m); setImgState("done"); }).catch(() => setImgState("failed"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, item.id]);

  // Put proxied images into the frame: only img elements carrying our token, only data: images.
  const applyImages = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc || !images) return;
    doc.querySelectorAll<HTMLImageElement>('img[data-src^="modern:"]').forEach((img) => {
      const src = images.get(Number(img.getAttribute("data-src")!.slice(7)));
      if (src) { img.src = src; img.removeAttribute("data-src"); }
    });
  }, [images]);
  useEffect(() => { applyImages(); }, [applyImages]);

  useEffect(() => {
    // From can be forged: the list counts only for the address the server verified.
    const trusted = msg?.sender_verified === true && imageSenders.includes(msg.from.email.toLowerCase());
    if (msg && msg.remote_resources_blocked > 0 && trusted && imgState === "idle") loadImages();
  }, [msg, imageSenders, imgState, loadImages]);

  useEffect(() => {
    let live = true;
    client.message(item).then((m) => { if (live) { setMsg(m); onLoaded?.(); } }).catch((e) => live && setError(onError(e)));
    return () => { live = false; };
    // Refetch only when the message changes, not when its flags do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, item.id]);

  // The frame is same-origin but runs no scripts: size it to its content and harden links.
  const onFrameLoad = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    hardenLinks(doc);
    applyImages();
    const fit = () => setHeight(Math.max(120, Math.ceil(doc.documentElement.scrollHeight)));
    fit();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(fit).observe(doc.body);
  }, [applyImages]);

  return (
    <>
      {error && <div className="error" role="alert">{error}</div>}
      {!msg && !error && <div className="skel" aria-hidden="true" />}
      {msg && msg.remote_resources_blocked > 0 && (
        <div className="notice" role="status">
          {imgState === "idle" && <>
            <span>{msg.remote_resources_blocked} remote {msg.remote_resources_blocked === 1 ? "image is" : "images are"} hidden to protect your privacy.</span>
            <span className="notice-actions">
              <button className="link" onClick={loadImages}>Show images</button>
              {sender && <button className="link" onClick={() => { onAlwaysImages(sender); loadImages(); }}>Always show from {sender}</button>}
            </span>
          </>}
          {imgState === "loading" && <span>Loading images through your mail server…</span>}
          {imgState === "done" && images && <span>{images.size === 0
            ? "The images couldn't be loaded: they're unavailable or not plain images."
            : images.size === msg.remote_resources_blocked
              ? "Images loaded through your mail server, so the sender doesn't see your address."
              : `${images.size} of ${msg.remote_resources_blocked} images loaded through your mail server. The others are unavailable or not plain images.`}</span>}
          {imgState === "failed" && <span>Images couldn't be loaded. <button className="link" onClick={loadImages}>Try again</button></span>}
        </div>
      )}
      {msg?.html != null && (
        /* No allow-scripts: the message can never run code. allow-same-origin lets the app size the
           frame and fix links; allow-popups(-to-escape-sandbox) lets links open as normal new tabs. */
        <div className={mailTone === "invert" ? "mailcard invert" : "mailcard"}><iframe ref={frame} className="mailframe" title="Message content" style={{ height }}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer" srcDoc={messageDocument(msg.html, mailTone === "invert")} onLoad={onFrameLoad} /></div>
      )}
      {msg?.html == null && msg?.text != null && <pre className={mailTone === "paper" ? "text paper" : "text"}>{msg.text}</pre>}
      {msg && msg.attachments.length > 0 && (
        <Attachments client={client} msg={msg} />
      )}
    </>
  );
}

type Props = {
  client: Client;
  conversation: Conversation;
  accountName: (id: string) => string;
  color: (id: string) => string;
  mono: (id: string) => string;
  accounts: Account[];
  markRead: MarkReadSetting;
  /** False when the reader is mounted but not on screen (phone list view): never mark read then. */
  visible: boolean;
  autoRead: boolean;
  onRead: (m: ListMessage) => void;
  onToggleUnread: () => void;
  onToggleFlag: () => void;
  onArchive: () => void;
  onTrash: () => void;
  onMove: () => void;
  onMore: (x: number, y: number) => void;
  onBack: () => void;
  onError: (e: unknown) => string;
  imageSenders: string[];
  onAlwaysImages: (sender: string) => void;
  onReply: (mode: "reply" | "replyAll" | "forward") => void;
  /** Present for drafts: reopen in the composer. */
  onEditDraft?: (() => void) | undefined;
  mailTone?: MailTone | undefined;
};

/** A message, or a conversation: earlier messages collapsed above the newest one. */
export function Reader({ client, conversation, accountName, color, mono, accounts, markRead, visible, autoRead, onRead, onToggleUnread, onToggleFlag, onArchive, onTrash, onMove, onMore, onBack, onError, imageSenders, onAlwaysImages, onReply, onEditDraft, mailTone }: Props) {
  const item = conversation.latest;
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  // Your replies (from Sent folders) join the conversation, in date order.
  const [sent, setSent] = useState<ListMessage[]>([]);
  const idKey = conversation.members.map((m) => m.message_id).filter(Boolean).join(" ");
  useEffect(() => {
    setSent([]);
    if (!idKey) return;
    let live = true;
    client.related(idKey.split(" ")).then((r) => { if (live) setSent(r.filter((x) => !conversation.members.some((m) => m.id === x.id))); }).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, idKey]);
  const t = (m: ListMessage) => (m.date ? Date.parse(m.date) : 0);
  const byDate = (a: ListMessage, b: ListMessage) => t(a) - t(b);
  const isSent = (m: ListMessage) => sent.some((x) => x.id === m.id);
  const earlier = [...conversation.members.slice(0, -1), ...sent.filter((m) => t(m) <= t(item))].sort(byDate);
  const later = sent.filter((m) => t(m) > t(item)).sort(byDate);
  const unreadIds = conversation.members.filter((m) => m.unread).map((m) => m.id).join(",");

  // Fetching never marks read; this does, after the message has stayed open.
  // In a conversation, every unread message in it. A message the person marked unread is left alone.
  useEffect(() => {
    if (!loaded || !visible || !unreadIds || !autoRead || markRead === "never") return;
    const t = setTimeout(() => {
      for (const m of conversation.members.filter((x) => x.unread)) {
        client.flag(m, "read").then((ok) => ok && onRead(m)).catch(() => undefined);
      }
    }, markRead === "immediately" ? 0 : MARK_READ_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, unreadIds, loaded, onRead, visible, autoRead, markRead]);

  const replyFrom = accounts.find((a) => a.id === item.account)?.address ?? "";
  const fold = (m: ListMessage) => {
    const isOpen = open.has(m.id);
    const mine = isSent(m);
    return (
      <li key={m.id} className={mine ? "mine" : undefined}>
        <button className="earlier-head" aria-expanded={isOpen}
          onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}>
          <b>{mine ? `You, from ${accountName(m.account) || "Sent"}` : displayName(m.from)}</b>
          <span className="earlier-prev">{isOpen ? "" : m.preview}</span>
          <span className="when">{listDate(m.date)}</span>
        </button>
        {isOpen && <div className="earlier-body"><MessageBody item={m} {...body} /></div>}
      </li>
    );
  };
  const body = { client, onError, imageSenders, onAlwaysImages, mailTone };

  return (
    <article>
      <div className={`toolbar${onEditDraft ? " has-draft" : ""}`} role="toolbar" aria-label="Message actions">
        <button className="tb back" onClick={onBack} aria-label="Back to messages" title="Messages">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="lbl">Messages</span>
        </button>
        {onEditDraft && <button className="tb primary" title="Edit draft" onClick={onEditDraft}><span className="ico"><Icon d={ICONS.edit} /></span><span className="lbl">Edit draft</span></button>}
        <button className="tb" title="Reply" onClick={() => onReply("reply")} aria-keyshortcuts="r"><span className="ico"><Icon d={ICONS.reply} /></span><span className="lbl">Reply</span></button>
        <button className="tb" title="Reply all" onClick={() => onReply("replyAll")} aria-keyshortcuts="a"><span className="ico"><Icon d={ICONS.replyAll} /></span><span className="lbl">Reply all</span></button>
        <button className="tb hide-narrow" title="Forward" onClick={() => onReply("forward")} aria-keyshortcuts="f"><span className="ico"><Icon d={ICONS.forward} /></span><span className="lbl">Forward</span></button>
        <span className="tb-gap" />
        <button className="tb" title="Archive" onClick={onArchive} aria-keyshortcuts="e"><span className="ico"><Icon d={ICONS.archive} /></span><span className="lbl">Archive</span></button>
        <button className="tb" title="Move to Trash" onClick={onTrash} aria-keyshortcuts="#"><span className="ico"><Icon d={ICONS.trash} /></span><span className="lbl">Delete</span></button>
        <button className="tb hide-narrow" title="Move…" onClick={onMove} aria-keyshortcuts="v"><span className="ico"><Icon d={ICONS.move} /></span><span className="lbl">Move…</span></button>
        <button className="tb" title={conversation.unread ? "Mark read" : "Mark unread"} onClick={onToggleUnread} aria-keyshortcuts="u">
          <span className="ico"><Icon d={conversation.unread ? ICONS.markRead : ICONS.markUnread} /></span><span className="lbl">{conversation.unread ? "Mark read" : "Mark unread"}</span>
        </button>
        <button className="tb hide-narrow" title={item.flagged ? "Flagged" : "Flag"} onClick={onToggleFlag} aria-pressed={item.flagged} aria-keyshortcuts="s">
          <span className="ico"><Icon d={ICONS.flag} /></span><span className="lbl">{item.flagged ? "Flagged" : "Flag"}</span>
        </button>
        <button className="tb" aria-haspopup="menu" aria-label="More actions" title="More" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMore(r.left, r.bottom + 4); }}>
          <span className="ico"><Icon d={ICONS.more} /></span><span className="lbl">More</span>
        </button>
      </div>
      <h2>{item.subject || "(no subject)"}</h2>
      {earlier.length > 0 && (
        <ol className="earlier" aria-label={`${earlier.length} earlier ${earlier.length === 1 ? "message" : "messages"} in this conversation`}>
          {earlier.map(fold)}
        </ol>
      )}
      <div className="meta">
        <span className="tile big" style={{ "--h": color(item.account) } as CSSProperties} aria-hidden="true">{mono(item.account)}</span>
        <div className="who">
          <div><b>{displayName(item.from)}</b>{item.from.email && item.from.name ? <span className="addr"> {item.from.email}</span> : null}</div>
          <div className="route">Received in {accountName(item.account)}{replyFrom ? `, replies go from ${replyFrom}` : ""}</div>
        </div>
        <span className="when">{listDate(item.date)}</span>
      </div>
      <MessageBody key={item.id} item={item} {...body} onLoaded={() => setLoaded(true)} />
      {later.length > 0 && <ol className="earlier later" aria-label={`Your ${later.length === 1 ? "reply" : "replies"}`}>{later.map(fold)}</ol>}
    </article>
  );
}

const PREVIEWABLE = /^image\/(png|jpe?g|gif|webp)$/;

/** Save a blob as a file: a download link, never opened in the page. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(new Blob([blob], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Attachment list: download any; preview images (checked by the server, shown as data: images). */
function Attachments({ client, msg }: { client: Client; msg: Message }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; src: string } | null>(null);
  const get = (a: Attachment) => {
    setBusy(a.part); setErr(null);
    client.downloadPart(msg, a.part).then((b) => saveBlob(b, a.name), () => setErr(`${a.name} couldn't be downloaded.`)).finally(() => setBusy(null));
  };
  const look = (a: Attachment) => {
    setBusy(a.part); setErr(null);
    client.previewPart(msg, a.part).then((src) => (src ? setPreview({ name: a.name, src }) : setErr(`${a.name} can't be previewed. Download it instead.`)), () => setErr(`${a.name} couldn't be opened.`)).finally(() => setBusy(null));
  };
  return (
    <>
      <ul className="att" aria-label="Attachments">
        {msg.attachments.map((a) => (
          <li key={a.part}>
            <span className="att-n">{a.name}</span> <span>{fileSize(a.size)}</span>
            <span className="att-a">
              {PREVIEWABLE.test(a.mime) && <button className="link" disabled={busy === a.part} aria-label={`Preview ${a.name}`} onClick={() => look(a)}>Preview</button>}
              <button className="link" disabled={busy === a.part} aria-label={`Download ${a.name}`} onClick={() => get(a)}>{busy === a.part ? "Working…" : "Download"}</button>
            </span>
          </li>
        ))}
      </ul>
      {err && <p className="notice" role="alert">{err}</p>}
      {preview && (
        <div className="modal-scrim" onClick={() => setPreview(null)}>
          <div className="modal preview" role="dialog" aria-modal="true" aria-label={preview.name} onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setPreview(null); } }}>
            <div className="preview-h"><h2>{preview.name}</h2><button className="tb" autoFocus onClick={() => setPreview(null)}>Close</button></div>
            <img src={preview.src} alt={preview.name} />
          </div>
        </div>
      )}
    </>
  );
}
