/** Display helpers. Pure and locale-aware, so they are easy to test. */

export function initials(name: string, fallback = "?"): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  const first = parts[0]!;
  const last = parts.length > 1 ? parts[parts.length - 1]! : "";
  return (first[0]! + (last[0] ?? first[1] ?? "")).toUpperCase();
}

/** Monogram for an account, e.g. "Studio" -> "ST", "Work" -> "WO". */
export function monogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  const w = words[0] ?? "?";
  return w.slice(0, 2).toUpperCase();
}

/** "09:14" today, "Yesterday", weekday this week, otherwise a short date. */
export function listDate(iso: string | null, now: Date = new Date(), locale?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return d.toLocaleDateString(locale, { weekday: "short" });
  return d.toLocaleDateString(locale, { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

export function displayName(a: { name: string; email: string }): string {
  return a.name || a.email || "Unknown sender";
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Wrap sanitised message HTML in a document for a sandboxed srcdoc frame. `invert`: the app turns the whole frame dark,
 *  so pictures are inverted back, once (not again inside one that already is). */
export function messageDocument(html: string, invert = false): string {
  const back = invert ? "img,video,picture,svg{filter:invert(1) hue-rotate(180deg)!important}:is(picture,svg,video) :is(img,video,picture,svg){filter:none!important}" : "";
  return '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">'
    + '<meta name="referrer" content="no-referrer">'
    + '<base target="_blank"><style>html{overflow:hidden}body{margin:0;font:16px/1.6 system-ui,sans-serif;color:#1e1f23;word-wrap:break-word}img{max-width:100%;height:auto}'
    + `${back}</style>`
    + `</head><body>${html}</body></html>`;
}

/** Prepare links inside the rendered message: new tab, no opener, no referrer, real address on hover. */
export function hardenLinks(doc: Document): number {
  let n = 0;
  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href") ?? "";
    if (!/^(https?:|mailto:)/i.test(href)) { a.removeAttribute("href"); continue; }
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
    a.setAttribute("title", href);
    n++;
  }
  return n;
}

/** How long a message stays open before it is marked read. */
export type MarkReadSetting = "immediately" | "delay" | "never";
export const MARK_READ_DELAY_MS = 2000;
