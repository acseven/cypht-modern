import { useCallback, useEffect, useRef, useState } from "react";
import { type Client, itemRef, parseRef } from "./api";
import type { Conversation } from "./thread";
import type { Account, ListMessage, MoveAction, MoveResult } from "./types";

export type Toast = { id: number; text: string; undo?: () => void; error?: boolean };
export type Dest = { account: string; folder: string };

export const UNDO_MS = 10_000;

const ERRORS: Record<string, string> = {
  no_trash_folder: "has no Trash folder",
  no_archive_folder: "has no Archive folder",
  account_unavailable: "can't be reached right now",
  server_cannot_delete_safely: "can't remove single messages safely, so nothing was removed",
  server_refused: "refused the change",
  copied_but_not_removed: "kept the original after copying",
  not_found: "no longer has the message",
};

export function folderName(accounts: Account[] | null, account: string, hex: string): string {
  const a = accounts?.find((x) => x.id === account);
  const f = a?.folders.find((x) => x.path_hex === hex);
  const name = f ? (f.role === "inbox" ? "Inbox" : f.name) : "folder";
  return a ? `${name} (${a.name})` : name;
}

const plural = (n: number) => (n === 1 ? "1 message" : `${n} messages`);

/** What to say after an action, in the interface's voice: what happened, and what didn't. */
export function summary(action: MoveAction, results: MoveResult[], accounts: Account[] | null, dest?: Dest): string {
  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const where = dest ? folderName(accounts, dest.account, dest.folder) : "";
  const done = ok === 0 ? "" : {
    move: `Moved ${plural(ok)} to ${where}.`,
    copy: `Copied ${plural(ok)} to ${where}.`,
    trash: `Moved ${plural(ok)} to Trash.`,
    archive: `Archived ${plural(ok)}.`,
    delete: `Deleted ${plural(ok)} permanently.`,
  }[action];
  if (!failed.length) return done;
  const first = failed[0]!;
  const acc = accounts?.find((a) => a.id === parseRef(first.from)?.account)?.name ?? "The account";
  const why = ERRORS[first.error ?? ""] ?? "couldn't do this";
  return `${done ? done + " " : ""}${plural(failed.length)} not changed: ${acc} ${why}.`.trim();
}

type Opts = {
  client: Client;
  accounts: Account[] | null;
  setMessages: (f: (prev: ListMessage[] | null) => ListMessage[] | null) => void;
  reload: () => void;
  refreshAccounts: () => void;
  fail: (e: unknown) => string;
};

/** Move, copy, archive, trash and delete with optimistic updates and a 10-second undo. */
export function useActions({ client, accounts, setMessages, reload, refreshAccounts, fail }: Opts) {
  const [toast, setToast] = useState<Toast | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const show = useCallback((t: Omit<Toast, "id">) => {
    clearTimeout(timer.current);
    const next = { ...t, id: ++seq.current };
    setToast(next);
    timer.current = setTimeout(() => setToast((cur) => (cur?.id === next.id ? null : cur)), UNDO_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const run = useCallback(async (action: MoveAction, convs: Conversation[], dest?: Dest) => {
    const items = convs.flatMap((c) => c.members);
    if (!items.length) return;
    const removes = action !== "copy";
    const gone = new Set(items.map((m) => m.id));
    let snapshot: ListMessage[] = [];
    // Put messages back where they were (not re-sorted), keeping anything that arrived meanwhile.
    const restore = (back: ListMessage[]) => setMessages((prev) => {
      if (!prev) return prev;
      const ids = new Set(prev.map((m) => m.id)), backIds = new Set(back.map((m) => m.id));
      const fresh = prev.filter((m) => !snapshot.some((x) => x.id === m.id));
      return [...fresh, ...snapshot.filter((m) => ids.has(m.id) || backIds.has(m.id))];
    });
    if (removes) setMessages((prev) => { snapshot = prev ?? []; return prev?.filter((m) => !gone.has(m.id)) ?? prev; });
    const results: MoveResult[] = [];
    try {
      for (let i = 0; i < items.length; i += 100) {
        results.push(...await client.move(action, items.slice(i, i + 100), dest));
      }
    } catch (e) {
      if (removes) restore(items);
      show({ text: fail(e), error: true });
      return;
    }
    const failedRefs = new Set(results.filter((r) => !r.ok).map((r) => r.from));
    const back = items.filter((m) => failedRefs.has(itemRef(m)));
    if (removes && back.length) restore(back);
    refreshAccounts();

    const movedBack = results.filter((r) => r.ok && r.to);
    const canUndo = action !== "delete" && movedBack.length > 0;
    const undo = canUndo ? () => {
      setToast(null);
      // Put each message back where it came from: one request per original folder.
      const byOrigin = new Map<string, { dest: Dest; refs: string[] }>();
      for (const r of movedBack) {
        const o = parseRef(r.from); const t = parseRef(r.to!);
        if (!o || !t) continue;
        const k = `${o.account}:${o.folder}`;
        (byOrigin.get(k) ?? byOrigin.set(k, { dest: { account: o.account, folder: o.folder }, refs: [] }).get(k)!).refs.push(r.to!);
      }
      const verb = action === "copy" ? "delete" : "move";
      Promise.all([...byOrigin.values()].map(({ dest: d, refs }) => client.move(verb, refs.map((x) => parseRef(x)!), verb === "move" ? d : undefined)))
        .then((all) => {
          const bad = all.flat().filter((r) => !r.ok).length;
          show({ text: bad ? `Undo couldn't restore ${plural(bad)}.` : action === "copy" ? "Copy undone." : "Undone.", error: bad > 0 });
          reload(); refreshAccounts();
        })
        .catch((e) => show({ text: fail(e), error: true }));
    } : undefined;
    show({ text: summary(action, results, accounts, dest), ...(undo ? { undo } : {}), error: back.length > 0 });
  }, [client, accounts, setMessages, reload, refreshAccounts, fail, show]);

  return { run, toast, dismiss: () => setToast(null), show };
}
