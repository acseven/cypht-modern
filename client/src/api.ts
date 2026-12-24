import { type Identity, parseIdentities } from "./compose";
import type { FolderRow, FolderRole, About, MoveAction, MoveResult, SearchQuery, Settings, SettingsPatch, Account, AccountColor, AccountStyle, ConnectionTest, ServerCheck, ListMessage, ListPage, ListPath, Message } from "./types";
import { ACCOUNT_COLORS } from "./look";
import { DEFAULT_KEYS, type ShortcutMap } from "./keyboard";
import { FIELDS, type Highlight } from "./highlights";

export const API_VERSION = 1;

export type ApiErrorCode = "logged_out" | "forbidden" | "bad_request" | "not_found" | "network" | "server" | "contract" | "too_large";

export type SaveResult = { ok: true } | { ok: false; error: "wrong_password" | "locked" | "storage" | "conflict" | "recover" };

export class ApiError extends Error {
  constructor(public readonly code: ApiErrorCode, public readonly detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ApiError";
  }
}

export type IdentityFields = { name: string; address: string; replyto: string; account: string; smtp: string; remark: string };
export type FlagAction = "read" | "unread" | "flag" | "unflag";

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** The CSRF key Cypht printed into the page. It never goes in a URL. */
export function readPageKey(doc: Document = document): string {
  const key = doc.querySelector<HTMLMetaElement>('meta[name="hm-page-key"]')?.content ?? "";
  if (!/^[0-9a-f]{16,128}$/.test(key)) throw new ApiError("logged_out", "no page key");
  return key;
}

/** Turn Cypht's AJAX envelope into data or a typed error. */
export function unwrap(envelope: unknown): Record<string, unknown> {
  if (!envelope || typeof envelope !== "object") throw new ApiError("contract", "not an object");
  const e = envelope as Record<string, unknown>;
  if (typeof e.modern === "string") {
    let inner: unknown;
    try { inner = JSON.parse(e.modern); } catch { throw new ApiError("contract", "bad inner json"); }
    if (!inner || typeof inner !== "object") throw new ApiError("contract", "inner not an object");
    const d = inner as Record<string, unknown>;
    if (d.v !== API_VERSION) throw new ApiError("contract", `version ${String(d.v)}`);
    if (d.error === "not_found") throw new ApiError("not_found");
    if (typeof d.error === "string") throw new ApiError("server", d.error);
    return d;
  }
  if (e.status === "modern_forbidden") throw new ApiError("forbidden");
  if (e.status === "modern_bad_request") throw new ApiError("bad_request");
  if (e.router_login_state !== true) throw new ApiError("logged_out");
  throw new ApiError("contract", "no payload");
}

