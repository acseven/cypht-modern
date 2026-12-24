import { describe, expect, it, vi } from "vitest";
import { copyTree, folderTree } from "./treecopy";
import type { Account, Folder } from "./types";

const f = (path: string, parent: string | null, selectable = true): Folder => ({ path, path_hex: Array.from(new TextEncoder().encode(path), (b) => b.toString(16).padStart(2, "0")).join(""), name: path.split("/").pop()!, parent, depth: path.split("/").length - 1, under: null, level: 0, role: null, selectable, unread: 0, total: 0 });
const src: Account = { id: "a", name: "Work", address: "p@x", type: "imap", connected: true,
  folders: [f("INBOX", null), f("Projects", null), f("Projects/Phase 3", "Projects"), f("Projects/Phase 3/Minutes", "Projects/Phase 3"), f("Projects/Phase 4", "Projects", false), f("Other", null)] };
const dest: Account = { id: "b", name: "Studio", address: "s@x", type: "imap", connected: true, folders: [] };

describe("copy folder tree", () => {
  it("takes the folder and everything under it, parents first", () => {
    expect(folderTree(src, src.folders[1]!).map((x) => x.path)).toEqual(["Projects", "Projects/Phase 3", "Projects/Phase 3/Minutes", "Projects/Phase 4"]);
  });
  it("creates the folders under their new parents, then copies every page of messages", async () => {
    const client = {
      folder: vi.fn(async (_a: string, _k: string, o: { name?: string; parent?: string }) => ({ ok: true, folder: `new-${o.name}` })),
      list: vi.fn(async (_p: string, o: { cursor?: string | null }) => o.cursor
        ? { messages: [{ id: "2", account: "a", folder: "x", uid: "2" }], nextCursor: null, total: 2, unavailable: [] }
        : { messages: [{ id: "1", account: "a", folder: "x", uid: "1" }], nextCursor: "c2", total: 2, unavailable: [] }),
      move: vi.fn(async (_a: string, items: { uid: string }[], _d?: { account: string; folder: string }) => items.map((m) => ({ from: m.uid, ok: true }))),
    };
    const r = await copyTree(client as never, src, src.folders[1]!, dest);
    expect(client.folder.mock.calls.map((c) => [c[2].name, c[2].parent ?? null])).toEqual([["Projects", null], ["Phase 3", "new-Projects"], ["Minutes", "new-Phase 3"], ["Phase 4", "new-Projects"]]);
    expect(client.list).toHaveBeenCalledTimes(6);   // 3 selectable folders × 2 pages; "Phase 4" can't hold mail
    expect(client.move.mock.calls[0]![2]).toEqual({ account: "b", folder: "new-Projects" });
    expect(r).toEqual({ folders: 4, copied: 6, failed: 0 });
  });
  it("stops before copying any mail if a folder can't be created", async () => {
    const client = { folder: vi.fn(async () => ({ ok: false })), list: vi.fn(), move: vi.fn() };
    await expect(copyTree(client as never, src, src.folders[1]!, dest)).rejects.toThrow(/Couldn't create "Projects" in Studio/);
    expect(client.move).not.toHaveBeenCalled();
  });
});
