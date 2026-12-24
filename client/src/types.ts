import type { ShortcutMap } from "./keyboard";
import type { Highlight } from "./highlights";
/** JSON contract v1 of modules/api_json. Keep in sync with functions.php. */
export type Address = { name: string; email: string };

export type Folder = {
  path: string; path_hex: string; name: string; parent: string | null; depth: number;
  /** Where the row sits in the shown tree: `under` = path of the row it is shown under, `level` = depth there. */
  under: string | null; level: number;
  role: "inbox" | "sent" | "drafts" | "trash" | "junk" | "archive" | "flagged" | "all" | null;
  selectable: boolean; unread: number | null; total: number | null;
};

export type Account = {
  id: string; name: string; address: string; type: string; connected: boolean; folders: Folder[];
  /** Names read first: this account's folders are still being read. */
  loading?: boolean;
};

export type ListMessage = {
  /** IMAP keywords (tags); missing on older servers. */
  tags?: string[];
  id: string; account: string; folder: string; uid: string; from: Address; to: Address[];
  subject: string; date: string | null; /** null = the server has no preview line yet; the client asks later. */ preview: string | null;
  size: number; unread: boolean; flagged: boolean;
  answered: boolean; draft: boolean; has_attachment: boolean; important: boolean;
  message_id: string; in_reply_to: string;
};

export type Attachment = { part: string; name: string; mime: string; size: number; inline: boolean };

export type Message = {
  id: string; account: string; folder: string; uid: string; subject: string; from: Address;
  /** The receiving mail server vouches for `from`. */
  sender_verified: boolean;
  to: Address[]; cc: Address[]; reply_to: Address[]; bcc?: Address[]; in_reply_to?: string; date: string | null; message_id: string;
  html: string | null; text: string | null; remote_resources_blocked: number; attachments: Attachment[];
};

export type ListPath = "combined_inbox" | "unread" | "flagged" | "search" | `imap_${string}_${string}`;

export type ListPage = { messages: ListMessage[]; nextCursor: string | null; total: number; unavailable: string[] };

export type About = { cypht: string | null; module: string; update: { version: string; url: string } | null; update_check: boolean; user: string; pages: string[] };

export type AccountStyle = { mono?: string; color?: AccountColor };
export type AccountColor = "blue" | "amber" | "violet" | "green" | "teal" | "rose" | "slate" | "olive";
export type Settings = { account_order: string[]; image_senders: string[]; saved_searches: SavedSearch[]; favorites: string[]; account_style: Record<string, AccountStyle>; only_subscribed_folders: boolean; shortcuts: ShortcutMap; highlights: Highlight[]; unsaved: boolean };
export type SettingsPatch = Partial<Pick<Settings, "account_order" | "image_senders" | "saved_searches" | "favorites" | "account_style" | "only_subscribed_folders" | "shortcuts" | "highlights">>;
export type ServerInfo = { host: string; port: number | null; tls: boolean; user: string; oauth: boolean };
export type ServerCheck = { server: ServerInfo | null; ok: boolean; ms: number; error: "auth" | "connect" | null };
export type ConnectionTest = { account: string; imap: ServerCheck; smtp: ServerCheck | null };

export type MoveAction = "move" | "copy" | "trash" | "archive" | "delete";
/** A message as the server names it: account:hexfolder:uid. */
export type MoveResult = { from: string; ok: boolean; to?: string | null; error?: string | null };

export type SearchQuery = { text?: string; from?: string; to?: string; subject?: string; since?: string; before?: string; unread?: boolean; flagged?: boolean; tag?: string; attachment?: boolean };
export type SavedSearch = { name: string; q: string };

/** A role the server and you can give a folder: output vocabulary ("drafts"), as the lists use it. */
export type FolderRole = "sent" | "drafts" | "trash" | "archive" | "junk";
/** One folder of the Folders screen. */
export type FolderRow = { hex: string; name: string; parent_hex: string | null; delim: string; noselect: boolean; subscribed: boolean; special: FolderRole | null; sieve_used: boolean };
