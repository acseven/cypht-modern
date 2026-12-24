import type { Address, Message } from "./types";

/**
 * An identity that can send mail (Cypht profile or SMTP server). Signatures arrive already made safe by
 * the server: sig_html is Cypht-purified or escaped text, sig_text is plain text. The raw stored
 * value never reaches the browser.
 */
export type Identity = {
  id: string; name: string; address: string; account: string | null; default: boolean;
  profile_id: string | null; sig_kind: "html" | "text"; sig_html: string; sig_text: string;
  /** Settings fields: reply-to, remark, SMTP server id, and whether Cypht refuses to delete it. */
  replyto: string; remark: string; smtp: string | null; locked: boolean;
};

/** Read identities from the server defensively. */
export function parseIdentities(v: unknown): Identity[] {
  if (!Array.isArray(v)) return [];
  const str = (x: unknown, max = 20000) => (typeof x === "string" ? x.slice(0, max) : "");
  return v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string").map((x) => ({
    id: str(x.id, 80), name: str(x.name, 200), address: str(x.address, 254),
    account: typeof x.account === "string" ? x.account : null, default: x.default === true,
    profile_id: typeof x.profile_id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x.profile_id) ? x.profile_id : null,
    sig_kind: x.sig_kind === "html" ? "html" : "text", sig_html: str(x.sig_html), sig_text: str(x.sig_text),
    replyto: str(x.replyto, 320), remark: str(x.remark, 1000), smtp: typeof x.smtp === "string" ? x.smtp : null, locked: x.locked === true,
  }));
}

// ---- Signatures ----

const SIG_TAGS = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "BR", "P", "DIV", "SPAN", "FONT", "A", "UL", "OL", "LI", "BLOCKQUOTE"]);
const SIG_KEEP = new Set(["B", "STRONG", "I", "EM", "BR", "P", "DIV", "A", "UL", "OL", "LI", "BLOCKQUOTE"]);

/**
 * A signature as editor nodes. Defence in depth on top of the server's purifier: parsed in an inert
 * document (no scripts, no image loads), then rebuilt from an allow-list. Only the formatting the
 * Markdown send path keeps survives (bold, italic, links, lists, line breaks); spans, fonts, colours
 * and underline become plain text. Links only http(s) and mailto.
 */
export function sigFragment(html: string, doc: Document = document): DocumentFragment {
  const src = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
  const out = doc.createDocumentFragment();
  const copy = (from: Node, to: Node) => {
    from.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        // HTML whitespace: a source newline is a space, and none is kept at the start of a line.
        let t = (n.textContent ?? "").replace(/\s*\n\s*/g, " ");
        const prev = to.lastChild;
        if (!prev || (prev instanceof Element && prev.tagName === "BR")) t = t.replace(/^ +/, "");
        if (t) to.appendChild(doc.createTextNode(t));
        return;
      }
      if (!(n instanceof Element) || !SIG_TAGS.has(n.tagName)) return;   // anything else is dropped with its content
      if (!SIG_KEEP.has(n.tagName)) { copy(n, to); return; }
      const el = doc.createElement(n.tagName.toLowerCase());
      if (n.tagName === "A") {
        const href = n.getAttribute("href") ?? "";
        if (!/^(https?:|mailto:)/i.test(href.trim())) { copy(n, to); return; }
        el.setAttribute("href", href.trim());
      }
      copy(n, el);
      to.appendChild(el);
    });
  };
  copy(src, out);
  return out;
}

/** A signature block for the editor: one element, marked so it can be swapped when the identity changes. */
export function sigBlock(ident: Identity | undefined, doc: Document = document): HTMLElement {
  const el = doc.createElement("div");
  el.dataset.sig = "1";
  if (ident?.sig_html) el.append(sigFragment(ident.sig_html, doc));
  return el;
}

/**
 * Plain-text mode: replace the old identity's signature with the new one's, only if the old one is still
 * there exactly as inserted (the last occurrence, so quoted text below is never touched). Returns null
 * when the person changed it, so it's left alone.
 */
