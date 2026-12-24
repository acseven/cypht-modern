import { useEffect, useRef } from "react";
import type { Client } from "./api";
import type { ListMessage } from "./types";

type Opts = {
  client: Client;
  messages: ListMessage[] | null;
  setMessages: (f: (prev: ListMessage[] | null) => ListMessage[] | null) => void;
  enabled: boolean;
};

/**
 * Preview lines the server didn't send with the list (preview === null) arrive afterwards.
 * Rows already fetched come from a cache without a new request. A failed request is silent and its
 * ids are not asked again until the view changes (a view change reloads from null). Never loops:
 * rows are only patched, and every id is marked asked before its request goes out.
 */
export function usePreviews({ client, messages, setMessages, enabled }: Opts) {
  const cache = useRef(new Map<string, string>());   // message id → preview text (missing ones stored as "")
  const asked = useRef(new Set<string>());

  useEffect(() => { if (messages === null) asked.current.clear(); }, [messages]);

  useEffect(() => {
    if (!enabled || !messages) return;
    const need = messages.filter((m) => m.preview === null);
    if (!need.length) return;
    const patch = (texts: Map<string, string>) => setMessages((prev) => prev?.map((m) => (m.preview === null && texts.has(m.id) ? { ...m, preview: texts.get(m.id)! } : m)) ?? prev);
    const have = new Map<string, string>();
    for (const m of need) { const t = cache.current.get(m.id); if (t !== undefined) have.set(m.id, t); }
    if (have.size) patch(have);
    const fresh = need.filter((m) => !cache.current.has(m.id) && !asked.current.has(m.id));
    if (!fresh.length) return;
    // Group by account and folder, 50 uids a request; accounts run in parallel, one account's requests one after the other.
    const groups = new Map<string, ListMessage[]>();
    for (const m of fresh) { asked.current.add(m.id); const k = `${m.account}:${m.folder}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(m); }
    const perAccount = new Map<string, { folder: string; items: ListMessage[] }[]>();
    for (const [k, items] of groups) {
      const account = k.slice(0, k.indexOf(":")), folder = k.slice(k.indexOf(":") + 1);
      const list = perAccount.get(account) ?? perAccount.set(account, []).get(account)!;
      for (let i = 0; i < items.length; i += 50) list.push({ folder, items: items.slice(i, i + 50) });
    }
    for (const [account, chunks] of perAccount) {
      void (async () => {
        for (const { folder, items } of chunks) {
          try {
            const previews = await client.previews(account, folder, items.map((m) => m.uid));
            const texts = new Map<string, string>();
            for (const m of items) { const t = previews[m.uid] ?? ""; cache.current.set(m.id, t); texts.set(m.id, t); }
            patch(texts);
          } catch { /* silent; the ids stay asked, so this view never retries */ }
        }
      })();
    }
  }, [messages, enabled, client, setMessages]);
}
