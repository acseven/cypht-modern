import type { ListMessage } from "./types";

/** One row in the list: a single message or a conversation. */
export type Conversation = {
  /** Stable while replies arrive: the id of the oldest message in the conversation. */
  key: string;
  latest: ListMessage;
  /** Oldest first. */
  members: ListMessage[];
  unread: boolean;
  flagged: boolean;
};

const ts = (m: ListMessage) => m.date ?? "";

function conv(members: ListMessage[]): Conversation {
  const sorted = [...members].sort((a, b) => (ts(a) < ts(b) ? -1 : ts(a) > ts(b) ? 1 : 0));
  return {
    key: sorted[0]!.id,
    latest: sorted[sorted.length - 1]!,
    members: sorted,
    unread: sorted.some((m) => m.unread),
    flagged: sorted.some((m) => m.flagged),
  };
}

/** Every message on its own (conversations turned off). */
export const singles = (messages: ListMessage[]): Conversation[] => messages.map((m) => conv([m]));

/**
 * Group by reply headers only: a message joins the conversation of the message its
 * In-Reply-To names, when that message is in the list. Never by subject: "Invoice" mail stays apart.
 * Conversations keep the server's order: each sits where its first-listed (newest) message was.
 */
export function groupConversations(messages: ListMessage[]): Conversation[] {
  const byMsgId = new Map<string, number>();
  messages.forEach((m, i) => { if (m.message_id) byMsgId.set(m.message_id.trim(), i); });
  const parent = messages.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  messages.forEach((m, i) => {
    const ids = (m.in_reply_to ?? "").match(/<[^<>\s]+>/g) ?? [];
    for (const id of ids) {
      const j = byMsgId.get(id);
      if (j !== undefined && j !== i) parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, ListMessage[]>();   // insertion order = first appearance
  messages.forEach((m, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(m); });
  return [...groups.values()].map(conv);
}