export function swapPlainSig(body: string, oldSig: string, newSig: string): string | null {
  if (!oldSig) return null;
  const at = body.lastIndexOf(oldSig);
  if (at < 0) return null;
  return body.slice(0, at) + newSig + body.slice(at + oldSig.length);
}

export type ComposeMode = "new" | "reply" | "replyAll" | "forward";

const EMAIL = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/;

/** A recipient token: what the person typed, the parsed address, and whether it looks valid. */
export type Recipient = { raw: string; name: string; email: string; valid: boolean };

/** Parse one entry like `Emma Wilson <emma@x.example>`, `"Chen, Maya" <m@x>` or `emma@x.example`. */
export function parseRecipient(raw: string): Recipient {
  const t = raw.trim();
  const m = /^(?:"?([^"<]*?)"?\s*)?<([^<>\s]+)>$/.exec(t);
  const email = (m ? m[2]! : t).trim();
  const name = (m ? (m[1] ?? "") : "").trim();
  return { raw: t, name, email, valid: EMAIL.test(email) };
}

/**
 * Split pasted or typed text into recipients: commas, semicolons and new lines separate them,
 * but not inside quotes or angle brackets.
 */
export function splitRecipients(text: string): Recipient[] {
  const out: string[] = [];
  let cur = "", q = false, a = false;
  for (const ch of text) {
    if (ch === '"') q = !q;
    if (ch === "<" && !q) a = true;
    if (ch === ">" && !q) a = false;
    if ((ch === "," || ch === ";" || ch === "\n") && !q && !a) { if (cur.trim()) out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map(parseRecipient);
}

/** Header value for To/Cc/Bcc. Names with special characters are quoted; no line breaks ever. */
export function formatRecipients(list: Recipient[]): string {
  return list.map((r) => {
    const name = r.name.replace(/[\r\n"\\]/g, " ").trim();
    const email = r.email.replace(/[\r\n<>\s]/g, "");
    if (!name) return email;
    return /[,;:<>@()[\]]/.test(name) ? `"${name}" <${email}>` : `${name} <${email}>`;
  }).join(", ");
}

const toRecipient = (a: Address): Recipient => ({ raw: a.name ? `${a.name} <${a.email}>` : a.email, name: a.name, email: a.email, valid: EMAIL.test(a.email) });

/** Subject with exactly one Re:/Fwd: prefix. */
export function prefixed(subject: string, mode: ComposeMode): string {
  const s = subject.trim();
  if (mode === "reply" || mode === "replyAll") return /^re:/i.test(s) ? s : `Re: ${s}`;
  if (mode === "forward") return /^(fwd?|fw):/i.test(s) ? s : `Fwd: ${s}`;
  return s;
}

/**
 * Who a reply goes to. Reply: Reply-To if set, else From. Reply all: plus everyone in To and Cc,
 * minus your own addresses and duplicates.
 */
export function replyTargets(msg: Pick<Message, "from" | "to" | "cc" | "reply_to">, mode: ComposeMode, own: string[]): { to: Recipient[]; cc: Recipient[] } {
  if (mode !== "reply" && mode !== "replyAll") return { to: [], cc: [] };
  const mine = new Set(own.map((x) => x.toLowerCase()));
  const seen = new Set<string>();
  const keep = (a: Address) => {
    const e = a.email.toLowerCase();
    if (!e || mine.has(e) || seen.has(e)) return false;
    seen.add(e); return true;
  };
  const first = (msg.reply_to?.length ? msg.reply_to : [msg.from]).filter(keep).map(toRecipient);
  if (mode === "reply") return { to: first.length ? first : [toRecipient(msg.from)], cc: [] };
  const to = [...first, ...msg.to.filter(keep).map(toRecipient)];
  const cc = msg.cc.filter(keep).map(toRecipient);
  return { to, cc };
}

/** Pick the identity: the one for the account the message arrived in, else the default, else the first. */
export function pickIdentity(ids: Identity[], account?: string | null, recipients: string[] = []): Identity | null {
  const lower = recipients.map((r) => r.toLowerCase());
  return ids.find((i) => lower.includes(i.address.toLowerCase()))
    ?? (account ? ids.find((i) => i.account === account) : undefined)
    ?? ids.find((i) => i.default) ?? ids[0] ?? null;
}

/** Plain text of an HTML message for quoting (no markup survives). */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
  doc.querySelectorAll("p, div, li, tr, h1, h2, h3, h4, blockquote").forEach((b) => b.append("\n"));
  return (doc.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

/** The quoted original, as plain lines starting with "> ". */
export function quoteBlock(msg: Pick<Message, "from" | "date" | "text" | "html">, mode: ComposeMode): string {
  const body = msg.text ?? (msg.html != null ? htmlToText(msg.html) : "");
  const who = msg.from.name ? `${msg.from.name} <${msg.from.email}>` : msg.from.email;
  const when = msg.date ? new Date(msg.date).toLocaleString() : "";
  if (mode === "forward") return `---------- Forwarded message ----------\nFrom: ${who}\n${when ? `Date: ${when}\n` : ""}\n${body}`;
  const head = when ? `On ${when}, ${who} wrote:` : `${who} wrote:`;
  return `${head}\n${body.split("\n").map((l) => `> ${l}`).join("\n")}`;
}

// ---- Rich text → Markdown (sent with Cypht's Markdown type, which strips raw HTML) ----

const MD_SPECIAL = /([\\`*_[\]#+\-!<>|~])/g;
/** Escape text so it stays literal in Markdown. */
export const mdEscape = (s: string) => s.replace(MD_SPECIAL, "\\$1").replace(/^(\d+)\./gm, "$1\\.");

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return mdEscape((node.textContent ?? "").replace(/\u00a0/g, " "));
  if (!(node instanceof HTMLElement)) return "";
  const kids = () => Array.from(node.childNodes).map(inline).join("");
  switch (node.tagName) {
    case "B": case "STRONG": { const t = kids(); return t.trim() ? `**${t}**` : t; }
    case "I": case "EM": { const t = kids(); return t.trim() ? `*${t}*` : t; }
    case "BR": return "  \n";
    case "A": {
      const href = node.getAttribute("href") ?? "";
      const t = kids() || mdEscape(href);
      return /^(https?:|mailto:)/i.test(href) ? `[${t}](${href.replace(/[()\s]/g, encodeURIComponent)})` : t;
    }
    default: return kids();
  }
}

function block(node: Node, out: string[]) {
  if (node.nodeType === Node.TEXT_NODE) { const t = inline(node); if (t.trim()) out.push(t); return; }
  if (!(node instanceof HTMLElement)) return;
  switch (node.tagName) {
    case "UL": case "OL": {
      const items = Array.from(node.children).filter((c) => c.tagName === "LI");
      out.push(items.map((li, i) => `${node.tagName === "OL" ? `${i + 1}.` : "-"} ${inline(li).trim()}`).join("\n"));
      return;
    }
    case "BLOCKQUOTE": {
      const inner: string[] = [];
      node.childNodes.forEach((c) => block(c, inner));
      out.push(inner.join("\n\n").split("\n").map((l) => `> ${l}`).join("\n"));
      return;
    }
    case "DIV": case "P": case "H1": case "H2": case "H3": {
      const hasBlocks = Array.from(node.children).some((c) => ["UL", "OL", "BLOCKQUOTE", "DIV", "P"].includes(c.tagName));
      if (hasBlocks) { node.childNodes.forEach((c) => block(c, out)); return; }
      const t = inline(node);
      out.push(t.trim() ? t : "");
      return;
    }
    default: { const t = inline(node); if (t.trim()) out.push(t); }
  }
}

/** Convert the editor's content to Markdown. Only the formatting the toolbar offers survives. */
export function editorToMarkdown(root: HTMLElement): string {
  const out: string[] = [];
  root.childNodes.forEach((c) => block(c, out));
  return out.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Plain text of the editor (for plain-text mode switches and empty checks). */
export function editorText(root: HTMLElement): string {
  // Walked by hand (not innerText) so line breaks are the same in every browser and in tests.
  const BLOCK = new Set(["DIV", "P", "LI", "BLOCKQUOTE", "UL", "OL", "H1", "H2", "H3"]);
  let out = "";
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { out += (n.textContent ?? "").replace(/\u00a0/g, " "); return; }
    if (!(n instanceof HTMLElement)) return;
    if (n.tagName === "BR") { out += "\n"; return; }
    const block = BLOCK.has(n.tagName);
    if (block && out && !out.endsWith("\n")) out += "\n";
    if (n.tagName === "LI") out += "- ";
    n.childNodes.forEach(walk);
    if (block && !out.endsWith("\n")) out += "\n";
  };
  root.childNodes.forEach(walk);
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** Quick check before sending: attachments mentioned but none attached. */
export function mentionsAttachment(text: string): boolean {
  return /\b(attach(ed|ment)?s?|anexo|anexa|anexado|em anexo|segue em anexo|pi[eè]ce jointe|adjunto)\b/i.test(text);
}

// ---- Markdown → editor (reopening drafts) ----
// Drafts are saved as the Markdown this app sends (Cypht stores drafts as text). This reads back the same
// subset: bold, italic, links (http/https/mailto), bullet and numbered lists, quotes and line breaks, with
// backslash escapes. Text nodes only; nothing is parsed as HTML. A single newline is kept as a line break,
// so plain-text drafts from Cypht's own compose keep their lines.

function inlineNodes(text: string, doc: Document): Node[] {
  const out: Node[] = [];
  let buf = "";
  const flush = () => { if (buf) { out.push(doc.createTextNode(buf)); buf = ""; } };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length && /[\\`*_[\]#+\-!<>|~.()]/.test(text[i + 1]!)) { buf += text[i + 1]; i += 2; continue; }
    if (ch === "\n") { flush(); out.push(doc.createElement("br")); i++; continue; }
    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) { flush(); const b = doc.createElement("b"); b.append(...inlineNodes(text.slice(i + 2, end), doc)); out.push(b); i = end + 2; continue; }
    }
    if (ch === "*" && text[i + 1] !== " ") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1 && text[end - 1] !== "\\") { flush(); const e = doc.createElement("i"); e.append(...inlineNodes(text.slice(i + 1, end), doc)); out.push(e); i = end + 1; continue; }
    }
    if (ch === "[") {
      const m = /^\[((?:\\.|[^\]\\])*)\]\(([^()\s]+)\)/.exec(text.slice(i));
      if (m && /^(https?:|mailto:)/i.test(m[2]!)) {
        flush();
        const a = doc.createElement("a");
        let href = m[2]!; try { href = decodeURIComponent(href); } catch { /* keep as is */ }
        a.setAttribute("href", href.replace(/[\s()]/g, encodeURIComponent));
        a.append(...inlineNodes(m[1]!, doc));
        out.push(a); i += m[0].length; continue;
      }
    }
    buf += ch; i++;
  }
  flush();
  return out;
}

