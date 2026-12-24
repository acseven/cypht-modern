import type { Client } from "./api";
import type { Account, Folder, ListPath } from "./types";

/** A folder and everything under it, parents first. */
export function folderTree(account: Account, root: Folder): Folder[] {
  const kids = new Map<string, Folder[]>();
  for (const f of account.folders) if (f.parent !== null) kids.set(f.parent, [...(kids.get(f.parent) ?? []), f]);
  const out: Folder[] = [];
  const walk = (f: Folder) => { out.push(f); for (const k of kids.get(f.path) ?? []) walk(k); };
  walk(root);
  return out;
}

export type CopyProgress = { folder: string; copied: number; failed: number };

/**
 * Copy a folder tree to another account: the folders are created first (stopping before any message is
 * copied if one can't be), then every message is copied, a page at a time. Nothing is moved or deleted
 * in the original account.
 */
export async function copyTree(client: Pick<Client, "folder" | "list" | "move">, src: Account, root: Folder, dest: Account,
  onProgress: (p: CopyProgress) => void = () => undefined): Promise<{ folders: number; copied: number; failed: number }> {
  const tree = folderTree(src, root);
  const made = new Map<string, string>();
  for (const f of tree) {
    const parent = f === root ? null : made.get(f.parent ?? "") ?? null;
    const r = await client.folder(dest.id, "create", { name: f.name, ...(parent ? { parent } : {}) });
    if (!r.ok || !r.folder) throw new Error(r.error === "bad_name" ? `"${f.name}" isn't a valid folder name in ${dest.name}.` : `Couldn't create "${f.name}" in ${dest.name}. It may already exist there.`);
    made.set(f.path, r.folder);
  }
  let copied = 0, failed = 0;
  for (const f of tree.filter((x) => x.selectable)) {
    let cursor: string | null = null;
    do {
      const page = await client.list(`imap_${src.id}_${f.path_hex}` as ListPath, { cursor, limit: 100 });
      if (page.messages.length) {
        const res = await client.move("copy", page.messages, { account: dest.id, folder: made.get(f.path)! });
        copied += res.filter((r) => r.ok).length;
        failed += res.filter((r) => !r.ok).length + Math.max(0, page.messages.length - res.length);
      }
      onProgress({ folder: f.name, copied, failed });
      cursor = page.nextCursor;
    } while (cursor);
  }
  return { folders: tree.length, copied, failed };
}