export function createClient(opts: { key: string; fetcher?: Fetcher; base?: string }) {
  const fetcher: Fetcher = opts.fetcher ?? ((i, init) => fetch(i, init));
  const base = opts.base ?? "";

  async function call(page: string, data: Record<string, string> | FormData = {}): Promise<Record<string, unknown>> {
    let body: URLSearchParams | FormData;
    const headers: Record<string, string> = { "X-Requested-With": "xmlhttprequest" };
    if (data instanceof FormData) { data.set("hm_page_key", opts.key); body = data; }
    else { body = new URLSearchParams({ ...data, hm_page_key: opts.key }); headers["Content-Type"] = "application/x-www-form-urlencoded"; }
    let res: Response;
    try {
      res = await fetcher(`${base}?page=${encodeURIComponent(page)}`, {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        headers,
        body,
      });
    } catch (err) {
      throw new ApiError("network", err instanceof Error ? err.message : undefined);
    }
    if (!res.ok) throw new ApiError("server", `HTTP ${res.status}`);
    let json: unknown;
    try { json = await res.json(); } catch { throw new ApiError("logged_out", "non-JSON response"); }
    return unwrap(json);
  }

  /** A binary response (attachment download). JSON back means it was refused or not found. */
  async function download(page: string, data: Record<string, string>): Promise<Blob> {
    let res: Response;
    try {
      res = await fetcher(`${base}?page=${encodeURIComponent(page)}`, {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "X-Requested-With": "xmlhttprequest", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ...data, hm_page_key: opts.key }),
      });
    } catch (err) { throw new ApiError("network", err instanceof Error ? err.message : undefined); }
    if (!res.ok) throw new ApiError("server", `HTTP ${res.status}`);
    if ((res.headers.get("content-type") ?? "").startsWith("application/octet-stream")) return res.blob();
    let json: unknown;
    try { json = await res.json(); } catch { throw new ApiError("logged_out", "non-JSON response"); }
    unwrap(json);
    throw new ApiError("not_found");
  }

  // A move must wait for read/flag requests already on their way: on a slow server the copy
  // would happen before the "read" request arrived and the copy would be unread.
  let flagging: Promise<unknown> = Promise.resolve();

  /** ajax_modern_save: a save, or a load of the saved settings. */
  async function saveCall(data: Record<string, string>): Promise<SaveResult> {
    let d: Record<string, unknown>;
    try { d = await call("ajax_modern_save", data); }
    catch (err) {
      // unwrap() turns {ok:false,error} into ApiError("server", error); the allow-list below maps it back.
      if (err instanceof ApiError && err.code === "server" && err.detail) d = { ok: false, error: err.detail };
      else throw err;
    }
    if (d.ok === true) return { ok: true };
    const e = d.error;
    return { ok: false, error: e === "wrong_password" || e === "locked" || e === "conflict" || e === "recover" ? e : "storage" };
  }

  return {
    /** The account list; `.unsaved` carries the server's "settings not saved" flag, read with every refresh.
     *  `{ names: true }` reads skeleton accounts, `{ id }` reads one account's folders; no opts reads everything (old clients). */
    async accounts(opts: { names?: boolean; id?: string } = {}): Promise<Account[] & { unsaved?: boolean }> {
      const data: Record<string, string> = {};
      if (opts.names) data.modern_action = "names";
      else if (opts.id) data.imap_server_id = opts.id;
      const d = await call("ajax_modern_accounts", data);
      if (!Array.isArray(d.accounts)) throw new ApiError("contract", "accounts");
      return Object.assign([...(d.accounts as Account[])], { unsaved: d.unsaved === true });
    },
    /** Save now: write the session's settings with the user's password. `force` keeps this tab's settings over a newer saved row. */
    save: (password: string, force = false) => saveCall(force ? { modern_pass: password, modern_force: "1" } : { modern_pass: password }),
    /** Replace the session's settings with the saved ones. Nothing is written to storage. */
    loadSaved: (password: string) => saveCall({ modern_pass: password, modern_load: "1" }),
    /** One page of a list. Pass the previous page's nextCursor to continue. */
    async list(path: ListPath, opts: { cursor?: string | null; limit?: number } = {}): Promise<ListPage> {
      const data: Record<string, string> = { list_path: path, modern_limit: String(opts.limit ?? 50) };
      if (opts.cursor) data.modern_cursor = opts.cursor;
      const d = await call("ajax_modern_list", data);
      if (!Array.isArray(d.messages)) throw new ApiError("contract", "messages");
      return {
        messages: hideInternalTags(d.messages as ListMessage[]),
        nextCursor: typeof d.next_cursor === "string" ? d.next_cursor : null,
        total: typeof d.total === "number" ? d.total : 0,
        unavailable: Array.isArray(d.unavailable) ? (d.unavailable as string[]) : [],
      };
    },
    /** Fetches without marking read (Cypht read-only mode). Use flag(..., "read") to mark. */
    async message(m: Pick<ListMessage, "uid" | "account" | "folder">): Promise<Message> {
      const d = await call("ajax_modern_message", { imap_msg_uid: m.uid, imap_server_id: m.account, folder: m.folder, imap_prefetch: "1" });
      if (!d.message || typeof d.message !== "object") throw new ApiError("contract", "message");
      return d.message as Message;
    },
    /** One attachment's bytes (always served as a download, never rendered by the server). */
    async downloadPart(m: Pick<ListMessage, "uid" | "account" | "folder">, part: string): Promise<Blob> {
      return download("ajax_modern_part", { imap_server_id: m.account, folder: m.folder, imap_msg_uid: m.uid, modern_part: part, modern_mode: "download" });
    },
    /** An image attachment as a data: URL, or null if it isn't a plain raster image. */
    async previewPart(m: Pick<ListMessage, "uid" | "account" | "folder">, part: string): Promise<string | null> {
      try {
        const d = await call("ajax_modern_part", { imap_server_id: m.account, folder: m.folder, imap_msg_uid: m.uid, modern_part: part, modern_mode: "preview" });
        return typeof d.data === "string" && /^data:image\/(png|jpeg|gif|webp);base64,/.test(d.data) ? d.data : null;
      } catch (e) { if (e instanceof ApiError && e.code === "server") return null; throw e; }
    },
    /** Copy a message's attachments into the composer's uploads (forward, reopened drafts). */
    async reattach(m: Pick<ListMessage, "uid" | "account" | "folder">, parts: string[]): Promise<{ part: string; ok: boolean; name?: string; size?: number }[]> {
      const d = await call("ajax_modern_reattach", { imap_server_id: m.account, folder: m.folder, imap_msg_uid: m.uid, modern_parts: parts.join(",") });
      return Array.isArray(d.files) ? (d.files as { part: string; ok: boolean; name?: string; size?: number }[]).filter((f) => f && typeof f.part === "string") : [];
    },
    /** Contact suggestions from Cypht's address books (local, CardDAV, LDAP… whatever is enabled). */
    async contacts(q: string): Promise<{ name: string; email: string }[]> {
      if (q.trim().length < 2) return [];
      const d = await call("ajax_modern_contacts", { modern_query: q.slice(0, 100) });
      return Array.isArray(d.contacts) ? (d.contacts as { name?: unknown; email?: unknown }[])
        .filter((x) => typeof x?.email === "string").map((x) => ({ name: typeof x.name === "string" ? x.name : "", email: x.email as string })) : [];
    },
    /** Your replies to these Message-IDs, from every account's Sent folder. */
    async related(messageIds: string[]): Promise<ListMessage[]> {
      const ids = messageIds.filter((x) => /^<[^<>\s"\\]{1,900}>$/.test(x)).slice(0, 20);
      if (!ids.length) return [];
      const d = await call("ajax_modern_related", { modern_ids: ids.join(" ") });
      return Array.isArray(d.messages) ? hideInternalTags(d.messages as ListMessage[]) : [];
    },
    /** Remote images of a message, fetched by the server. Only data: images of raster types are kept. */
    async images(m: Pick<ListMessage, "uid" | "account" | "folder">): Promise<Map<number, string>> {
      const d = await call("ajax_modern_images", { imap_msg_uid: m.uid, imap_server_id: m.account, folder: m.folder, imap_prefetch: "1" });
      const out = new Map<number, string>();
      if (!Array.isArray(d.images)) throw new ApiError("contract", "images");
      for (const im of d.images as { i?: unknown; ok?: unknown; src?: unknown }[]) {
        if (im.ok === true && typeof im.i === "number" && typeof im.src === "string" && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(im.src)) {
          out.set(im.i, im.src);
        }
      }
      return out;
    },
    /** Read settings, optionally changing some first. */
    async settings(patch?: SettingsPatch): Promise<Settings> {
      const d = await call("ajax_modern_settings", patch ? { modern_settings: JSON.stringify(patch) } : {});
      const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      const saved = Array.isArray(d.saved_searches) ? (d.saved_searches as { name?: unknown; q?: unknown }[])
        .filter((x) => typeof x?.name === "string" && typeof x?.q === "string").map((x) => ({ name: x.name as string, q: x.q as string })) : [];
      return { account_order: strs(d.account_order), favorites: strs(d.favorites), image_senders: strs(d.image_senders), saved_searches: saved, account_style: parseStyles(d.account_style), only_subscribed_folders: d.only_subscribed_folders === true, shortcuts: parseShortcuts(d.shortcuts), highlights: parseHighlights(d.highlights), unsaved: d.unsaved === true };
    },
    /** Move, copy, trash, archive or permanently delete up to 100 messages. Waits for flag requests in flight. */
    async move(action: MoveAction, items: Pick<ListMessage, "uid" | "account" | "folder">[], dest?: { account: string; folder: string }): Promise<MoveResult[]> {
      await flagging;
      const data: Record<string, string> = { modern_action: action, modern_items: items.map(itemRef).join(",") };
      if (dest) data.modern_dest = `${dest.account}:${dest.folder}`;
      const d = await call("ajax_modern_move", data);
      if (!Array.isArray(d.results)) throw new ApiError("contract", "move");
      return (d.results as MoveResult[]).filter((r) => r && typeof r.from === "string" && typeof r.ok === "boolean");
    },
    async identities(): Promise<Identity[]> {
      const d = await call("ajax_modern_identities");
      if (!Array.isArray(d.identities)) throw new ApiError("contract", "identities");
      return parseIdentities(d.identities);
    },
    /** Identities, which format Cypht stores signatures in now (its outgoing mail setting), and the SMTP servers to send through. */
    async identitiesWithFormat(): Promise<{ identities: Identity[]; format: "html" | "text"; smtp: { id: string; name: string }[] }> {
      const d = await call("ajax_modern_identities");
      if (!Array.isArray(d.identities)) throw new ApiError("contract", "identities");
      const smtp = (Array.isArray(d.smtp_servers) ? d.smtp_servers : []).filter((s): s is { id: string; name: string } => typeof s?.id === "string")
        .map((s) => ({ id: s.id, name: typeof s.name === "string" ? s.name : s.id }));
      return { identities: parseIdentities(d.identities), format: d.signature_format === "html" ? "html" : "text", smtp };
    },
    /** Create or edit an identity (Cypht profile). Throws ApiError with message duplicate or locked, or not_found. */
    async saveIdentity(f: IdentityFields, profileId?: string): Promise<Identity | null> {
      const data: Record<string, string> = { modern_action: profileId ? "edit" : "create", modern_name: f.name, modern_address: f.address,
        modern_replyto: f.replyto, imap_server_id: f.account, modern_smtp: f.smtp, modern_remark: f.remark };
      if (profileId) data.modern_profile = profileId;
      const d = await call("ajax_modern_identity", data);
      return parseIdentities([{ id: "x", ...(d.identity as object) }])[0] ?? null;
    },
    async identityAction(action: "delete" | "default", profileId: string): Promise<void> {
      await call("ajax_modern_identity", { modern_action: action, modern_profile: profileId });
    },
    /** Save one identity's signature in Cypht's own format. Returns the stored signature's safe views. */
    async saveSignature(profileId: string, format: "html" | "text", sig: string): Promise<{ sig_kind: "html" | "text"; sig_html: string; sig_text: string }> {
      const d = await call("ajax_modern_signature", { modern_profile: profileId, modern_format: format, modern_sig: sig });
      if (d.ok !== true) throw new ApiError("contract", "signature");
      return { sig_kind: d.sig_kind === "html" ? "html" : "text", sig_html: typeof d.sig_html === "string" ? d.sig_html : "", sig_text: typeof d.sig_text === "string" ? d.sig_text : "" };
    },
    /** Send through Cypht's own pipeline (MIME, Sent copy, answered flag). */
    async send(p: SendInput): Promise<SendResult> {
      const data: Record<string, string> = {
        smtp_send: "1", compose_smtp_id: p.identity, compose_to: p.to, compose_cc: p.cc, compose_bcc: p.bcc,
        compose_subject: p.subject, compose_body: p.body, modern_format: p.format, draft_id: String(p.draftId ?? 0),
        post_archive: "0", next_email_post: "", send_uploaded_files: JSON.stringify(p.attachments),
      };
      if (p.inReplyTo) data.compose_in_reply_to = p.inReplyTo;
      if (p.replyTo) { data.compose_msg_path = `imap_${p.replyTo.account}_${p.replyTo.folder}`; data.compose_msg_uid = p.replyTo.uid; }
      return sendResult(await call("ajax_modern_send", data));
    },
    async saveDraft(p: SendInput): Promise<SendResult> {
      const data: Record<string, string> = {
        draft_smtp: p.identity, draft_to: p.to, draft_cc: p.cc, draft_bcc: p.bcc, draft_subject: p.subject, draft_body: p.body,
        modern_format: p.format, draft_id: String(p.draftId ?? 0), uploaded_files: JSON.stringify(p.attachments),
      };
      if (p.schedule) { data.schedule = p.schedule; data.draft_id = "0"; }   // never replace a draft by uid inside Scheduled
      // Not sent with drafts: Cypht writes a draft's In-Reply-To into its Reply-To header (see upstream/README.md F9),
      // which would point replies to a message id. The composer keeps it and sends it with the message.
      return sendResult(await call("ajax_modern_draft", data));
    },
    async attach(file: File): Promise<{ name: string; size: number }> {
      const f = new FormData();
      f.set("modern_file", file, file.name);
      const d = await call("ajax_modern_attach", f);
      if (d.ok !== true || typeof d.name !== "string") throw new ApiError(d.error === "too_large" ? "too_large" : "server", String(d.error ?? ""));
      return { name: d.name, size: typeof d.size === "number" ? d.size : file.size };
    },
    async removeAttachment(name: string): Promise<boolean> {
      const d = await call("ajax_modern_attach", { modern_remove: name });
      return d.ok === true;
    },
    async search(q: SearchQuery, scope: "inboxes" | "everywhere" | "folder", folder?: { account: string; folder: string }): Promise<{ messages: ListMessage[]; truncated: boolean; unavailable: string[] }> {
      const data: Record<string, string> = { modern_query: JSON.stringify(q), modern_scope: scope };
      if (scope === "folder" && folder) { data.imap_server_id = folder.account; data.folder = folder.folder; }
      const d = await call("ajax_modern_search", data);
      if (!Array.isArray(d.messages)) throw new ApiError("contract", "search");
      return { messages: hideInternalTags(d.messages as ListMessage[]), truncated: d.truncated === true, unavailable: Array.isArray(d.unavailable) ? d.unavailable as string[] : [] };
    },
    /** Preview lines for messages the list didn't carry (preview null). Reply: uid → text; missing uids mean none. */
    async previews(account: string, folder: string, uids: string[]): Promise<Record<string, string>> {
      const d = await call("ajax_modern_previews", { imap_server_id: account, folder, modern_uids: uids.slice(0, 50).join(",") });
      const out: Record<string, string> = {};
      if (d.previews && typeof d.previews === "object" && !Array.isArray(d.previews)) {
        for (const [uid, text] of Object.entries(d.previews as Record<string, unknown>)) if (typeof text === "string") out[uid] = text;
      }
      return out;
    },
    async tag(items: Pick<ListMessage, "uid" | "account" | "folder">[], action: "add" | "remove", tag: string): Promise<MoveResult[]> {
      const d = await call("ajax_modern_tag", { modern_items: items.map(itemRef).join(","), modern_action: action, modern_tag: tag });
      if (!Array.isArray(d.results)) throw new ApiError("contract", "tag");
      return d.results as MoveResult[];
    },
    async folder(account: string, action: "create" | "rename" | "delete" | "special" | "unspecial" | "detect" | "subscribe" | "unsubscribe",
      o: { folder?: string; name?: string; parent?: string | null; role?: "sent" | "draft" | "trash" | "archive" | "junk" } = {}): Promise<{ ok: boolean; folder?: string; error?: string; special?: Partial<Record<FolderRole, string>> }> {
      const data: Record<string, string> = { imap_server_id: account, modern_action: action };
      if (o.folder) data.folder = o.folder;
      if (o.name !== undefined) data.modern_name = o.name;
      if (o.parent !== undefined) data.modern_parent = o.parent ?? "";
      if (o.role) data.modern_role = o.role;
      const d = await call("ajax_modern_folder", data);
      return { ok: d.ok === true, ...(typeof d.folder === "string" ? { folder: d.folder } : {}), ...(typeof d.error === "string" ? { error: d.error } : {}),
        ...(d.special && typeof d.special === "object" ? { special: d.special as Partial<Record<FolderRole, string>> } : {}) };
    },
    /** Every folder of one account, with subscription and role (Settings, Folders). */
    async folders(account: string): Promise<FolderRow[]> {
      const d = await call("ajax_modern_folders", { imap_server_id: account });
      if (d.ok !== true || !Array.isArray(d.folders)) throw new ApiError("contract", "folders");
      return (d.folders as FolderRow[]).filter((f) => typeof f?.hex === "string" && typeof f.name === "string");
    },
    async about(): Promise<About> {
      const d = await call("ajax_modern_about");
      if (typeof d.module !== "string") throw new ApiError("contract", "about");
      const u = d.update as { version?: unknown; url?: unknown } | null;
      // Only GitHub release pages are ever linked.
      const update = u && typeof u.version === "string" && typeof u.url === "string" && u.url.startsWith("https://github.com/cypht-org/cypht/releases/tag/")
        ? { version: u.version, url: u.url } : null;
      return { cypht: typeof d.cypht === "string" ? d.cypht : null, module: d.module, update, update_check: d.update_check === true, user: typeof d.user === "string" ? d.user : "",
        pages: Array.isArray(d.pages) ? d.pages.filter((x): x is string => typeof x === "string" && /^[a-z_]{1,40}$/.test(x)) : [] };
    },
    /** Sign in to one account's IMAP server and the SMTP server its identities use, with the saved settings. */
    async test(account: string): Promise<ConnectionTest> {
      const d = await call("ajax_modern_test", { imap_server_id: account });
      if (typeof d.error === "string") throw new ApiError("server", d.error);
      const check = (v: unknown): ServerCheck | null => {
        if (!v || typeof v !== "object") return null;
        const c = v as Record<string, unknown>, sv = c.server as Record<string, unknown> | null;
        return {
          ok: c.ok === true, ms: typeof c.ms === "number" ? c.ms : 0, error: c.error === "auth" || c.error === "connect" ? c.error : null,
          server: sv && typeof sv === "object" ? { host: String(sv.host ?? ""), port: typeof sv.port === "number" ? sv.port : null, tls: sv.tls === true, user: String(sv.user ?? ""), oauth: sv.oauth === true } : null,
        };
      };
      const imap = check(d.imap);
      if (!imap) throw new ApiError("contract", "test");
      return { account, imap, smtp: check(d.smtp) };
    },
    /** Let Cypht send scheduled messages that are due. Returns how many are still waiting. */
    async sendScheduled(): Promise<number> {
      const d = await call("ajax_modern_scheduled");
      return typeof d.pending === "number" ? d.pending : 0;
    },
    /** Block sender or domain with Cypht's Sieve block list. "status" changes nothing; block/unblock never toggle by accident. */
    async block(m: Pick<ListMessage, "uid" | "account" | "folder">, action: "status" | "block" | "unblock", scope: "sender" | "domain"): Promise<{ sender: string; target: string; blocked: boolean; changed: boolean }> {
      const d = await call("ajax_modern_block", { imap_server_id: m.account, folder: m.folder, imap_msg_uid: m.uid, modern_action: action, scope });
      if (typeof d.target !== "string") throw new ApiError("contract", "block");
      return { sender: String(d.sender ?? ""), target: d.target, blocked: d.blocked === true, changed: d.changed === true };
    },
    /** Snooze until a UTC time (YYYYMMDDHHMM), into the account's Snoozed folder. Waits for flag requests in flight. */
    async snooze(items: Pick<ListMessage, "uid" | "account" | "folder">[], until: string): Promise<MoveResult[]> {
      await flagging;
      const d = await call("ajax_modern_snooze", { modern_action: "snooze", modern_items: items.map(itemRef).join(","), modern_until: until });
      return Array.isArray(d.results) ? (d.results as MoveResult[]) : [];
    },
    /** Move due snoozed mail back to the Inbox (or these messages, now). */
    async wake(items?: Pick<ListMessage, "uid" | "account" | "folder">[]): Promise<{ woken: number; snoozed: { id: string; until: string }[] }> {
      const d = await call("ajax_modern_snooze", items ? { modern_action: "wake", modern_items: items.map(itemRef).join(",") } : { modern_action: "wake" });
      return { woken: typeof d.woken === "number" ? d.woken : 0, snoozed: Array.isArray(d.snoozed) ? (d.snoozed as { id: string; until: string }[]) : [] };
    },
    async flag(m: Pick<ListMessage, "uid" | "account" | "folder">, action: FlagAction): Promise<boolean> {
      const request = call("ajax_modern_flag", { imap_server_id: m.account, folder: m.folder, modern_uids: m.uid, modern_action: action }).then((d) => d.ok === true);
      flagging = Promise.allSettled([flagging, request]);
      return request;
    },
  };
}

export type Client = ReturnType<typeof createClient>;

/** account:hexfolder:uid, the server's name for a message. */
export const itemRef = (m: Pick<ListMessage, "uid" | "account" | "folder">) => `${m.account}:${m.folder}:${m.uid}`;
/** Parse account:hexfolder:uid back. */
export function parseRef(ref: string): { account: string; folder: string; uid: string } | null {
  const m = /^([A-Za-z0-9_-]{1,64}):((?:[0-9a-f]{2})+):(\d{1,20})$/.exec(ref);
  return m ? { account: m[1]!, folder: m[2]!, uid: m[3]! } : null;
}

export type SendInput = {
  identity: string; to: string; cc: string; bcc: string; subject: string; body: string; format: "plain" | "markdown";
  draftId?: number | null; attachments: string[]; inReplyTo?: string | undefined;
  /** Send later: a UTC time (YYYY-MM-DDTHH:MM:00Z). Saved to the account's Scheduled folder by Cypht. */
  schedule?: string | undefined;
  replyTo?: { account: string; folder: string; uid: string } | undefined;
};
export type SendResult = { sent: boolean; draftId: number | null; messages: { type: string; text: string }[] };

function sendResult(d: Record<string, unknown>): SendResult {
  const messages = Array.isArray(d.messages) ? (d.messages as { type?: unknown; text?: unknown }[])
    .filter((m) => typeof m.text === "string").map((m) => ({ type: String(m.type ?? "info"), text: String(m.text) })) : [];
  return { sent: d.sent === true, draftId: typeof d.draft_id === "number" ? d.draft_id : null, messages };
}

/** Account styles from the server, dropping anything that isn't a known colour or a short monogram. */
/** Only known actions with string keys; anything else is dropped. */
export function parseShortcuts(v: unknown): ShortcutMap {
  const out: ShortcutMap = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [a, k] of Object.entries(v)) if (a in DEFAULT_KEYS && typeof k === "string") out[a as keyof ShortcutMap] = k;
  }
  return out;
}
export function parseHighlights(v: unknown): Highlight[] {
  if (!Array.isArray(v)) return [];
  return v.filter((r): r is Highlight => !!r && FIELDS.includes(r.match) && typeof r.value === "string" && (r.style === "bold" || r.style === "tag"))
    .map((r) => ({ match: r.match, value: r.value, style: r.style }));
}
export function parseStyles(v: unknown): Record<string, AccountStyle> {
  const out: Record<string, AccountStyle> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [id, st] of Object.entries(v as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !st || typeof st !== "object") continue;
    const o = st as Record<string, unknown>, one: AccountStyle = {};
    if (typeof o.mono === "string" && /^[\p{L}\p{N}]{1,2}$/u.test(o.mono)) one.mono = o.mono;
    if (typeof o.color === "string" && (ACCOUNT_COLORS as readonly string[]).includes(o.color)) one.color = o.color as AccountColor;
    out[id] = one;
  }
  return out;
}

/** Keywords this app uses internally (the snooze time) aren't tags you'd want to see. */
export function hideInternalTags(rows: ListMessage[]): ListMessage[] {
  for (const r of rows) if (Array.isArray(r.tags)) r.tags = r.tags.filter((t) => !/^\$Snoozed-/i.test(t));
  return rows;
}