/** Fill an element with editor content from this app's Markdown (or plain text). */
export function markdownToEditor(md: string, el: HTMLElement, doc: Document = document) {
  const blocks = md.replace(/\r\n?/g, "\n").replace(/ {2}\n/g, "\n").split(/\n{2,}/);
  const para = (t: string) => { const d = doc.createElement("div"); const kids = inlineNodes(t, doc); if (kids.length) d.append(...kids); else d.append(doc.createElement("br")); return d; };
  const build = (list: string[], into: Node) => {
    for (const b of list) {
      const lines = b.split("\n");
      if (lines.every((l) => /^>( |$)/.test(l))) {
        const q = doc.createElement("blockquote");
        build(lines.map((l) => l.replace(/^> ?/, "")).join("\n").split(/\n{2,}/), q);
        into.appendChild(q);
      } else if (lines.every((l) => /^- /.test(l)) || lines.every((l) => /^\d+\. /.test(l))) {
        const list = doc.createElement(/^- /.test(lines[0]!) ? "ul" : "ol");
        for (const l of lines) { const li = doc.createElement("li"); li.append(...inlineNodes(l.replace(/^(- |\d+\. )/, ""), doc)); list.append(li); }
        into.appendChild(list);
      } else {
        into.appendChild(para(b));
      }
    }
  };
  el.replaceChildren();
  build(blocks, el);
  if (!el.childNodes.length) el.append(para(""));
}
