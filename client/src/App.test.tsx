import type { Identity } from "./compose";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { ApiError, type Client } from "./api";
import type { Account, FolderRow, ListMessage, Message } from "./types";

afterEach(() => { cleanup(); localStorage.clear(); delete document.documentElement.dataset.theme; delete document.documentElement.dataset.size; history.replaceState(null, "", "/"); });

const acct = (id: string, name: string): Account => ({
  id, name, address: `${id}@lab.test`, type: "imap", connected: true,
  folders: [{ path: "INBOX", path_hex: "494e424f58", name: "INBOX", parent: null, depth: 0, under: null, level: 0, role: "inbox", selectable: true, unread: 1, total: 2 },
    { path: "Invoices", path_hex: "496e766f69636573", name: "Invoices", parent: null, depth: 0, under: null, level: 0, role: null, selectable: true, unread: 0, total: 0 },
    { path: "Trash", path_hex: "5472617368", name: "Trash", parent: null, depth: 0, under: null, level: 0, role: "trash", selectable: true, unread: 0, total: 0 }],
});
/** An account with a deeper tree: two levels under Projects, an unselectable folder with a child. */
const treeAcct = (): Account => {
  const a = acct("work", "Work");
  a.folders.push(
    { path: "Projects", path_hex: "50726f6a65637473", name: "Projects", parent: null, depth: 0, under: null, level: 0, role: null, selectable: true, unread: 0, total: 0 },
    { path: "Projects/2027", path_hex: "50726f6a656374732f32303237", name: "2027", parent: "Projects", depth: 1, under: "Projects", level: 1, role: null, selectable: true, unread: 2, total: 4 },
    { path: "Projects/2027/Notes", path_hex: "50726f6a656374732f323032372f4e6f746573", name: "Notes", parent: "Projects/2027", depth: 2, under: "Projects/2027", level: 2, role: null, selectable: true, unread: 0, total: 0 },
    { path: "Server", path_hex: "536572766572", name: "Server", parent: null, depth: 0, under: null, level: 0, role: null, selectable: false, unread: 3, total: 5 },
    { path: "Server/Cache", path_hex: "5365727665722f4361636865", name: "Cache", parent: "Server", depth: 1, under: "Server", level: 1, role: null, selectable: true, unread: 1, total: 1 });
  return a;
};
const row = (id: string, account: string, from: string, subject: string, unread = false): ListMessage => ({
  id, account, folder: "494e424f58", uid: id, from: { name: from, email: "x@lab.test" }, to: [], subject,
  date: new Date().toISOString(), preview: "", size: 1, unread, flagged: false, answered: false, draft: false,
  has_attachment: false, important: false, message_id: "", in_reply_to: "",
});
const hostile = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';

const fakeIds = () => [
      { id: "s1.1", name: "Work", address: "work@lab.test", account: "work", default: true, profile_id: "pwork", replyto: "work@lab.test", remark: "", smtp: "smtp1", locked: false, sig_kind: "html", sig_html: "<b>Alex</b><br>Work<br>\n<a href=\"https://work.example\">work.example</a>", sig_text: "Alex\nWork\nwork.example" },
      { id: "s2.1", name: "Studio", address: "studio@lab.test", account: "studio", default: false, profile_id: "pstudio", replyto: "r@lab.test", remark: "", smtp: "smtp1", locked: false, sig_kind: "text", sig_html: "Alex M.<br>\nStudio &amp; Co", sig_text: "Alex M.\nStudio & Co" },
    ];

function fakeClient(over: Partial<Client> = {}): Client {
  const messages = [row("1", "work", "Maya Chen", "Revised proposal", true), row("2", "studio", hostile, hostile)];
  return {
    accounts: vi.fn(async () => [acct("work", "Work"), acct("studio", "Studio")]),
    save: vi.fn(async () => ({ ok: true as const })),
    loadSaved: vi.fn(async () => ({ ok: true as const })),
    list: vi.fn(async () => ({ messages, nextCursor: null, total: messages.length, unavailable: [] })),
    flag: vi.fn(async () => true),
    move: vi.fn(async (action: string, items: { account: string; folder: string; uid: string }[], dest?: { account: string; folder: string }) =>
      items.map((m) => ({ from: `${m.account}:${m.folder}:${m.uid}`, ok: true, to: action === "delete" ? null : `${dest?.account ?? m.account}:${dest?.folder ?? "5472617368"}:9${m.uid}` }))),
    identities: vi.fn(async () => fakeIds()),
    identitiesWithFormat: vi.fn(async function (this: unknown) { return { identities: await (fakeIds()), format: "html" as const, smtp: [{ id: "smtp1", name: "Lab SMTP" }] }; }),
    saveIdentity: vi.fn(async () => null),
    identityAction: vi.fn(async () => undefined),
    folder: vi.fn(async () => ({ ok: true })),
    folders: vi.fn(async (): Promise<FolderRow[]> => [
      { hex: "494e424f58", name: "INBOX", parent_hex: null, delim: "/", noselect: false, subscribed: true, special: null, sieve_used: false },
      { hex: "53656e74", name: "Sent", parent_hex: null, delim: "/", noselect: false, subscribed: true, special: "sent", sieve_used: false },
      { hex: "50", name: "Projects", parent_hex: null, delim: "/", noselect: true, subscribed: false, special: null, sieve_used: false },
      { hex: "5032", name: "Phase 3", parent_hex: "50", delim: "/", noselect: false, subscribed: true, special: null, sieve_used: false },
      { hex: "46", name: "Filtered", parent_hex: null, delim: "/", noselect: false, subscribed: false, special: null, sieve_used: true },
    ]),
    saveSignature: vi.fn(async (_p: string, format: string, sig: string) => ({ sig_kind: format as "html" | "text", sig_html: format === "html" ? sig : sig.replace(/\n/g, "<br>"), sig_text: sig.replace(/<[^>]+>/g, "") })),
    send: vi.fn(async () => ({ sent: true, draftId: null, messages: [{ type: "info", text: "Message Sent" }] })),
    saveDraft: vi.fn(async () => ({ sent: false, draftId: 7, messages: [] })),
    attach: vi.fn(async (f: File) => ({ name: f.name, size: f.size })),
    removeAttachment: vi.fn(async () => true),
    settings: vi.fn(async (patch?: object) => ({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false, ...(patch ?? {}), ...(patch ? { unsaved: true } : {}) })),
    images: vi.fn(async () => new Map([[0, "data:image/png;base64,AAAA"]])),
    related: vi.fn(async () => []),
    wake: vi.fn(async () => ({ woken: 0, snoozed: [] })),
    sendScheduled: vi.fn(async () => 0),
    snooze: vi.fn(async (items: { account: string; folder: string; uid: string }[]) => items.map((m) => ({ from: `${m.account}:${m.folder}:${m.uid}`, ok: true, to: `${m.account}:536e6f6f7a6564:${m.uid}` }))),
    contacts: vi.fn(async (q: string) => (q.toLowerCase().startsWith("che") ? [{ name: "Chen, Maya", email: "maya.chen@lab.test" }] : [])),
    reattach: vi.fn(async (_m: unknown, parts: string[]) => parts.map((p) => ({ part: p, ok: true, name: `copy-${p}.pdf`, size: 1800000 }))),
    downloadPart: vi.fn(async () => new Blob(["%PDF"])),
    previewPart: vi.fn(async () => "data:image/png;base64,AAAA"),
    about: vi.fn(async () => ({ cypht: "2.14.0", module: "2026.12.1", update: { version: "2.15.0", url: "https://github.com/cypht-org/cypht/releases/tag/v2.15.0" }, update_check: true, user: "alex@work.example", pages: ["servers", "settings", "profiles", "folders", "contacts", "sieve_filters", "block_list", "save"] })),
    block: vi.fn(async (_m: unknown, action: string, scope: string) => ({ sender: "x@lab.test", target: scope === "domain" ? "*@lab.test" : "x@lab.test", blocked: action === "block", changed: action !== "status" })),
    test: vi.fn(async (account: string) => ({ account, imap: { ok: true, ms: 42, error: null, server: { host: "imap.lab.test", port: 993, tls: true, user: "me@lab.test", oauth: false } },
      smtp: { ok: false, ms: 10, error: "auth" as const, server: { host: "smtp.lab.test", port: 465, tls: true, user: "me@lab.test", oauth: false } } })),
    message: vi.fn(async (m): Promise<Message> => ({
      id: (m as ListMessage).id, account: m.account, folder: m.folder, uid: m.uid, subject: "s", from: { name: "Maya Chen", email: "x@lab.test" }, sender_verified: false,
      to: [], cc: [], reply_to: [], date: null, message_id: "", html: m.uid === "2" ? `<p>${hostile}</p>` : null,
      text: m.uid === "1" ? "Hi" : null, remote_resources_blocked: m.uid === "2" ? 2 : 0,
      attachments: [{ part: "0.2", name: "Proposal.pdf", mime: "application/pdf", size: 1800000, inline: false }],
    })),
    ...over,
  } as Client;
}

describe("App", () => {
  it("shows the combined inbox with account monograms and opens the first message", async () => {
    render(<App client={fakeClient()} />);
    expect(await screen.findAllByText("Maya Chen")).not.toHaveLength(0);
    expect(screen.getAllByText("ST").length).toBeGreaterThan(0);
    expect(await screen.findByText("Hi")).toBeTruthy();
    expect(screen.getByText(/Proposal\.pdf/)).toBeTruthy();
    expect(screen.getByText(/Received in Work, replies go from work@lab.test/)).toBeTruthy();
  });

  it("renders hostile sender and subject as text, never as markup", async () => {
    const { container } = render(<App client={fakeClient()} />);
    await screen.findAllByText("Maya Chen");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText(hostile).length).toBeGreaterThan(0);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it("a click made as the list appears is not undone by opening the first message", async () => {
    const { container } = render(<App client={fakeClient()} />);
    // Click in the same moment the rows arrive, before React runs the effects of that render.
    const seen = new MutationObserver(() => {
      const second = container.querySelectorAll<HTMLElement>("[role=option]")[1];
      if (second) { seen.disconnect(); second.click(); }
    });
    seen.observe(container, { childList: true, subtree: true });
    await screen.findAllByRole("option");
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });   // let the late effects settle
    expect(container.querySelectorAll("[role=option]")[1]?.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTitle("Message content")).toBeTruthy();
  });

  it("puts message HTML only inside a fully sandboxed frame", async () => {
    const { container } = render(<App client={fakeClient()} />);
    const rows = await screen.findAllByRole("option");
    fireEvent.click(rows[1]!);
    const frame = await waitFor(() => {
      const f = container.querySelector("iframe");
      if (!f) throw new Error("no frame yet");
      return f;
    });
    const tokens = (frame.getAttribute("sandbox") ?? "").split(/\s+/).sort();
    expect(tokens).toEqual(["allow-popups", "allow-popups-to-escape-sandbox", "allow-same-origin"]);
    expect(tokens).not.toContain("allow-scripts");
    expect(tokens).not.toContain("allow-forms");
    expect(tokens).not.toContain("allow-top-navigation");
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'");
    expect(container.querySelector("article script, article img")).toBeNull();
    expect(screen.getByText(/2 remote images are hidden/)).toBeTruthy();
  });

  it("sends you to sign in once when the session ends", async () => {
    const ended = vi.fn();
    const gone = vi.fn(async () => { throw new ApiError("logged_out"); });
    render(<App client={fakeClient({ list: gone, accounts: gone })} onSessionEnded={ended} />);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Your session ended. Taking you to sign in.");
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("other errors don't sign you out", async () => {
    const ended = vi.fn();
    render(<App client={fakeClient({ list: vi.fn(async () => { throw new ApiError("network"); }) })} onSessionEnded={ended} />);
    await screen.findByRole("alert");
    expect(ended).not.toHaveBeenCalled();
  });

  it("switches to a single folder", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByText("Maya Chen");
    fireEvent.click(screen.getByText("Work", { selector: ".nav-label" }));
    await waitFor(() => expect(client.list).toHaveBeenLastCalledWith("imap_work_494e424f58"));
  });

  it("marks an unread message read only after it stays open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    localStorage.removeItem("modern.markRead");
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    expect(client.flag).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1900);
    expect(client.flag).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(client.flag).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), "read");
    vi.useRealTimers();
  });

  it("moving on before the delay does not mark read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.click((await screen.findAllByRole("option"))[1]!);
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.flag).not.toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), "read");
    vi.useRealTimers();
  });

  it("loads the next page with the cursor", async () => {
    const first = [row("1", "work", "Maya Chen", "A", true)];
    const second = [row("2", "studio", "Sam", "B")];
    const list = vi.fn()
      .mockResolvedValueOnce({ messages: first, nextCursor: "c1", total: 2, unavailable: [] })
      .mockResolvedValueOnce({ messages: second, nextCursor: null, total: 2, unavailable: [] });
    render(<App client={fakeClient({ list })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load older messages" }));
    expect(await screen.findByText("Sam")).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith("combined_inbox", { cursor: "c1" });
    expect(screen.queryByRole("button", { name: "Load older messages" })).toBeNull();
  });

  it("keeps accounts collapsed until asked, and remembers", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByText("Maya Chen");
    expect(screen.queryByRole("group", { name: "Folders of Work" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    expect(screen.getByRole("group", { name: "Folders of Work" })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("modern.prefs") ?? "{}").expanded).toEqual(["work"]);
  });

  it("profile menu switches view and theme and shows versions", async () => {
    render(<App client={fakeClient()} pageKey="abc123" />);
    const btn = await screen.findByRole("button", { name: /alex@work\.example/ });
    expect(screen.getByText("Cypht 2.14.0")).toBeTruthy();
    const upd = screen.getByRole("link", { name: "2.15.0 available" });
    expect(upd.getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(btn);
    const menu = screen.getByRole("dialog", { name: "Profile and settings" });
    fireEvent.click(screen.getByLabelText("Compact"));
    expect(document.documentElement.dataset.view).toBe("compact");
    fireEvent.click(screen.getByLabelText("Dark"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByLabelText("System"));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    const form = menu.querySelector("form")!;
    expect(form.getAttribute("method")).toBe("POST");
    expect(form.getAttribute("action")).toBe("?page=logout");
    expect((form.querySelector('[name="hm_page_key"]') as HTMLInputElement).value).toBe("abc123");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Profile and settings" })).toBeNull();
  });

  it("j and k move through messages", async () => {
    render(<App client={fakeClient()} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "j" });
    expect(screen.getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");
  });

  it("u marks unread and stops the automatic mark-read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "u" });
    expect(client.flag).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }), "read");
    fireEvent.keyDown(window, { key: "u" });
    expect(client.flag).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }), "unread");
    const calls = (client.flag as ReturnType<typeof vi.fn>).mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect((client.flag as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls);
    vi.useRealTimers();
  });

  it("a refused flag goes back", async () => {
    const client = fakeClient({ flag: vi.fn(async () => false) });
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.click(screen.getByRole("button", { name: "Flag" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Flag" }).getAttribute("aria-pressed")).toBe("false"));
  });

  it("shortcut help opens with ? and closes with Escape", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByText("Maya Chen");
    fireEvent.keyDown(window, { key: "?" });
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  });

  it("only GitHub release pages are linked as updates", async () => {
    const about = vi.fn(async () => ({ cypht: "2.14.0", module: "2026.12.1", update: { version: "9.9.9", url: "https://evil.example/x" }, update_check: true, user: "" }));
    // The API layer drops it; here the fake returns it raw, so check the real client path instead.
    const { createClient } = await import("./api");
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ modern: JSON.stringify({ v: 1, ...(await about()) }) })));
    const c = createClient({ key: "k", fetcher });
    expect((await c.about()).update).toBeNull();
  });

  it("on a phone nothing is opened or marked read until you tap a message", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const mm = vi.fn((q: string) => ({ matches: q.includes("699px"), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.stubGlobal("matchMedia", mm);
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByText("Maya Chen");
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.message).not.toHaveBeenCalled();
    expect(client.flag).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("option")[0]!);
    await screen.findByText("Hi");
    await vi.advanceTimersByTimeAsync(2100);
    expect(client.flag).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), "read");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("on a phone, moving with j in the list doesn't mark the hidden message read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: q.includes("699px"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const msgs = [row("1", "work", "Maya Chen", "A"), row("2", "studio", "Sam", "B", true)];
    const client = fakeClient({ list: vi.fn(async () => ({ messages: msgs, nextCursor: null, total: 2, unavailable: [] })) });
    render(<App client={client} />);
    fireEvent.click((await screen.findAllByRole("option"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Back to messages" }));
    fireEvent.keyDown(window, { key: "j" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(client.flag).not.toHaveBeenCalledWith(expect.objectContaining({ id: "2" }), "read");
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("list width changes with arrow keys, is remembered, and resets", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByText("Maya Chen");
    const sep = screen.getByRole("separator", { name: "Resize message list" });
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    const w = JSON.parse(localStorage.getItem("modern.prefs")!).listWidth;
    expect(w).toBeGreaterThanOrEqual(280);
    fireEvent.keyDown(sep, { key: "ArrowRight", shiftKey: true });
    expect(JSON.parse(localStorage.getItem("modern.prefs")!).listWidth).toBe(Math.min(720, w + 64));
    fireEvent.keyDown(sep, { key: "Home" });
    expect(JSON.parse(localStorage.getItem("modern.prefs")!).listWidth).toBeNull();
  });

  it("refreshes in the background and shows new mail without losing the selection", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let call = 0;
    const first = [row("1", "work", "Maya Chen", "A"), row("2", "studio", "Sam", "B")];
    const fresh = row("9", "pe", "New Sender", "News", true);
    fresh.date = "2099-01-01T00:00:00Z";
    const client = fakeClient({ list: vi.fn(async () => ({ messages: call++ === 0 ? first : [fresh, ...first], nextCursor: null, total: 3, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByText("Maya Chen");
    fireEvent.click(screen.getAllByRole("option")[1]!);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await screen.findByText("New Sender")).toBeTruthy();
    const opts = screen.getAllByRole("option");
    expect(opts[0]!.textContent).toContain("New Sender");
    expect(opts[2]!.getAttribute("aria-selected")).toBe("true");
    vi.useRealTimers();
  });

  it("remote images stay hidden until asked, then load through the server", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    fireEvent.click((await screen.findAllByRole("option"))[1]!);
    expect(await screen.findByText(/2 remote images are hidden/)).toBeTruthy();
    expect(client.images).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show images" }));
    expect(await screen.findByText(/1 of 2 images loaded through your mail server/)).toBeTruthy();
    expect(client.images).toHaveBeenCalledTimes(1);
    expect(client.settings).not.toHaveBeenCalledWith(expect.objectContaining({ image_senders: expect.anything() }));
  });

  it("always showing a sender saves it and loads automatically next time", async () => {
    const client = fakeClient({ message: vi.fn(async (m) => ({ id: (m as ListMessage).id, account: m.account, folder: m.folder, uid: m.uid, subject: "s",
      from: { name: "City Power", email: "Billing@CityPower.lab.test" }, sender_verified: false, to: [], cc: [], reply_to: [], date: null, message_id: "", html: "<p>x</p>", text: null,
      remote_resources_blocked: 1, attachments: [] })) });
    const list = [row("1", "work", "City Power", "A")];
    list[0]!.from = { name: "City Power", email: "Billing@CityPower.lab.test" };
    (client.list as ReturnType<typeof vi.fn>).mockResolvedValue({ messages: list, nextCursor: null, total: 1, unavailable: [] });
    render(<App client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Always show from billing@citypower.lab.test" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ image_senders: ["billing@citypower.lab.test"] }));
    expect(client.images).toHaveBeenCalledTimes(1);
  });

  const listed = () => vi.fn(async () => ({ account_order: [], favorites: [], image_senders: ["x@lab.test"], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false }));
  const pictured = (sender_verified: boolean) => vi.fn(async (m): Promise<Message> => ({
    id: (m as ListMessage).id, account: m.account, folder: m.folder, uid: m.uid, subject: "s", from: { name: "Maya Chen", email: "x@lab.test" }, sender_verified,
    to: [], cc: [], reply_to: [], date: null, message_id: "", html: "<p>x</p>", text: null, remote_resources_blocked: 2, attachments: [] }));

  it("a listed, verified sender's images load without asking", async () => {
    const client = fakeClient({ settings: listed(), message: pictured(true) });
    render(<App client={client} />);
    fireEvent.click((await screen.findAllByRole("option"))[1]!);
    await waitFor(() => expect(client.images).toHaveBeenCalled());
  });

  it("a listed sender the server didn't verify waits for a click", async () => {
    const client = fakeClient({ settings: listed(), message: pictured(false) });
    render(<App client={client} />);
    fireEvent.click((await screen.findAllByRole("option"))[1]!);
    expect(await screen.findByText(/2 remote images are hidden/)).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(client.images).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show images" }));
    await waitFor(() => expect(client.images).toHaveBeenCalledTimes(1));
  });

  it("asks for the password to save settings on sign out when something changed", async () => {
    const client = fakeClient({ settings: vi.fn(async () => ({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: true })) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings before signing out?" });
    expect(dlg.querySelector('input[type="password"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out without saving" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save and sign out" })).toBeTruthy();
  });

  it("sign out saves through the checked save first, then posts the logout", async () => {
    const save = vi.fn(async () => ({ ok: true as const }));
    const client = fakeClient({ save, settings: vi.fn(async () => ({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: true })) });
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings before signing out?" });
    fireEvent.change(dlg.querySelector('input[type="password"]')!, { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and sign out" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith("pw", false);
    const form = submit.mock.contexts[0] as HTMLFormElement;
    expect(form.getAttribute("action")).toBe("?page=logout");
    expect((form.querySelector('[name="hm_page_key"]') as HTMLInputElement).value).toBe("k1");
    submit.mockRestore();
  });

  it("a failed save on sign out keeps the session and says why", async () => {
    const save = vi.fn(async () => ({ ok: false as const, error: "wrong_password" as const }));
    const client = fakeClient({ save, settings: vi.fn(async () => ({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: true })) });
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings before signing out?" });
    fireEvent.change(dlg.querySelector('input[type="password"]')!, { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and sign out" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/password is not right/);
    expect(submit).not.toHaveBeenCalled();
    submit.mockRestore();
  });

  it("shows the unsaved bar from the accounts flag and not otherwise", async () => {
    const withFlag = (u: boolean) => vi.fn(async () => Object.assign([acct("work", "Work")], { unsaved: u }));
    const { unmount } = render(<App client={fakeClient({ accounts: withFlag(true) })} />);
    const bar = await screen.findByText(/Your changes are not saved/);
    expect(bar.closest("[role=status]")!.getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
    unmount();
    render(<App client={fakeClient({ accounts: withFlag(false) })} />);
    await screen.findAllByRole("option");
    expect(screen.queryByText(/Your changes are not saved/)).toBeNull();
  });

  it("Save settings saves, hides the bar, and a wrong password shows an alert", async () => {
    const save = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: "wrong_password" })
      .mockResolvedValueOnce({ ok: true });
    const client = fakeClient({ save, accounts: vi.fn(async () => Object.assign([acct("work", "Work")], { unsaved: true })) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings" });
    const pw = dlg.querySelector('input[type="password"]') as HTMLInputElement;
    expect(pw.autocomplete).toBe("current-password");
    fireEvent.change(pw, { target: { value: "bad" } });
    fireEvent.submit(dlg.querySelector("form")!);
    expect((await screen.findByRole("alert")).textContent).toMatch(/not right/);
    fireEvent.change(dlg.querySelector('input[type="password"]')!, { target: { value: "good" } });
    fireEvent.submit(dlg.querySelector("form")!);
    await waitFor(() => expect(screen.queryByText(/Your changes are not saved/)).toBeNull());
    expect(save).toHaveBeenLastCalledWith("good", false);
  });

  it("a locked save says to wait and keeps the password field usable", async () => {
    const save = vi.fn(async () => ({ ok: false as const, error: "locked" as const }));
    const client = fakeClient({ save, accounts: vi.fn(async () => Object.assign([acct("work", "Work")], { unsaved: true })) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings" });
    fireEvent.change(dlg.querySelector('input[type="password"]')!, { target: { value: "pw" } });
    fireEvent.submit(dlg.querySelector("form")!);
    expect((await screen.findByRole("alert")).textContent).toBe("Too many wrong passwords. Wait a few minutes, then try again.");
    expect((dlg.querySelector('input[type="password"]') as HTMLInputElement).disabled).toBe(false);
  });

  it("a conflict offers Load saved settings and Keep the settings in this tab; Keep resends with force", async () => {
    const save = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: "conflict" })
      .mockResolvedValueOnce({ ok: true });
    const client = fakeClient({ save, accounts: vi.fn(async () => Object.assign([acct("work", "Work")], { unsaved: true })) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings" });
    fireEvent.change(dlg.querySelector('input[type="password"]')!, { target: { value: "pw" } });
    fireEvent.submit(dlg.querySelector("form")!);
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed in another session/);
    expect(screen.getByRole("button", { name: "Load saved settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep the settings in this tab" }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith("pw", true));
  });

  it("Load saved settings sends the typed password and reloads; a load error is shown", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", Object.assign(new URL(window.location.href), { reload }));
    const save = vi.fn(async () => ({ ok: false as const, error: "conflict" as const }));
    const loadSaved = vi.fn().mockResolvedValueOnce({ ok: false, error: "storage" }).mockResolvedValueOnce({ ok: true });
    const client = fakeClient({ save, loadSaved, accounts: vi.fn(async () => Object.assign([acct("work", "Work")], { unsaved: true })) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
    const dlg = await screen.findByRole("dialog", { name: "Save your settings" });
    fireEvent.change(dlg.querySelector('input[type="password"]')!, { target: { value: "pw" } });
    fireEvent.submit(dlg.querySelector("form")!);
    const load = await screen.findByRole("button", { name: "Load saved settings" });
    fireEvent.click(load);
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(load);
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(loadSaved).toHaveBeenLastCalledWith("pw");
    vi.unstubAllGlobals();
  });

  it.each([[true], [false]])("a blocked save explains recovery, with a link only when the page exists (%s)", async (exists) => {
    const { RecoverPage, SaveDialog } = await import("./SaveBar");
    const save = vi.fn(async () => ({ ok: false as const, error: "recover" as const }));
    render(<RecoverPage.Provider value={exists}><SaveDialog client={{ save }} pageKey="k" signOut={false} onClose={() => {}} onSaved={() => {}} /></RecoverPage.Provider>);
    const input = screen.getByLabelText("Password");
    fireEvent.change(input, { target: { value: "pw" } });
    fireEvent.submit(input.closest("form")!);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(exists ? /open Recover Settings\.$/ : /ask the person who runs your server to enable Recover Settings\.$/);
    expect(alert.querySelector("a")?.getAttribute("href") ?? null).toBe(exists ? "?page=recover_settings" : null);
  });

  it("the bar clears when a later accounts read says the settings were saved elsewhere", async () => {
    const accounts = vi.fn()
      .mockResolvedValueOnce(Object.assign([acct("work", "Work")], { unsaved: true }))
      .mockResolvedValue(Object.assign([acct("work", "Work")], { unsaved: false }));
    render(<App client={fakeClient({ accounts })} />);
    await screen.findByText(/Your changes are not saved/);
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(screen.queryByText(/Your changes are not saved/)).toBeNull());
  });

  /* ---------- two-step accounts read ---------- */

  const acctBlock = (container: HTMLElement, name: string): HTMLElement => {
    const el = Array.from(container.querySelectorAll(".acct")).find((a) => a.textContent?.includes(name));
    expect(el, `account block ${name}`).toBeTruthy();
    return el as HTMLElement;
  };
  const namesReply = (accounts: Account[]): Promise<Account[] & { unsaved?: boolean }> =>
    Promise.resolve(Object.assign(accounts.map((a) => ({ ...a, folders: [], connected: true, loading: true })), { unsaved: false }));
  type AcctList = Account[] & { unsaved?: boolean };

  it("reads names first, then each account, and shows the fast account before the slow one", async () => {
    let releaseStudio: (a: AcctList) => void = () => undefined;
    const studioGate = new Promise<AcctList>((res) => { releaseStudio = res; });
    const work = acct("work", "Work");
    const accounts = vi.fn((opts?: { names?: boolean; id?: string }): Promise<AcctList> => {
      if (opts?.names) return namesReply([work, acct("studio", "Studio")]);
      if (opts?.id === "work") return Promise.resolve([work]);
      return studioGate;
    });
    const { container } = render(<App client={fakeClient({ accounts })} />);
    await waitFor(() => expect(container.querySelectorAll(".acct")).toHaveLength(2));
    const workBlock = acctBlock(container, "Work");
    const studioBlock = acctBlock(container, "Studio");
    await waitFor(() => expect(within(workBlock).getByText("1")).toBeTruthy());   // the fast account's inbox count is on screen
    expect(studioBlock.getAttribute("aria-busy")).toBe("true");                  // the slow one is still loading
    expect(within(studioBlock).queryByText("9")).toBeNull();
    const studioInbox = acct("studio", "Studio").folders[0]!;
    releaseStudio(Object.assign([{ ...acct("studio", "Studio"), folders: [{ ...studioInbox, unread: 9, total: 10 }] }], { unsaved: false }));
    await waitFor(() => expect(studioBlock.getAttribute("aria-busy")).toBeNull());
    expect(within(studioBlock).getByText("9")).toBeTruthy();
    expect(within(workBlock).getByText("1")).toBeTruthy();                        // and the fast one kept its folders
  });

  it("refreshes of a busy account queue exactly one more read and never touch the other", async () => {
    let releaseWork: (a: AcctList) => void = () => undefined;
    const workGate = new Promise<AcctList>((res) => { releaseWork = res; });
    const studio = acct("studio", "Studio");
    const accounts = vi.fn((opts?: { names?: boolean; id?: string }): Promise<AcctList> => {
      if (opts?.names) return Promise.resolve(Object.assign([{ ...studio }, { ...acct("work", "Work"), folders: [], connected: true, loading: true }], { unsaved: false }));   // studio complete, work still loading
      if (opts?.id === "work") return workGate;
      return Promise.resolve([studio]);
    });
    const client = fakeClient({ accounts });
    render(<App client={client} />);
    await waitFor(() => expect(accounts).toHaveBeenCalledWith({ id: "work" }));   // the gated read is running
    expect(accounts).toHaveBeenNthCalledWith(1, { names: true });
    expect(accounts).not.toHaveBeenCalledWith({ id: "studio" });
    await screen.findByText("Hi");
    // Three read/unread toggles of the same account while its read runs.
    fireEvent.keyDown(window, { key: "u" });
    fireEvent.keyDown(window, { key: "u" });
    fireEvent.keyDown(window, { key: "u" });
    await waitFor(() => expect(client.flag).toHaveBeenCalledTimes(3));
    releaseWork(Object.assign([acct("work", "Work")], { unsaved: false }));
    await waitFor(() => expect(accounts).toHaveBeenCalledTimes(2));               // the queued replay
    expect(accounts).toHaveBeenNthCalledWith(2, { id: "work" });
    expect(accounts).not.toHaveBeenCalledWith({ id: "studio" });                 // the other account was never read
  });

  it("one account's failed read leaves the other usable", async () => {
    const accounts = vi.fn((opts?: { names?: boolean; id?: string }): Promise<AcctList> => {
      if (opts?.names) return namesReply([acct("work", "Work"), acct("studio", "Studio")]);
      if (opts?.id === "work") return Promise.reject(new ApiError("network", "down"));
      return Promise.resolve([acct("studio", "Studio")]);
    });
    const { container } = render(<App client={fakeClient({ accounts })} />);
    await waitFor(() => expect(container.querySelectorAll(".acct")).toHaveLength(2));
    const workBlock = acctBlock(container, "Work");
    const studioBlock = acctBlock(container, "Studio");
    await waitFor(() => expect(within(studioBlock).getByText("1")).toBeTruthy());  // studio's folders landed
    expect(within(workBlock).getByText("Offline")).toBeTruthy();                  // work failed with no folders: not connected
    expect(workBlock.getAttribute("aria-busy")).toBeNull();                      // ...and no longer busy
  });

  it("sign out asks again when the server reports changes made after start", async () => {
    const client = fakeClient({ settings: vi.fn()
      .mockResolvedValueOnce({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false })
      .mockResolvedValue({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: true }) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("dialog", { name: "Save your settings before signing out?" })).toBeTruthy();
  });

  it("sign out with nothing unsaved submits the plain logout form", async () => {
    const client = fakeClient({ settings: vi.fn(async () => ({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false })) });
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect((submit.mock.contexts[0] as HTMLFormElement).getAttribute("action")).toBe("?page=logout");
    expect(screen.queryByRole("dialog", { name: "Save your settings before signing out?" })).toBeNull();
    submit.mockRestore();
  });

  it("sign out asks when the check fails", async () => {
    const client = fakeClient({ settings: vi.fn()
      .mockResolvedValueOnce({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false })
      .mockRejectedValue(new Error("net")) });
    const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {});
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("dialog", { name: "Save your settings before signing out?" })).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
    submit.mockRestore();
  });

  it("sign out asks when the client knows of unsaved changes the server read misses", async () => {
    const client = fakeClient({ settings: vi.fn()
      .mockResolvedValueOnce({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: true })
      .mockResolvedValue({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false }) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("dialog", { name: "Save your settings before signing out?" })).toBeTruthy();
  });

  it("sign out checks once on a double click", async () => {
    const client = fakeClient({ settings: vi.fn()
      .mockResolvedValueOnce({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false })
      .mockImplementation(() => new Promise(() => {})) });
    render(<App client={client} pageKey="k1" />);
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(client.settings).toHaveBeenCalledTimes(2);
  });

  it("groups a conversation into one row and marks all of it read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const q = row("q", "studio", "Olivia", "Kitchen redesign quote", true); q.message_id = "<o1@x>"; q.date = "2026-12-01T10:00:00Z";
    const r = row("r", "studio", "Olivia", "Re: Kitchen redesign quote", true); r.in_reply_to = "<o1@x>"; r.date = "2026-12-02T10:00:00Z";
    const other = row("z", "studio", "Other", "Kitchen redesign quote", false); other.date = "2026-11-01T10:00:00Z";
    const client = fakeClient({ list: vi.fn(async () => ({ messages: [r, q, other], nextCursor: null, total: 3, unavailable: [] })) });
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    expect(opts).toHaveLength(2);
    expect(opts[0]!.textContent).toContain("Re: Kitchen redesign quote");
    expect(screen.getByLabelText("2 messages")).toBeTruthy();
    expect(await screen.findByRole("list", { name: "1 earlier message in this conversation" })).toBeTruthy();
    await vi.advanceTimersByTimeAsync(2500);
    const read = (client.flag as ReturnType<typeof vi.fn>).mock.calls.filter((c) => c[1] === "read").map((c) => c[0].id).sort();
    expect(read).toEqual(["q", "r"]);
    vi.useRealTimers();
  });

  it("conversations can be turned off", async () => {
    const q = row("q", "studio", "Olivia", "Kitchen redesign quote"); q.message_id = "<o1@x>";
    const r = row("r", "studio", "Olivia", "Re: Kitchen redesign quote"); r.in_reply_to = "<o1@x>";
    const client = fakeClient({ list: vi.fn(async () => ({ messages: [r, q], nextCursor: null, total: 2, unavailable: [] })) });
    render(<App client={client} />);
    expect(await screen.findAllByRole("option")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /alex/ }));
    fireEvent.click(screen.getByLabelText("Separate"));
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("archives with e and undoes with Cmd+Z, moving the selection to the next message", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "e" });
    expect(client.move).toHaveBeenCalledWith("archive", [expect.objectContaining({ id: "1" })], undefined);
    await screen.findByRole("status", { name: "" }).catch(() => null);
    expect(await screen.findByText("Archived 1 message.")).toBeTruthy();
    expect(screen.getAllByRole("option")[0]!.getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("option")[0]!.textContent).not.toContain("Maya Chen");
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    await waitFor(() => expect(client.move).toHaveBeenLastCalledWith("move", [{ account: "work", folder: "5472617368", uid: "91" }], { account: "work", folder: "494e424f58" }));
  });

  it("a refused move puts the message back and says why", async () => {
    const client = fakeClient({ move: vi.fn(async (_a: string, items: { account: string; folder: string; uid: string }[]) =>
      items.map((m) => ({ from: `${m.account}:${m.folder}:${m.uid}`, ok: false, error: "no_trash_folder" }))) });
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "#" });
    expect(await screen.findByText("1 message not changed: Work has no Trash folder.")).toBeTruthy();
    expect(screen.getAllByRole("option")[0]!.textContent).toContain("Maya Chen");
  });

  it("Cmd-click and Shift-click select several; the bar acts on all of them", async () => {
    const three = [row("1", "work", "Maya Chen", "A"), row("2", "studio", "Sam", "B"), row("3", "studio", "Noah", "C")];
    const client = fakeClient({ list: vi.fn(async () => ({ messages: three, nextCursor: null, total: 3, unavailable: [] })) });
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.click(opts[0]!);
    fireEvent.click(opts[2]!, { shiftKey: true });
    expect(screen.getByRole("toolbar", { name: "3 selected" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("option")[1]!, { metaKey: true });
    expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Trash" }));
    expect((client.move as ReturnType<typeof vi.fn>).mock.calls[0]![1].map((m: ListMessage) => m.id)).toEqual(["1", "3"]);
  });

  it("right-click opens the menu; Move to… uses the folder picker", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.contextMenu(opts[1]!, { clientX: 100, clientY: 100 });
    const menu = screen.getByRole("menu", { name: "Message actions" });
    expect(menu).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: /Move to…/ }));
    const q = screen.getByRole("searchbox", { name: "Find a folder" });
    fireEvent.change(q, { target: { value: "Invoices" } });
    fireEvent.keyDown(q, { key: "Enter" });
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("move", [expect.objectContaining({ id: "2" })], { account: "work", folder: "496e766f69636573" }));
  });

  it("permanent delete asks first and offers no undo", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.contextMenu(opts[0]!, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete permanently/ }));
    expect(client.move).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText("Deleted 1 message permanently.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("dragging a message onto a folder moves it", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    const dt = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "", types: ["text/plain"] };
    fireEvent.dragStart(opts[1]!, { dataTransfer: dt });
    const invoices = screen.getByRole("button", { name: "Invoices" });
    fireEvent.dragOver(invoices, { dataTransfer: dt });
    fireEvent.drop(invoices, { dataTransfer: dt });
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("move", [expect.objectContaining({ id: "2" })], { account: "work", folder: "496e766f69636573" }));
  });

  it("dragging over a folder lights only that row, not its account row", async () => {
    render(<App client={fakeClient()} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    const dt = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "", types: ["text/plain"] };
    fireEvent.dragStart(opts[1]!, { dataTransfer: dt });
    const lit = () => [...document.querySelectorAll('.side [data-drop="over"]')].map((n) => n.querySelector(".nav-label")!.textContent);
    fireEvent.dragOver(screen.getByRole("button", { name: "Invoices" }), { dataTransfer: dt });
    expect(lit()).toEqual(["Invoices"]);
    fireEvent.dragOver(screen.getByText("Work", { selector: ".nav-label" }).closest("button")!, { dataTransfer: dt });
    expect(lit()).toEqual(["Work"]);   // Work's Inbox takes the same drop, but is not under the pointer
  });

  it("accounts reorder with Alt+Arrow and the order is saved", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByRole("option");
    const work = screen.getByText("Work", { selector: ".nav-label" }).closest("button")!;
    fireEvent.keyDown(work, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ account_order: ["studio", "work"] }));
    expect(screen.getByText(/Work moved to position/)).toBeTruthy();
  });

  it("on a phone, swiping a row left moves it to Trash and a long press opens the menu", async () => {
    vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: q.includes("699px"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const client = fakeClient();
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    const t = { pointerType: "touch", pointerId: 1 };
    fireEvent.pointerDown(opts[0]!, { ...t, clientX: 200, clientY: 50 });
    fireEvent.pointerMove(opts[0]!, { ...t, clientX: 150, clientY: 52 });
    fireEvent.pointerMove(opts[0]!, { ...t, clientX: 60, clientY: 52 });
    fireEvent.pointerUp(opts[0]!, t);
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("trash", [expect.objectContaining({ id: "1" })], undefined));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const row2 = screen.getAllByRole("option")[0]!;
    fireEvent.pointerDown(row2, { ...t, clientX: 100, clientY: 50 });
    await vi.advanceTimersByTimeAsync(600);
    expect(screen.getByRole("menu", { name: "Message actions" })).toBeTruthy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reply opens with the sender, Re: subject, the quote and the receiving account's identity", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "r" });
    const dlg = await screen.findByRole("dialog", { name: "Reply" });
    expect(within(dlg).getByText("Maya Chen")).toBeTruthy();
    expect((within(dlg).getByLabelText("Subject") as HTMLInputElement).value).toBe("Re: s");
    expect((within(dlg).getByLabelText("From") as HTMLSelectElement).value).toBe("s1.1");
    expect(within(dlg).getByRole("textbox", { name: "Message" }).textContent).toContain("Hi");
  });

  it("sending waits 5 seconds and can be undone; then goes out as Markdown with the reply headers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "r" });
    const dlg = await screen.findByRole("dialog", { name: "Reply" });
    fireEvent.keyDown(dlg, { key: "Enter", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Reply" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("dialog", { name: "Reply" })).toBeTruthy();
    await vi.advanceTimersByTimeAsync(6000);
    expect(client.send).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Reply" }), { key: "Enter", metaKey: true });
    await vi.advanceTimersByTimeAsync(5100);
    expect(client.send).toHaveBeenCalledTimes(1);
    const sent = (client.send as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(sent).toMatchObject({ identity: "s1.1", to: "Maya Chen <x@lab.test>", subject: "Re: s", format: "markdown",
      replyTo: { account: "work", folder: "494e424f58", uid: "1" } });
    expect(sent.body).toContain("> Hi");
    expect(await screen.findByText("Sent.")).toBeTruthy();
    vi.useRealTimers();
  });

  it("checks recipients and the attachment reminder before sending", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Send" }));
    expect(within(dlg).getByRole("alert").textContent).toBe("Add at least one recipient.");
    const to = within(dlg).getByLabelText("To");
    fireEvent.change(to, { target: { value: "nobody, emma@x.example," } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Send" }));
    expect(within(dlg).getByRole("alert").textContent).toBe('"nobody" isn\'t a valid address.');
    fireEvent.click(within(dlg).getByRole("button", { name: "Remove nobody" }));
    fireEvent.change(within(dlg).getByLabelText("Subject"), { target: { value: "Proposal\r\nBcc: x@evil" } });
    expect((within(dlg).getByLabelText("Subject") as HTMLInputElement).value).not.toMatch(/[\r\n]/);
    within(dlg).getByRole("textbox", { name: "Message" }).textContent = "Attached";
    fireEvent.click(within(dlg).getByRole("button", { name: "Send" }));
    expect(within(dlg).getByRole("alert").textContent).toContain("nothing is attached");
    expect(client.send).not.toHaveBeenCalled();
  });

  it("discarding a saved draft deletes it from Drafts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = fakeClient({ accounts: vi.fn(async () => {
      const a = acct("work", "Work");
      a.folders.push({ path: "Drafts", path_hex: "447261667473", name: "Drafts", parent: null, depth: 0, under: null, level: 0, role: "drafts", selectable: true, unread: 0, total: 0 });
      return [a];
    }) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.change(within(dlg).getByLabelText("Subject"), { target: { value: "x" } });
    await vi.advanceTimersByTimeAsync(4100);
    expect(client.saveDraft).toHaveBeenCalled();
    await screen.findByText("Saved to Drafts");
    fireEvent.click(within(dlg).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("delete", [{ account: "work", folder: "447261667473", uid: "7" }]));
    vi.useRealTimers();
  });

  it("search box: operators become a structured search; results can widen to all folders and be saved", async () => {
    const client = fakeClient({ search: vi.fn(async () => ({ messages: [row("9", "work", "City Power", "Bill")], truncated: false, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "/" });
    const box = screen.getByRole("searchbox", { name: "Search mail" });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "from:citypower bill is:unread" } });
    fireEvent.submit(box.closest("form")!);
    await waitFor(() => expect(client.search).toHaveBeenCalledWith({ from: "citypower", text: "bill", unread: true }, "inboxes"));
    expect(await screen.findByText("1 found")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Search all folders" }));
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({ from: "citypower", text: "bill", unread: true }, "everywhere"));
    fireEvent.click(screen.getByRole("button", { name: "Save search" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "City Power bills" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ saved_searches: [{ name: "City Power bills", q: "from:citypower bill is:unread" }] }));
  });

  // ---- Search filters under the search box ----
  it("filters: chips and the time select edit the search text and apply at once", async () => {
    const client = fakeClient({ search: vi.fn(async () => ({ messages: [row("9", "work", "City Power", "Bill")], truncated: false, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    expect(screen.queryByRole("group", { name: "Search filters" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Search filters" })).getByRole("button", { name: "Unread" }));
    await waitFor(() => expect(client.search).toHaveBeenCalledWith({ unread: true }, "inboxes"));
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "7d" } });
    expect((screen.getByRole("searchbox", { name: "Search mail" }) as HTMLInputElement).value).toBe("is:unread when:7d");
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith(expect.objectContaining({ unread: true, since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }), "inboxes"));
    // text typed but not submitted is kept when a filter changes
    const box = screen.getByRole("searchbox", { name: "Search mail" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "is:unread when:7d bill" } });
    fireEvent.click(within(screen.getByRole("group", { name: "Search filters" })).getByRole("button", { name: "Flagged" }));
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith(expect.objectContaining({ unread: true, flagged: true, text: "bill" }), "inboxes"));
    expect(box.value).toBe("is:unread when:7d bill is:flagged");
    // the button counts the on filters while the row is closed
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Filters (3)" }));
    // an operator typed in the box shows the chip pressed
    fireEvent.change(box, { target: { value: "is:unread" } });
    expect(within(screen.getByRole("group", { name: "Search filters" })).getByRole("button", { name: "Unread" }).getAttribute("aria-pressed")).toBe("true");
    // turning the last filter off empties the text and returns to the list
    fireEvent.click(within(screen.getByRole("group", { name: "Search filters" })).getByRole("button", { name: "Unread" }));
    expect(screen.getByRole("heading", { name: "All inboxes" })).toBeTruthy();
    expect(box.value).toBe("");
  });

  it("filters in a folder view keep searching that folder", async () => {
    const client = fakeClient({ search: vi.fn(async () => ({ messages: [row("9", "work", "City Power", "Bill")], truncated: false, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByText("Work", { selector: ".nav-label" }));
    await waitFor(() => expect(client.list).toHaveBeenLastCalledWith("imap_work_494e424f58"));
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Search filters" })).getByRole("button", { name: "Unread" }));
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({ unread: true }, "folder", { account: "work", folder: "494e424f58" }));
    expect((screen.getByRole("searchbox", { name: "Search in Inbox, Work" }) as HTMLInputElement).value).toBe("is:unread");
  });

  it("⌘K opens the palette; typing finds a folder and Enter goes there", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByRole("combobox", { name: "Command" });
    fireEvent.change(input, { target: { value: "invoic" } });
    const first = screen.getAllByRole("option").find((o) => o.closest("#pal-list"))!;
    expect(first.textContent).toContain("Search mail for");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(client.list).toHaveBeenLastCalledWith("imap_work_496e766f69636573"));
  });

  it("tags: l opens the picker; adding a tag shows it on the row and calls the server", async () => {
    const client = fakeClient({ tag: vi.fn(async (items: { account: string; folder: string; uid: string }[]) => items.map((m) => ({ from: `${m.account}:${m.folder}:${m.uid}`, ok: true }))) });
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "l" });
    const q = screen.getByLabelText("Find or create a tag");
    fireEvent.change(q, { target: { value: "bad tag" } });
    expect(screen.getByText(/no spaces/)).toBeTruthy();
    fireEvent.change(q, { target: { value: "urgent" } });
    fireEvent.click(screen.getByRole("button", { name: "Create tag “urgent”" }));
    expect(client.tag).toHaveBeenCalledWith([expect.objectContaining({ id: "1" })], "add", "urgent");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getAllByRole("option")[0]!.textContent).toContain("urgent");
  });

  it("folders: create inside, rename and delete (with confirmation) from the folder menu", async () => {
    const client = fakeClient({ folder: vi.fn(async () => ({ ok: true, folder: "aa" })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Invoices" }), { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: /New folder inside/ }));
    const name = screen.getByLabelText("Folder name");
    fireEvent.change(name, { target: { value: "a/b" } });
    expect(screen.getByText(/can't contain/)).toBeTruthy();
    fireEvent.change(name, { target: { value: "2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "create", { name: "2026", parent: "496e766f69636573" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Invoices" }), { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete folder/ }));
    expect(client.folder).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete folder" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "delete", { folder: "496e766f69636573" }));
  });
});

describe("settings screen", () => {
  const openSettings = async () => {
    fireEvent.click(await screen.findByRole("button", { name: /alex/ }));
    fireEvent.click(screen.getByRole("button", { name: "All settings" }));
    return screen.getByRole("navigation", { name: "Settings" });
  };

  it("opens from the profile menu, changes the address, and goes back to mail", async () => {
    render(<App client={fakeClient()} />);
    await openSettings();
    expect(screen.getByRole("heading", { level: 2, name: "Appearance" })).toBeTruthy();
    expect(window.location.hash).toBe("#settings");
    fireEvent.click(screen.getByRole("button", { name: "Accounts and servers" }));
    expect(window.location.hash).toBe("#settings/accounts");
    fireEvent.click(screen.getByRole("button", { name: "Back to mail" }));
    expect(window.location.hash).toBe("");
    expect(await screen.findByRole("region", { name: "Messages" })).toBeTruthy();
  });

  it("opens straight to a section from the address, and Escape returns to mail", async () => {
    history.replaceState(null, "", "#settings/reading");
    render(<App client={fakeClient()} />);
    const h = await screen.findByRole("heading", { level: 2, name: "Reading" });
    fireEvent.keyDown(h, { key: "Escape" });
    expect(window.location.hash).toBe("");
  });

  it("ignores unknown sections in the address", async () => {
    history.replaceState(null, "", "#settings/evil");
    render(<App client={fakeClient()} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Appearance" })).toBeTruthy();
  });

  it("appearance applies at once on this device", async () => {
    render(<App client={fakeClient()} />);
    await openSettings();
    fireEvent.click(screen.getByRole("radio", { name: "Larger" }));
    expect(document.documentElement.dataset.size).toBe("larger");
    fireEvent.click(screen.getByRole("radio", { name: /Compact/ }));
    expect(document.documentElement.dataset.view).toBe("compact");
    expect(JSON.parse(localStorage.getItem("modern.prefs")!).textSize).toBe("larger");
  });

  it("lists only sections whose Cypht page exists, and search narrows them", async () => {
    render(<App client={fakeClient()} />);
    const nav = await openSettings();
    expect(within(nav).queryByRole("button", { name: "PGP keys" })).toBeNull();
    expect(within(nav).queryByRole("button", { name: "Calendar" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), { target: { value: "block" } });
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["Back to mail", "Filters and blocked senders"]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), { target: { value: "zzz" } });
    expect(within(nav).getByText(/No settings match/)).toBeTruthy();
  });

  it("account colour and monogram are saved in Cypht settings", async () => {
    const client = fakeClient();
    history.replaceState(null, "", "#settings/accounts");
    render(<App client={client} />);
    fireEvent.click(await screen.findByRole("radio", { name: "Teal" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ account_style: { work: { color: "teal" } } }));
    const mono = screen.getByRole("textbox", { name: "Monogram" });
    fireEvent.change(mono, { target: { value: "x<9!" } });
    expect((mono as HTMLInputElement).value).toBe("X9");
    fireEvent.blur(mono);
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ account_style: { work: { color: "teal", mono: "X9" } } }));
    const list = screen.getByRole("listbox", { name: "Accounts" });
    expect(within(list).getAllByRole("option")[0]!.textContent).toMatch(/^X9Work/);
  });

  it("reorders accounts with Alt+Arrow and saves the order", async () => {
    const client = fakeClient();
    history.replaceState(null, "", "#settings/accounts");
    render(<App client={client} />);
    const first = (await screen.findAllByRole("option"))[0]!;
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ account_order: ["studio", "work"] }));
  });

  it("tests the connection and shows each server's result", async () => {
    const client = fakeClient();
    history.replaceState(null, "", "#settings/accounts");
    render(<App client={client} />);
    fireEvent.click(await screen.findByRole("option", { name: /Studio/ }));
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(/imap\.lab\.test:993, TLS/)).toBeTruthy();
    expect(client.test).toHaveBeenCalledWith("studio");
    expect(screen.getByText("Connected, but the server refused the sign-in")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit server or password in Cypht" }).getAttribute("href")).toBe("?page=servers");
  });

  it("removes a sender whose images always show", async () => {
    const client = fakeClient({ settings: vi.fn(async (patch?: object) => ({ account_order: [], favorites: [], image_senders: ["a@lab.test", "b@lab.test"], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false, ...(patch ?? {}) })) });
    history.replaceState(null, "", "#settings/reading");
    render(<App client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop showing images from a@lab.test" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ image_senders: ["b@lab.test"] }));
  });

  it("mail shortcuts are off while settings are open", async () => {
    const client = fakeClient();
    history.replaceState(null, "", "#settings");
    render(<App client={client} />);
    await screen.findByRole("heading", { level: 2, name: "Appearance" });
    await waitFor(() => expect(client.list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    fireEvent.keyDown(window, { key: "e" });
    fireEvent.keyDown(window, { key: "#" });
    expect(client.move).not.toHaveBeenCalled();
  });
});

describe("signatures in the composer", () => {
  const sigEl = (dlg: HTMLElement) => dlg.querySelector<HTMLElement>("[data-sig]")!;
  it("adds the identity's signature above the quote and sends it with its line breaks", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "r" });
    const dlg = await screen.findByRole("dialog", { name: "Reply" });
    expect(sigEl(dlg).innerHTML).toBe('<b>Alex</b><br>Work<br><a href="https://work.example">work.example</a>');
    fireEvent.keyDown(dlg, { key: "Enter", metaKey: true });
    await vi.advanceTimersByTimeAsync(5100);
    const body: string = (client.send as ReturnType<typeof vi.fn>).mock.calls[0]![0].body;
    expect(body).toContain("**Alex**  \nWork  \n[work.example](https://work.example)");
    expect(body.indexOf("**Alex**")).toBeLessThan(body.indexOf("> Hi"));
    expect(body.match(/Alex/g)).toHaveLength(1);
    vi.useRealTimers();
  });

  it("changing the sender swaps an untouched signature", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.change(within(dlg).getByLabelText("From"), { target: { value: "s2.1" } });
    expect(sigEl(dlg).innerHTML).toBe("Alex M.<br>Studio &amp; Co");
    expect(dlg.querySelectorAll("[data-sig]")).toHaveLength(1);
    fireEvent.change(within(dlg).getByLabelText("From"), { target: { value: "s1.1" } });
    expect(sigEl(dlg).textContent).toBe("AlexWorkwork.example");
  });

  it("keeps a signature you edited when the sender changes, and says so", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    sigEl(dlg).append(" (mobile)");
    fireEvent.change(within(dlg).getByLabelText("From"), { target: { value: "s2.1" } });
    expect(sigEl(dlg).textContent).toContain("(mobile)");
    expect(within(dlg).getByRole("status").textContent).toMatch(/edited signature was kept/);
  });

  it("plain-text mode uses the text version and swaps it the same way", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(within(dlg).getByRole("button", { name: "Plain text" }));
    const ta = within(dlg).getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
    expect(ta.value.match(/Alex/g)).toHaveLength(1);
    expect(ta.value).toContain("Alex\nWork\nwork.example");
    fireEvent.change(within(dlg).getByLabelText("From"), { target: { value: "s2.1" } });
    expect(ta.value).toContain("Alex M.\nStudio & Co");
    expect(ta.value).not.toContain("Work");
    vi.restoreAllMocks();
  });
});

describe("signature editor in settings", () => {
  it("saves in Cypht's current format and shows what was stored", async () => {
    const client = fakeClient();
    history.replaceState(null, "", "#settings/identities");
    render(<App client={client} />);
    const box = await screen.findByRole("textbox", { name: "Signature for Work <work@lab.test>" });
    expect(box.innerHTML).toBe('<b>Alex</b><br>Work<br><a href="https://work.example">work.example</a>');
    const save = screen.getAllByRole("button", { name: "Save signature" })[0] as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    box.innerHTML = "<b>Alex Morgan</b><br>Work";
    fireEvent.input(box);
    fireEvent.click(save);
    await waitFor(() => expect(client.saveSignature).toHaveBeenCalledWith("pwork", "html", "<b>Alex Morgan</b><br>Work"));
    expect(await screen.findByText(/Saved\. Cypht keeps it/)).toBeTruthy();
  });

  it("says when a stored signature's format differs from Cypht's current setting", async () => {
    history.replaceState(null, "", "#settings/identities");
    render(<App client={fakeClient()} />);
    fireEvent.click(within(await screen.findByRole("listbox", { name: "Identities" })).getByRole("option", { name: /Studio/ }));
    expect(await screen.findByText(/saved as plain text, but Cypht now sends formatted mail/)).toBeTruthy();
  });

  it("asks you to reload when the format changed elsewhere, keeping your text", async () => {
    const client = fakeClient({ saveSignature: vi.fn(async () => { throw new ApiError("server", "format_changed"); }) });
    history.replaceState(null, "", "#settings/identities");
    render(<App client={client} />);
    const box = await screen.findByRole("textbox", { name: "Signature for Work <work@lab.test>" });
    box.innerHTML = "mine"; fireEvent.input(box);
    fireEvent.click(screen.getAllByRole("button", { name: "Save signature" })[0]!);
    expect(await screen.findByText(/outgoing mail format changed/)).toBeTruthy();
    expect(box.innerHTML).toBe("mine");
  });
});

describe("identities in settings", () => {
  const open = async (client = fakeClient()) => {
    history.replaceState(null, "", "#settings/identities");
    render(<App client={client} />);
    await screen.findByRole("listbox", { name: "Identities" });
    return client;
  };
  it("lists identities with the default marked, and selects by background", async () => {
    await open();
    const rows = within(screen.getByRole("listbox", { name: "Identities" })).getAllByRole("option");
    expect(rows.map((r) => r.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(rows[0]!.textContent).toMatch(/Default/);
  });
  it("saves a changed field on blur, sending every field and no signature", async () => {
    const client = await open();
    const reply = await screen.findByRole("textbox", { name: "Reply-to" });
    fireEvent.change(reply, { target: { value: "r@lab.test" } });
    expect(client.saveIdentity).not.toHaveBeenCalled();
    fireEvent.blur(reply);
    await waitFor(() => expect(client.saveIdentity).toHaveBeenCalledWith({ name: "Work", address: "work@lab.test", replyto: "r@lab.test", account: "work", smtp: "smtp1", remark: "" }, "pwork"));
  });
  it("requires a name, address and reply-to: an empty one is not saved", async () => {
    const client = await open();
    const reply = await screen.findByRole("textbox", { name: "Reply-to" });
    fireEvent.change(reply, { target: { value: "  " } });
    fireEvent.blur(reply);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Reply-to is required/);
    expect(client.saveIdentity).not.toHaveBeenCalled();
    expect((reply as HTMLInputElement).value).toBe("work@lab.test");
  });
  it("does not save an unchanged field", async () => {
    const client = await open();
    fireEvent.blur(await screen.findByRole("textbox", { name: "Name" }));
    expect(client.saveIdentity).not.toHaveBeenCalled();
  });
  it("sets the default and deletes after a confirmation", async () => {
    const client = await open();
    fireEvent.click(within(screen.getByRole("listbox", { name: "Identities" })).getAllByRole("option")[1]!);
    fireEvent.click(await screen.findByRole("button", { name: "Use as default" }));
    await waitFor(() => expect(client.identityAction).toHaveBeenCalledWith("default", "pstudio"));
    fireEvent.click(screen.getByRole("button", { name: "Delete identity" }));
    expect(client.identityAction).not.toHaveBeenCalledWith("delete", "pstudio");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(client.identityAction).toHaveBeenCalledWith("delete", "pstudio"));
  });
  it("disables delete for a locked identity", async () => {
    const client = fakeClient({ identitiesWithFormat: vi.fn(async () => ({ identities: fakeIds().map((i) => ({ ...i, locked: true })) as Identity[], format: "html" as const, smtp: [] })) });
    await open(client);
    expect((screen.getByRole("button", { name: "Delete identity" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("explains a refused change in words", async () => {
    await open(fakeClient({ saveIdentity: vi.fn(async () => { throw new ApiError("server", "duplicate"); }) }));
    const n = await screen.findByRole("textbox", { name: "Address" });
    fireEvent.change(n, { target: { value: "x@lab.test" } }); fireEvent.blur(n);
    expect((await screen.findByRole("alert")).textContent).toMatch(/already uses that address/);
  });
});

describe("drafts and attachments", () => {
  const draftsAcct = (): Account => {
    const a = acct("work", "Work");
    a.folders.push({ path: "Drafts", path_hex: "447261667473", name: "Drafts", parent: null, depth: 0, under: null, level: 0, role: "drafts", selectable: true, unread: 0, total: 1 });
    return a;
  };
  const draftClient = () => {
    const d = row("77", "work", "Me", "Proposal (draft)");
    d.folder = "447261667473"; d.draft = true;
    return fakeClient({
      accounts: vi.fn(async () => [draftsAcct(), acct("studio", "Studio")]),
      list: vi.fn(async () => ({ messages: [d], nextCursor: null, total: 1, unavailable: [] })),
      message: vi.fn(async (): Promise<Message> => ({ id: "77", account: "work", folder: "447261667473", uid: "77", subject: "Proposal (draft)",
        sender_verified: false, from: { name: "Work", email: "work@lab.test" }, to: [{ name: "Maya Chen", email: "maya@lab.test" }], cc: [], bcc: [{ name: "", email: "archive@lab.test" }],
        reply_to: [], date: null, message_id: "<d@x>", in_reply_to: "<orig@x>", html: null,
        text: "Hi **Maya**,\n\nThe revised [proposal](https://work.example) is attached.\n\nAlex  \nWork",
        remote_resources_blocked: 0, attachments: [{ part: "0.2", name: "Proposal.pdf", mime: "application/pdf", size: 10, inline: false }, { part: "0.3", name: "logo.png", mime: "image/png", size: 5, inline: true }] })),
    });
  };

  it("reopens a draft with its recipients, text, formatting and attachments, and saving replaces it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const client = draftClient();
    render(<App client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit draft" }));
    const dlg = await screen.findByRole("dialog", { name: "Draft" });
    expect(within(dlg).getByText("Maya Chen")).toBeTruthy();
    expect(within(dlg).getByText("archive@lab.test")).toBeTruthy();
    expect((within(dlg).getByLabelText("Subject") as HTMLInputElement).value).toBe("Proposal (draft)");
    const ed = within(dlg).getByRole("textbox", { name: "Message" });
    expect(ed.innerHTML).toBe('<div>Hi <b>Maya</b>,</div><div>The revised <a href="https://work.example">proposal</a> is attached.</div><div>Alex<br>Work</div>');
    expect(ed.querySelectorAll("[data-sig]")).toHaveLength(0);
    await waitFor(() => expect(client.reattach).toHaveBeenCalledWith(expect.objectContaining({ uid: "77" }), ["0.2"]));
    expect(await within(dlg).findByText("copy-0.2.pdf")).toBeTruthy();
    fireEvent.input(ed);
    await vi.advanceTimersByTimeAsync(4500);
    await waitFor(() => expect(client.saveDraft).toHaveBeenCalled());
    const saved = (client.saveDraft as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(saved).toMatchObject({ draftId: 77, identity: "s1.1", bcc: "archive@lab.test", inReplyTo: "<orig@x>", attachments: ["copy-0.2.pdf"] });   // kept for sending
    expect(saved.body).toBe("Hi **Maya**,\n\nThe revised [proposal](https://work.example) is attached.\n\nAlex  \nWork");
    vi.useRealTimers();
  });

  it("forward brings the original's attachments, and won't send until they're in", async () => {
    let finish: (v: { part: string; ok: boolean; name: string; size: number }[]) => void = () => undefined;
    const client = fakeClient({ reattach: vi.fn(() => new Promise((r) => { finish = r; })) as Client["reattach"] });
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "f" });
    const dlg = await screen.findByRole("dialog", { name: "Forward" });
    expect(within(dlg).getByText(/Adding 1 attachment from the original/)).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText("To"), { target: { value: "emma@lab.test," } });
    fireEvent.change(within(dlg).getByLabelText("Subject"), { target: { value: "Fwd: s" } });
    fireEvent.keyDown(dlg, { key: "Enter", metaKey: true });
    expect(within(dlg).getByText(/still being added/)).toBeTruthy();
    expect(client.send).not.toHaveBeenCalled();
    finish([{ part: "0.2", ok: false, name: "", size: 0 }]);
    expect(await within(dlg).findByText(/1 attachment from the original couldn't be added/)).toBeTruthy();
  });

  it("downloads and previews attachments", async () => {
    const created: string[] = [];
    URL.createObjectURL = vi.fn(() => { created.push("blob:x"); return "blob:x"; });
    URL.revokeObjectURL = vi.fn();
    const client = fakeClient();
    render(<App client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Download Proposal.pdf" }));
    await waitFor(() => expect(client.downloadPart).toHaveBeenCalledWith(expect.objectContaining({ uid: "1" }), "0.2"));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Preview Proposal.pdf" })).toBeNull();
  });
});

describe("your replies in conversations", () => {
  it("adds your sent replies to the conversation, in date order", async () => {
    const orig = row("1", "work", "Maya Chen", "Proposal", false); orig.message_id = "<orig@x>"; orig.date = "2026-12-20T09:00:00Z";
    const mine = row("s9", "work", "Work", "Re: Proposal"); mine.folder = "53656e74"; mine.date = "2026-12-20T10:00:00Z"; mine.preview = "Thanks, Maya";
    const client = fakeClient({
      list: vi.fn(async () => ({ messages: [orig], nextCursor: null, total: 1, unavailable: [] })),
      related: vi.fn(async () => [mine]),
    });
    render(<App client={client} />);
    const replies = await screen.findByRole("list", { name: "Your reply" });
    expect(within(replies).getByText("You, from Work")).toBeTruthy();
    expect(within(replies).getByText("Thanks, Maya")).toBeTruthy();
    expect(client.related).toHaveBeenCalledWith(["<orig@x>"]);
  });
});

describe("recipient suggestions from contacts", () => {
  it("suggests address-book contacts and keeps a name with a comma together", async () => {
    render(<App client={fakeClient()} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.change(within(dlg).getByLabelText("To"), { target: { value: "che" } });
    const sug = await within(dlg).findByRole("option", { name: '"Chen, Maya" <maya.chen@lab.test>' });
    fireEvent.mouseDown(sug);
    expect(within(dlg).getByText("Chen, Maya")).toBeTruthy();
    expect(within(dlg).queryByText(/Not a valid/)).toBeNull();
  });
});

describe("account chips", () => {
  it("shows one account's mail instantly, and Cmd-click adds more", async () => {
    render(<App client={fakeClient()} />);
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    const chips = screen.getByRole("group", { name: "Show accounts" });
    fireEvent.click(within(chips).getByRole("button", { name: "Work" }));
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(within(chips).getByRole("button", { name: "Studio" }), { metaKey: true });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.click(within(chips).getByRole("button", { name: "All" }));
    expect(within(chips).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("snooze", () => {
  it("snoozes with b, leaves the list at once, and Undo brings it back now", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    expect(client.wake).toHaveBeenCalledWith();   // due mail comes back when the app opens
    fireEvent.keyDown(window, { key: "b" });
    const dlg = screen.getByRole("dialog", { name: /Snooze message until/ });
    fireEvent.click(within(dlg).getByRole("button", { name: /Tomorrow morning/ }));
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await waitFor(() => expect(client.snooze).toHaveBeenCalled());
    const [items, until] = (client.snooze as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(items.map((m: ListMessage) => m.id)).toEqual(["1"]);
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0);
    expect(until).toBe(t.toISOString().replace(/[-:T]/g, "").slice(0, 12));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(client.wake).toHaveBeenCalledWith([{ account: "work", folder: "536e6f6f7a6564", uid: "1" }]));
  });

  it("puts the message back if the server refuses", async () => {
    const client = fakeClient({ snooze: vi.fn(async () => [{ from: "work:494e424f58:1", ok: false }]) as Client["snooze"] });
    render(<App client={client} />);
    await screen.findByText("Hi");
    fireEvent.keyDown(window, { key: "b" });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Next week/ }));
    expect(await screen.findByText(/Couldn't snooze/)).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });
});

describe("send later", () => {
  const compose = async () => {
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.change(within(dlg).getByLabelText("To"), { target: { value: "emma@lab.test," } });
    fireEvent.change(within(dlg).getByLabelText("Subject"), { target: { value: "Tomorrow" } });
    return dlg;
  };
  it("schedules through Cypht's Scheduled folder and never replaces a draft inside it", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByRole("option");
    expect(client.sendScheduled).toHaveBeenCalled();
    const dlg = await compose();
    fireEvent.click(within(dlg).getByRole("button", { name: "Send later" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send later" })).getByRole("button", { name: /Tomorrow morning/ }));
    await waitFor(() => expect(client.saveDraft).toHaveBeenCalled());
    const arg = (client.saveDraft as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0);
    expect(arg).toMatchObject({ to: "emma@lab.test", draftId: null, schedule: t.toISOString().slice(0, 16) + ":00Z" });
    expect(await screen.findByText(/^Scheduled for/)).toBeTruthy();
    expect(client.send).not.toHaveBeenCalled();
  });
  it("won't schedule with Bcc recipients", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByRole("option");
    const dlg = await compose();
    fireEvent.click(within(dlg).getByRole("button", { name: "Cc and Bcc" }));
    fireEvent.change(within(dlg).getByLabelText("Bcc"), { target: { value: "hidden@lab.test," } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Send later" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Send later" })).getByRole("button", { name: /Next week/ }));
    expect(await within(dlg).findByText(/Remove the Bcc recipients to send later/)).toBeTruthy();
    expect(client.saveDraft).not.toHaveBeenCalledWith(expect.objectContaining({ schedule: expect.anything() }));
  });
});

describe("reading pane and swipe settings", () => {
  it("reading pane off: the list fills the window and a message opens on its own", async () => {
    localStorage.setItem("modern.prefs", JSON.stringify({ readingPane: "off" }));
    render(<App client={fakeClient()} />);
    const opts = await screen.findAllByRole("option");
    expect(document.querySelector(".shell")!.getAttribute("data-reading")).toBe("off");
    expect(document.querySelector(".shell")!.getAttribute("data-pane")).toBe("list");
    fireEvent.click(opts[0]!);
    expect(document.querySelector(".shell")!.getAttribute("data-pane")).toBe("reader");
  });
  it("swipe actions are chosen in settings", async () => {
    history.replaceState(null, "", "#settings/reading");
    render(<App client={fakeClient()} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Swipe left" }), { target: { value: "snooze" } });
    expect(JSON.parse(localStorage.getItem("modern.prefs")!).swipeLeft).toBe("snooze");
  });
});

describe("block sender", () => {
  const openMenu = async () => {
    const opts = await screen.findAllByRole("option");
    fireEvent.contextMenu(opts[0]!, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: /Block sender/ }));
  };
  it("checks the list first, blocks, and Undo unblocks", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await openMenu();
    const dlg = await screen.findByRole("dialog", { name: "Block x@lab.test?" });
    expect(client.block).toHaveBeenCalledWith(expect.objectContaining({ uid: "1" }), "status", "sender");
    fireEvent.click(within(dlg).getByRole("button", { name: "Block sender" }));
    await waitFor(() => expect(client.block).toHaveBeenCalledWith(expect.objectContaining({ uid: "1" }), "block", "sender"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(client.block).toHaveBeenCalledWith(expect.objectContaining({ uid: "1" }), "unblock", "sender"));
  });
  it("offers Unblock for a blocked sender, never Block", async () => {
    const client = fakeClient({ block: vi.fn(async (_m: unknown, _a: string, scope: string) => ({ sender: "x@lab.test", target: scope === "domain" ? "*@lab.test" : "x@lab.test", blocked: scope === "sender", changed: false })) as Client["block"] });
    render(<App client={client} />);
    await openMenu();
    const dlg = await screen.findByRole("dialog", { name: "x@lab.test is blocked" });
    expect(within(dlg).queryByRole("button", { name: "Block sender" })).toBeNull();
    expect(within(dlg).getByRole("button", { name: "Unblock sender" })).toBeTruthy();
  });
  it("explains when the account has no Sieve", async () => {
    const client = fakeClient({ block: vi.fn(async () => { throw new ApiError("server", "no_sieve"); }) as Client["block"] });
    render(<App client={client} />);
    await openMenu();
    expect(await screen.findByText(/Blocking needs Sieve filters on this account/)).toBeTruthy();
  });
  it("says so when the server refuses the address", async () => {
    const client = fakeClient({ block: vi.fn(async () => { throw new ApiError("server", "bad_sender"); }) as Client["block"] });
    render(<App client={client} />);
    await openMenu();
    expect(await screen.findByText("This address can't be blocked")).toBeTruthy();
  });
});

describe("pasting images", () => {
  it("a pasted screenshot becomes an attachment, two at once both stay", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.keyDown(window, { key: "c" });
    const dlg = await screen.findByRole("dialog", { name: "New message" });
    const ed = within(dlg).getByRole("textbox", { name: "Message" });
    const png = new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
    fireEvent.paste(ed, { clipboardData: { files: [png, png], getData: () => "" } });
    await waitFor(() => expect(client.attach).toHaveBeenCalledTimes(2));
    expect((client.attach as ReturnType<typeof vi.fn>).mock.calls[0]![0].name).toMatch(/^Pasted image .*-1\.png$/);
    await waitFor(() => expect(within(dlg).getAllByText(/^Pasted image/)).toHaveLength(2));
  });
});

describe("folders in settings", () => {
  const open = async (client = fakeClient()) => {
    history.replaceState(null, "", "#settings/folders");
    render(<App client={client} />);
    await screen.findByRole("list", { name: "Folders" });
    return client;
  };
  const row = (name: string) => screen.getByRole("listitem", { name: new RegExp(`^${name}`) });
  it("shows the tree with roles, and subscribes and unsubscribes from the checkbox", async () => {
    const client = await open();
    const rows = within(screen.getByRole("list", { name: "Folders" })).getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("data-folder"))).toEqual(["494e424f58", "53656e74", "50", "5032", "46"]);
    expect(row("Sent").textContent).toMatch(/Sent/);
    expect((screen.getByRole("checkbox", { name: "Subscribe to Projects" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Subscribe to Projects" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "subscribe", { folder: "50" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Subscribe to Phase 3" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "unsubscribe", { folder: "5032" }));
  });
  it("has an account choice when there is more than one account, and reloads for the other", async () => {
    const client = await open();
    fireEvent.change(screen.getByRole("combobox", { name: "Account" }), { target: { value: "studio" } });
    await waitFor(() => expect(client.folders).toHaveBeenCalledWith("studio"));
  });
  it("opens the row menu on Shift+F10 with Use as in a submenu, and sends the Cypht role word", async () => {
    const client = await open();
    const r = row("Sent"); r.focus();
    fireEvent.keyDown(r, { key: "F10", shiftKey: true });
    const menu = await screen.findByRole("menu", { name: "Folder Sent" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Rename…", "New subfolder…", "Use as›", "Delete…"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Use as/ }));
    const sub = await screen.findByRole("menu", { name: "Use as" });
    expect(within(sub).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Sent", "Drafts", "Trash", "Archive", "Junk", "None"]);
    fireEvent.click(within(sub).getByRole("menuitem", { name: "Drafts" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "special", { folder: "53656e74", role: "draft" }));
  });
  it("opens the same menu on right click; None clears the role it has", async () => {
    const client = await open();
    fireEvent.contextMenu(row("Sent"), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Use as/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "None" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "unspecial", { role: "sent" }));
  });
  it("renames, makes a subfolder, and asks before deleting “and its subfolders”", async () => {
    const client = await open();
    fireEvent.contextMenu(row("Phase 3"), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    fireEvent.change(await screen.findByLabelText("Folder name"), { target: { value: "Phase 4" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "rename", { folder: "5032", name: "Phase 4" }));
    fireEvent.contextMenu(row("Projects"), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "New subfolder…" }));
    fireEvent.change(await screen.findByLabelText("Folder name"), { target: { value: "Phase 5" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "create", { name: "Phase 5", parent: "50" }));
    fireEvent.contextMenu(row("Projects"), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete…" }));
    expect(await screen.findByText(/and its subfolders/)).toBeTruthy();
    expect(client.folder).not.toHaveBeenCalledWith("work", "delete", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Delete folder" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "delete", { folder: "50" }));
  });
  it("won't offer Rename or Delete on the Inbox, or Delete where a Sieve filter points", async () => {
    await open();
    fireEvent.contextMenu(row("INBOX"), { clientX: 10, clientY: 10 });
    expect(((await screen.findByRole("menuitem", { name: "Rename…" })) as HTMLElement).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Delete…" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.contextMenu(row("Filtered"), { clientX: 10, clientY: 10 });
    expect((await screen.findByRole("menuitem", { name: "Delete…" })).getAttribute("aria-disabled")).toBe("true");
  });
  it("detects special folders and says why a refused change failed", async () => {
    const client = await open(fakeClient({ folder: vi.fn(async () => ({ ok: false, error: "sieve_used" })) }));
    fireEvent.click(screen.getByRole("button", { name: "Detect special folders" }));
    await waitFor(() => expect(client.folder).toHaveBeenCalledWith("work", "detect"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Sieve filter/);
  });
  it("says a folder with that name already exists", async () => {
    await open(fakeClient({ folder: vi.fn(async () => ({ ok: false, error: "exists" })) }));
    fireEvent.click(screen.getByRole("button", { name: "Detect special folders" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already exists/);
  });
  it("says clearly when Sieve could not be read, so nothing was deleted", async () => {
    await open(fakeClient({ folder: vi.fn(async () => ({ ok: false, error: "sieve_unavailable" })) }));
    fireEvent.click(screen.getByRole("button", { name: "Detect special folders" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/nothing was deleted/);
  });
  it("saves the only-subscribed setting, refreshes the sidebar, and still lists every folder here", async () => {
    const client = await open();
    const before = (client.accounts as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(screen.getByRole("checkbox", { name: "Show only subscribed folders in the sidebar" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ only_subscribed_folders: true }));
    await waitFor(() => expect((client.accounts as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before));
    const names = within(screen.getByRole("list", { name: "Folders" })).getAllByRole("listitem").map((r) => r.getAttribute("data-folder"));
    expect(names).toEqual(["494e424f58", "53656e74", "50", "5032", "46"]);
  });
});

describe("shortcuts and highlights", () => {
  const withSettings = (extra: object) => fakeClient({
    settings: vi.fn(async (patch?: object) => ({ account_order: [], favorites: [], image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: !!patch, ...extra, ...(patch ?? {}) })),
  });
  const openSection = async (id: string, client = fakeClient()) => {
    history.replaceState(null, "", `#settings/${id}`);
    render(<App client={client} />);
    await screen.findByRole("heading", { name: id === "shortcuts" ? "Keyboard shortcuts" : "Highlights", level: 2 });
    return client;
  };
  const key = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}:`) });

  it("rebinds a shortcut: select the row, press the key", async () => {
    const client = await openSection("shortcuts");
    fireEvent.click(key("Archive"));
    expect(key("Archive").textContent).toBe("Press a key…");
    fireEvent.keyDown(key("Archive"), { key: "q" });
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ shortcuts: { archive: "q" } }));
    expect(await screen.findByRole("button", { name: "Reset Archive to e" })).toBeTruthy();
    expect(key("Archive").textContent).toBe("q");
  });
  it("says which action uses a key, keeps waiting, and Esc cancels without closing Settings", async () => {
    const client = await openSection("shortcuts");
    fireEvent.click(key("Reply"));
    fireEvent.keyDown(key("Reply"), { key: "e" });
    expect((await screen.findByRole("alert")).textContent).toBe("Already used by Archive. Press another key or Esc.");
    expect(key("Reply").textContent).toBe("Press a key…");
    fireEvent.keyDown(key("Reply"), { key: "Control", ctrlKey: true });          // a modifier alone waits
    fireEvent.keyDown(key("Reply"), { key: "w", ctrlKey: true });
    expect((await screen.findByRole("alert")).textContent).toMatch(/keeps that key/);
    fireEvent.keyDown(key("Reply"), { key: "Escape" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(key("Reply").textContent).toBe("r");
    expect(screen.getByRole("heading", { name: "Keyboard shortcuts", level: 2 })).toBeTruthy();
    expect(client.settings).not.toHaveBeenCalledWith(expect.objectContaining({ shortcuts: expect.anything() }));
  });
  it("shows Reset only for a changed row, and Reset puts the default back", async () => {
    const client = await openSection("shortcuts", withSettings({ shortcuts: { archive: "q" } }));
    await screen.findByRole("button", { name: "Reset Archive to e" });
    expect(screen.getAllByRole("button", { name: /^Reset / })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Reset Archive to e" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ shortcuts: {} }));
  });
  it("the saved map drives the keyboard in the mail list", async () => {
    const client = withSettings({ shortcuts: { archive: "q" } });
    render(<App client={client} />);
    await screen.findByText("Hi");
    await waitFor(() => expect(client.settings).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    fireEvent.keyDown(window, { key: "e" });
    expect(client.move).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "q" });
    expect(client.move).toHaveBeenCalledWith("archive", [expect.objectContaining({ id: "1" })], undefined);
  });
  it("adds and deletes highlight rules, one line each", async () => {
    const client = await openSection("highlights", withSettings({ highlights: [{ match: "tag", value: "work", style: "tag" }] }));
    expect(within(screen.getByRole("list", { name: "Highlight rules" })).getByText("Tag contains work → tag")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Type the text/);
    fireEvent.change(screen.getByLabelText("Contains"), { target: { value: " billing " } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ highlights: [{ match: "tag", value: "work", style: "tag" }, { match: "from", value: "billing", style: "bold" }] }));
    expect(await screen.findByText("From contains billing → bold")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete rule: Tag contains work → tag" }));
    await waitFor(() => expect(client.settings).toHaveBeenLastCalledWith({ highlights: [{ match: "from", value: "billing", style: "bold" }] }));
  });
  it("makes matching rows bold or tagged in the mail list", async () => {
    const client = withSettings({ highlights: [{ match: "from", value: "maya", style: "bold" }, { match: "from", value: "sam", style: "tag" }] });
    const msgs = [row("1", "work", "Maya Chen", "A"), row("2", "studio", "Sam", "B"), row("3", "studio", "Lee", "C")];
    render(<App client={{ ...client, list: vi.fn(async () => ({ messages: msgs, nextCursor: null, total: 3, unavailable: [] })) } as Client} />);
    await waitFor(() => expect(document.querySelector(".row.hl-bold")).toBeTruthy());
    const rows = screen.getAllByRole("option");
    expect(rows[0]!.className).toContain("hl-bold");
    expect(rows[0]!.textContent).toContain("Highlighted.");
    expect(rows[1]!.className).not.toContain("hl-bold");
    expect(within(rows[1]!).getByText("sam").className).toContain("hl-chip");
    expect(rows[2]!.className).not.toContain("hl-bold");
    expect(rows[2]!.querySelector(".hl-chip")).toBeNull();
  });

  it("save dialog: byte limit, and bad_request / logged_out get their own text", async () => {
    const { ApiError } = await import("./api");
    const save = vi.fn().mockRejectedValueOnce(new ApiError("logged_out")).mockRejectedValueOnce(new ApiError("bad_request"));
    const { SaveDialog } = await import("./SaveBar");
    render(<SaveDialog client={{ save }} pageKey="k" signOut={false} onClose={() => {}} onSaved={() => {}} />);
    const input = screen.getByLabelText("Password");
    fireEvent.change(input, { target: { value: "é".repeat(501) } });   // 501 chars, 1002 bytes
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText(/limit is 1000 bytes/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "pw" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText(/session has ended/)).toBeTruthy();
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText(/did not accept/)).toBeTruthy();
  });

  const folderLabel = (name: string) => screen.getByText(name, { selector: ".tree-row .nav-label" });

  it("folder tree: only the first level shows, opening is remembered per folder and kept when a parent closes again", async () => {
    const client = fakeClient({ accounts: vi.fn(async () => [treeAcct(), acct("studio", "Studio")]) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    expect(folderLabel("Projects")).toBeTruthy();
    expect(screen.queryByText("2027", { selector: ".tree-row .nav-label" })).toBeNull();   // second level hidden
    fireEvent.click(screen.getByRole("button", { name: "Show folders in Projects" }));
    expect(folderLabel("2027")).toBeTruthy();
    expect(screen.queryByText("Notes", { selector: ".tree-row .nav-label" })).toBeNull();  // third level still hidden
    expect(JSON.parse(localStorage.getItem("modern.prefs") ?? "{}").openFolders).toEqual(["work:50726f6a65637473"]);
    fireEvent.click(screen.getByRole("button", { name: "Show folders in 2027" }));
    expect(folderLabel("Notes")).toBeTruthy();
    // closing the parent keeps the deeper entries, so they come back as they were
    fireEvent.click(screen.getByRole("button", { name: "Hide folders in Projects" }));
    expect(screen.queryByText("2027", { selector: ".tree-row .nav-label" })).toBeNull();
    expect(JSON.parse(localStorage.getItem("modern.prefs") ?? "{}").openFolders).toEqual(["work:50726f6a656374732f32303237"]);
    fireEvent.click(screen.getByRole("button", { name: "Show folders in Projects" }));
    expect(folderLabel("Notes")).toBeTruthy();
  });

  it("a non-selectable folder is a plain label; a closed folder with unread below carries the mark", async () => {
    const client = fakeClient({ accounts: vi.fn(async () => [treeAcct(), acct("studio", "Studio")]) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    const server = folderLabel("Server").closest(".tree-row") as HTMLElement;
    expect(server.querySelector(".folder-label")).toBeTruthy();                              // a span
    expect(server.querySelectorAll("button")).toHaveLength(1);                               // only its chevron: no click, no menu
    expect(within(server).getByLabelText("Unread mail inside")).toBeTruthy();                // Cache is unread below
    expect(server.querySelector(".count")?.textContent).toBe("3");                          // its own count stays
    fireEvent.click(within(server).getByRole("button", { name: "Show folders in Server" })); // its chevron works
    expect(folderLabel("Cache")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show folders in Projects" }));
    const p2027 = folderLabel("2027").closest(".tree-row") as HTMLElement;
    expect(p2027.querySelector(".unread-in")).toBeNull();                                    // nothing unread under 2027
    expect(p2027.querySelector(".count")?.textContent).toBe("2");
  });

  it("the folder picker indents by the shown level", async () => {
    const client = fakeClient({ accounts: vi.fn(async () => [treeAcct(), acct("studio", "Studio")]) });
    render(<App client={client} />);
    fireEvent.contextMenu((await screen.findAllByRole("option"))[0]!, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: /Move to…/ }));
    const dialog = screen.getByRole("dialog", { name: "Move to folder" });
    const ind = (label: string) => (within(dialog).getByText(label) as unknown as HTMLElement).style.paddingLeft;
    expect(ind("Projects")).toBe("0px");
    expect(ind("2027")).toBe("14px");
    expect(ind("Notes")).toBe("28px");
  });

  it("dragging says what the drop will do: move, copy with Alt, other accounts by name; cleared at drag end", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Studio" }));
    const dt = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "", types: ["text/plain"] };
    fireEvent.dragStart(opts[0]!, { dataTransfer: dt });
    const hint = () => document.querySelector(".drag-hint") as HTMLElement | null;
    const over = (node: HTMLElement, o: { altKey?: boolean; clientX?: number; clientY?: number }) => {
      const ev = createEvent.dragOver(node, { dataTransfer: dt });
      for (const [k, v] of Object.entries(o)) Object.defineProperty(ev, k, { value: v });
      fireEvent(node, ev);
    };
    const invoices = within(screen.getByRole("group", { name: "Folders of Work" })).getByRole("button", { name: "Invoices" });
    over(invoices, { clientX: 40, clientY: 60 });
    expect(hint()!.textContent).toBe("Move to Invoices");
    over(invoices, { clientX: 40, clientY: 60, altKey: true });
    expect(hint()!.textContent).toBe("Copy to Invoices");
    over(within(screen.getByRole("group", { name: "Folders of Studio" })).getByRole("button", { name: /^Inbox/ }), { clientX: 5, clientY: 5 });
    expect(hint()!.textContent).toBe("Move to Inbox in Studio");
    fireEvent.dragEnd(opts[0]!);
    expect(hint()).toBeNull();
  });

  it("changing folders clears the selection; a reload of the same view keeps it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const first = [row("1", "work", "Maya Chen", "A"), row("2", "studio", "Sam", "B")];
    const client = fakeClient({ list: vi.fn(async () => ({ messages: [...first], nextCursor: null, total: 2, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getAllByRole("option")[1]!, { metaKey: true });
    expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeTruthy();
    fireEvent.click(screen.getByText("Work", { selector: ".nav-label" }));
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: /selected/ })).toBeNull());
    fireEvent.click(screen.getAllByRole("option")[1]!, { metaKey: true });
    expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeTruthy();
    await vi.advanceTimersByTimeAsync(61_000);   // the same view re-lists; the selection stays
    expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeTruthy();
    vi.useRealTimers();
  });

  it("row quick actions archive, trash, move and snooze without opening the message", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");   // the first message is the open one
    const act = (i: number, title: string) => fireEvent.click(screen.getAllByRole("option")[i]!.closest(".row-wrap")!.querySelector(`.row-acts [title="${title}"]`)!);
    expect(screen.getAllByRole("option")[1]!.closest(".row-wrap")!.querySelector(".row-acts")!.getAttribute("aria-hidden")).toBe("true");
    act(1, "Archive");
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("archive", [expect.objectContaining({ id: "2" })], undefined));
    expect(screen.getByText("Hi")).toBeTruthy();   // the reader kept the open message
    act(0, "Move to…");
    const picker = screen.getByRole("dialog", { name: "Move to folder" });
    fireEvent.keyDown(within(picker).getByRole("searchbox", { name: "Find a folder" }), { key: "Escape" });
    act(0, "Snooze…");
    const snooze = screen.getByRole("dialog", { name: "Snooze message until" });
    fireEvent.click(within(snooze).getByRole("button", { name: "Cancel" }));
    act(0, "Move to Trash");
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("trash", [expect.objectContaining({ id: "1" })], undefined));
  });

  it("quick read and flag use the row's state and, on a selected row, the whole selection", async () => {
    const client = fakeClient();   // row 1 unread, row 2 read
    render(<App client={client} />);
    await screen.findAllByRole("option");
    const act = (i: number, title: string) => fireEvent.click(screen.getAllByRole("option")[i]!.closest(".row-wrap")!.querySelector(`.row-acts [title="${title}"]`)!);
    expect(screen.getAllByRole("option")[0]!.closest(".row-wrap")!.querySelector('.row-acts [title="Mark as read"]')).toBeTruthy();
    act(0, "Mark as read");
    await waitFor(() => expect(client.flag).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), "read"));
    fireEvent.click(screen.getAllByRole("option")[1]!, { metaKey: true });   // rows 1 + 2 checked
    act(0, "Flag");
    await waitFor(() => expect(client.flag).toHaveBeenCalledWith(expect.objectContaining({ id: "2" }), "flag"));
    expect(client.flag).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), "flag");
    expect(screen.getByRole("toolbar", { name: "2 selected" })).toBeTruthy();   // selection untouched
    expect(screen.getByText("Hi")).toBeTruthy();
  });

  it("the reader toolbar gains Archive, Delete, Move… and More", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    let tb = screen.getByRole("toolbar", { name: "Message actions" });
    expect(within(tb).getByRole("button", { name: "Archive" }).getAttribute("aria-keyshortcuts")).toBe("e");
    expect(within(tb).getByTitle("Move to Trash").getAttribute("aria-keyshortcuts")).toBe("#");
    expect(within(tb).getByRole("button", { name: "Move…" }).getAttribute("aria-keyshortcuts")).toBe("v");
    expect(within(tb).getByRole("button", { name: "More actions" }).getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(within(tb).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("archive", [expect.objectContaining({ id: "1" })], undefined));
    tb = screen.getByRole("toolbar", { name: "Message actions" });
    fireEvent.click(within(tb).getByRole("button", { name: "Move…" }));
    const picker = screen.getByRole("dialog", { name: "Move to folder" });
    fireEvent.keyDown(within(picker).getByRole("searchbox", { name: "Find a folder" }), { key: "Escape" });
    tb = screen.getByRole("toolbar", { name: "Message actions" });
    fireEvent.click(within(tb).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menu", { name: "Message actions" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Move to Trash/ })).toBeTruthy();   // the menu is unchanged
  });

  // ---- Icons instead of labels when narrow (DOM only; jsdom has no container queries) ----
  it("every message action keeps its accessible name and gains a title and an icon", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    await screen.findByText("Hi");
    const tb = screen.getByRole("toolbar", { name: "Message actions" });
    const btn = (name: string) => within(tb).getByRole("button", { name });
    for (const name of ["Back to messages", "Reply", "Reply all", "Forward", "Archive", "Delete", "Move…", "Flag", "More actions"]) {
      expect(btn(name).getAttribute("title")).toBeTruthy();
    }
    for (const name of ["Reply", "Archive", "More actions"]) expect(btn(name).querySelector("svg")).toBeTruthy();
    // the Mark button follows the unread state: name, title and icon change together
    expect(btn("Mark read").getAttribute("title")).toBe("Mark read");
    expect(btn("Mark read").querySelector("svg")).toBeTruthy();
    fireEvent.click(btn("Mark read"));
    expect(within(tb).getByRole("button", { name: "Mark unread" }).getAttribute("title")).toBe("Mark unread");
  });

  it("the filter chips carry title and icon, and Filters keeps its exact name when closed", async () => {
    const client = fakeClient({ search: vi.fn(async () => ({ messages: [row("9", "work", "City Power", "Bill")], truncated: false, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const group = screen.getByRole("group", { name: "Search filters" });
    for (const name of ["Unread", "Flagged", "With attachments"]) {
      const chip = within(group).getByRole("button", { name });
      expect(chip.getAttribute("title")).toBe(name);
      expect(chip.querySelector("svg")).toBeTruthy();
    }
    fireEvent.click(within(group).getByRole("button", { name: "Unread" }));
    await waitFor(() => expect(client.search).toHaveBeenCalledWith({ unread: true }, "inboxes"));
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const closed = screen.getByRole("button", { name: "Filters (1)" });   // exact accessible name kept
    expect(closed.textContent).toBe("Filters (1)");
    expect(screen.queryByRole("group", { name: "Search filters" })).toBeNull();
  });

  it("the reader's buttons act on the open message, not on ticked rows", async () => {
    const client = fakeClient();
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    await screen.findByText("Hi");
    fireEvent.click(opts[1]!, { metaKey: true });
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Message actions" })).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("archive", [expect.objectContaining({ id: "1" })], undefined));
  });

  it("dragging over a closed folder opens it after a pause, also when the last row is left after it is entered", async () => {
    const client = fakeClient({ accounts: vi.fn(async () => [treeAcct(), acct("studio", "Studio")]) });
    render(<App client={client} />);
    const opts = await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    const rowOf = (n: string) => folderLabel(n).closest(".tree-row") as HTMLElement;
    const dt = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "", types: ["text/plain"] };
    fireEvent.dragStart(opts[0]!, { dataTransfer: dt });
    vi.useFakeTimers();
    try {
      fireEvent.dragOver(rowOf("Server"), { dataTransfer: dt });
      fireEvent.dragOver(rowOf("Projects"), { dataTransfer: dt });
      fireEvent.dragLeave(rowOf("Server"), { dataTransfer: dt });
      act(() => { vi.advanceTimersByTime(750); });
      expect(screen.queryByText("2027", { selector: ".tree-row .nav-label" })).toBeTruthy();
      expect(screen.queryByText("Cache", { selector: ".tree-row .nav-label" })).toBeNull();
      fireEvent.dragOver(rowOf("Server"), { dataTransfer: dt });
      fireEvent.dragLeave(rowOf("Server"), { dataTransfer: dt });
      act(() => { vi.advanceTimersByTime(750); });
      expect(screen.queryByText("Cache", { selector: ".tree-row .nav-label" })).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("loading shows row-shaped skeletons with a status line; an older page shows three", async () => {
    let more!: (p: unknown) => void;
    const list = vi.fn()
      .mockResolvedValueOnce({ messages: [row("1", "work", "Maya Chen", "A")], nextCursor: "c1", total: 2, unavailable: [] })
      .mockReturnValueOnce(new Promise((resolve) => { more = resolve; }));
    const { container } = render(<App client={fakeClient({ list })} />);
    const listEl = () => container.querySelector("section.list")!;
    expect(listEl().getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("Loading messages");
    expect(container.querySelectorAll(".skel-row")).toHaveLength(8);
    await screen.findByText("A");
    expect(listEl().getAttribute("aria-busy")).toBeNull();
    expect(container.querySelectorAll(".skel-row")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    expect(screen.getByRole("status").textContent).toBe("Loading older messages");
    expect(container.querySelectorAll(".skel-row")).toHaveLength(3);
    more!({ messages: [], nextCursor: null, total: 2, unavailable: [] });
    await waitFor(() => expect(container.querySelectorAll(".skel-row")).toHaveLength(0));
  });

  it("search in the open folder: folder-scoped arguments, link texts both ways, Clear goes back", async () => {
    const client = fakeClient({ search: vi.fn(async () => ({ messages: [row("9", "work", "City Power", "Bill")], truncated: false, unavailable: [] })) });
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByText("Work", { selector: ".nav-label" }));
    await waitFor(() => expect(client.list).toHaveBeenLastCalledWith("imap_work_494e424f58"));
    const box = screen.getByRole("searchbox", { name: "Search in Inbox, Work" });
    fireEvent.change(box, { target: { value: "bill" } });
    fireEvent.submit(box.closest("form")!);
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({ text: "bill" }, "folder", { account: "work", folder: "494e424f58" }));
    expect(await screen.findByText("1 found in Inbox, Work")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Search all folders" }));
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({ text: "bill" }, "everywhere"));   // the folder only goes to the server with scope folder
    fireEvent.click(screen.getByRole("button", { name: "Search only in Inbox, Work" }));
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({ text: "bill" }, "folder", { account: "work", folder: "494e424f58" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(client.list).toHaveBeenLastCalledWith("imap_work_494e424f58"));
    expect(screen.getByRole("heading", { name: "Inbox, Work" })).toBeTruthy();
  });

  it("fetches preview lines after the list, one request per account; compact view never asks", async () => {
    const messages = [row("1", "work", "Maya Chen", "A", true), row("2", "studio", "Sam", "B")];
    const nullList = { messages: messages.map((m) => ({ ...m, preview: null })), nextCursor: null, total: 2, unavailable: [] };
    const previews = vi.fn(async (a: string, _f: string, uids: string[]) => ({ [uids[0]!]: a === "work" ? "Work line" : "Studio line" }));
    render(<App client={fakeClient({ list: vi.fn(async () => ({ ...nullList, messages: nullList.messages.map((m) => ({ ...m })) })), previews })} />);
    await screen.findByText("Work line");
    expect(previews).toHaveBeenCalledTimes(2);
    expect(previews).toHaveBeenCalledWith("work", "494e424f58", ["1"]);
    expect(previews).toHaveBeenCalledWith("studio", "494e424f58", ["2"]);
    cleanup();
    localStorage.setItem("modern.prefs", JSON.stringify({ view: "compact" }));
    const previews2 = vi.fn(async () => ({}));
    render(<App client={fakeClient({ list: vi.fn(async () => ({ ...nullList, messages: nullList.messages.map((m) => ({ ...m })) })), previews: previews2 })} />);
    await screen.findAllByRole("option");
    expect(previews2).not.toHaveBeenCalled();
  });

  // ---- check for new mail from the sidebar ----
  const spinnerGone = (name: string) => waitFor(() => expect(screen.getByRole("button", { name }).getAttribute("aria-busy")).toBeNull());

  it("check all: reads the names, every account and the open list; new mail appears and the selection stays", async () => {
    const first = [row("1", "work", "Maya Chen", "A"), row("2", "studio", "Sam", "B")];
    const freshRow = row("9", "work", "New Sender", "News", true);
    freshRow.date = "2099-01-01T00:00:00Z";
    const accounts = vi.fn(async (opts?: { names?: boolean; id?: string }) => {
      if (opts?.names) return [acct("work", "Work"), acct("studio", "Studio")].map((a) => ({ ...a, folders: [], loading: true }));
      return opts?.id ? [acct(opts.id, opts.id === "work" ? "Work" : "Studio")] : [acct("work", "Work"), acct("studio", "Studio")];
    });
    const list = vi.fn()
      .mockResolvedValueOnce({ messages: first, nextCursor: null, total: 2, unavailable: [] })
      .mockResolvedValueOnce({ messages: [freshRow, ...first], nextCursor: null, total: 3, unavailable: [] });
    render(<App client={fakeClient({ accounts, list })} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Check all inboxes for new mail" }));
    expect(await screen.findByText("New Sender")).toBeTruthy();
    expect(accounts).toHaveBeenCalledWith({ names: true });
    expect(accounts).toHaveBeenCalledWith({ id: "work" });
    expect(accounts).toHaveBeenCalledWith({ id: "studio" });
    expect(list).toHaveBeenLastCalledWith("combined_inbox");
    expect(screen.getAllByRole("option").find((o) => o.getAttribute("data-id") === "1")!.getAttribute("aria-selected")).toBe("true");
    await spinnerGone("Check all inboxes for new mail");
  });

  it("check one account: reads only it; the list for a smart view and its own folder, not another account's", async () => {
    const first = [row("1", "work", "Maya Chen", "A")];
    const list = vi.fn(async (path: string) => ({ messages: path === "combined_inbox" ? first : [], nextCursor: null, total: 0, unavailable: [] }));
    const oneAcct = vi.fn(async (opts?: { names?: boolean; id?: string }) =>
      opts?.id ? [acct(opts.id, opts.id === "work" ? "Work" : "Studio")] : [acct("work", "Work"), acct("studio", "Studio")]);
    render(<App client={fakeClient({ accounts: oneAcct, list })} />);
    await screen.findAllByRole("option");
    // smart view: the list is read too
    fireEvent.click(screen.getByRole("button", { name: "Check Work for new mail" }));
    await spinnerGone("Check Work for new mail");
    expect(oneAcct).toHaveBeenLastCalledWith({ id: "work" });
    expect(oneAcct).not.toHaveBeenCalledWith({ id: "studio" });
    expect(list).toHaveBeenLastCalledWith("combined_inbox");
    // a folder of that account: the list is read again
    fireEvent.click(screen.getByText("Work", { selector: ".nav-label" }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith("imap_work_494e424f58"));
    fireEvent.click(screen.getByRole("button", { name: "Check Work for new mail" }));
    await spinnerGone("Check Work for new mail");
    expect(list.mock.calls.filter(([p]) => p === "imap_work_494e424f58")).toHaveLength(2);
    // a folder of another account: only the account is read
    fireEvent.click(screen.getByText("Studio", { selector: ".nav-label" }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith("imap_studio_494e424f58"));
    const calls = list.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Check Work for new mail" }));
    await spinnerGone("Check Work for new mail");
    expect(list.mock.calls).toHaveLength(calls);
    expect(oneAcct).not.toHaveBeenCalledWith({ id: "studio" });
  });

  it("a second click while a check is running sends nothing", async () => {
    const first = [row("1", "work", "Maya Chen", "A")];
    let resolveList!: (p: unknown) => void;
    const list = vi.fn()
      .mockResolvedValueOnce({ messages: first, nextCursor: null, total: 1, unavailable: [] })
      .mockReturnValueOnce(new Promise((resolve) => { resolveList = resolve; }));
    render(<App client={fakeClient({ list })} />);
    await screen.findAllByRole("option");
    const btn = screen.getByRole("button", { name: "Check all inboxes for new mail" });
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Check Work for new mail" }).getAttribute("aria-busy")).toBe("true");
    fireEvent.click(btn);
    expect(list).toHaveBeenCalledTimes(2);   // the first page and the first check
    resolveList({ messages: first, nextCursor: null, total: 1, unavailable: [] });
    await spinnerGone("Check all inboxes for new mail");
  });

  it("a failed list read shows the error and ends the spinner", async () => {
    const first = [row("1", "work", "Maya Chen", "A")];
    const list = vi.fn()
      .mockResolvedValueOnce({ messages: first, nextCursor: null, total: 1, unavailable: [] })
      .mockRejectedValueOnce(new ApiError("server", "down"));
    render(<App client={fakeClient({ list })} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Check all inboxes for new mail" }));
    expect(await screen.findByText(/Couldn't check for new mail\./)).toBeTruthy();
    await spinnerGone("Check all inboxes for new mail");
  });

  it("the check buttons have their labels, always on for all inboxes, and there for an offline account too", async () => {
    const accounts = vi.fn(async () => [acct("work", "Work"), { ...acct("studio", "Studio"), connected: false }]);
    render(<App client={fakeClient({ accounts })} />);
    const all = screen.getByRole("button", { name: "Check all inboxes for new mail" });
    expect(all.getAttribute("data-always")).toBe("true");
    expect(all.querySelector("svg")).toBeTruthy();
    await screen.findAllByRole("option");
    expect(screen.getByRole("button", { name: "Check Work for new mail" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check Studio for new mail" })).toBeTruthy();
  });
});

describe("favorites", () => {
  const favClient = (favorites: string[]): Client => {
    const base = fakeClient();
    return { ...base, settings: vi.fn(async (patch?: object) => ({ account_order: [], favorites, image_senders: [], saved_searches: [], account_style: {}, only_subscribed_folders: false, shortcuts: {}, highlights: [], unsaved: false, ...(patch ?? {}), ...(patch ? { unsaved: true } : {}) })) } as Client;
  };
  const favGroup = () => document.querySelector(".side .nav-group:first-child");

  it("the section appears first, only for entries that resolve", async () => {
    const { unmount } = render(<App client={favClient(["work:496e766f69636573", "work:deadbeef"])} />);
    await screen.findByRole("heading", { name: "Favorites" });
    expect(favGroup()!.querySelector(".nav-h")!.textContent).toBe("Favorites");   // first in the sidebar, above All inboxes
    expect(favGroup()!.querySelectorAll(".nav-item")).toHaveLength(1);   // deadbeef resolves to no loaded folder
    unmount();
    render(<App client={favClient(["work:deadbeef"])} />);
    await screen.findAllByRole("option");
    expect(screen.queryByRole("heading", { name: "Favorites" })).toBeNull();
  });

  it("add and remove from the folder menu send the full list", async () => {
    const client = favClient([]);
    render(<App client={client} />);
    await screen.findAllByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "Show folders of Work" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Invoices" }), { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to favorites" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ favorites: ["work:496e766f69636573"] }));
    await screen.findByRole("heading", { name: "Favorites" });
    fireEvent.contextMenu(screen.getAllByRole("button", { name: "Invoices" }).at(-1)!, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from favorites" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ favorites: [] }));
  });

  it("the account name shows only when two or more favorites share a folder name", async () => {
    render(<App client={favClient(["work:494e424f58", "studio:494e424f58", "work:496e766f69636573"])} />);
    await screen.findByRole("heading", { name: "Favorites" });
    const rows = [...favGroup()!.querySelectorAll(".nav-item")];
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.querySelector(".nav-label")!.textContent)).toEqual(["Inbox", "Inbox", "Invoices"]);
    expect(rows[0]!.querySelector(".fav-acct")!.textContent).toBe("Work");
    expect(rows[1]!.querySelector(".fav-acct")!.textContent).toBe("Studio");
    expect(rows[2]!.querySelector(".fav-acct")).toBeNull();   // Invoices exists only once
  });

  it("Move up swaps with the shown neighbour and keeps an unresolved entry in the list", async () => {
    const client = favClient(["work:496e766f69636573", "work:zzzz", "studio:494e424f58"]);
    render(<App client={client} />);
    await screen.findByRole("heading", { name: "Favorites" });
    const rows = [...favGroup()!.querySelectorAll(".nav-item")];
    expect(rows).toHaveLength(2);   // work:zzzz stays saved but is not shown
    fireEvent.contextMenu(rows[1]!, { clientX: 10, clientY: 10 });   // the studio Inbox row
    expect(screen.getByRole("menuitem", { name: "Move up" }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Move down" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move up" }));
    await waitFor(() => expect(client.settings).toHaveBeenCalledWith({ favorites: ["studio:494e424f58", "work:zzzz", "work:496e766f69636573"] }));
  });

  it("dropping a message on a favorite moves it there", async () => {
    const client = favClient(["work:496e766f69636573"]);
    render(<App client={client} />);
    await screen.findByRole("heading", { name: "Favorites" });
    const opts = await screen.findAllByRole("option");
    const dt = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "", types: ["text/plain"] };
    fireEvent.dragStart(opts[1]!, { dataTransfer: dt });
    const fav = screen.getByRole("button", { name: "Invoices" });   // the tree is closed: this is the favorite row
    fireEvent.dragOver(fav, { dataTransfer: dt });
    fireEvent.drop(fav, { dataTransfer: dt });
    await waitFor(() => expect(client.move).toHaveBeenCalledWith("move", [expect.objectContaining({ id: "2" })], { account: "work", folder: "496e766f69636573" }));
  });
});

describe("messages on a light background", () => {
  const prefs = (p: object) => localStorage.setItem("modern.prefs", JSON.stringify(p));
  const openText = async () => (await screen.findByText("Hi")) as HTMLElement;
  const openHtml = async () => {
    fireEvent.click((await screen.findAllByRole("option"))[1]!);
    return (await screen.findByTitle("Message content")) as HTMLIFrameElement;
  };
  const inverts = (f: HTMLIFrameElement) => f.getAttribute("srcdoc")!.includes("invert(1)");

  it.each([
    ["light theme", { theme: "light", lightMail: false }, "text", "mailcard", false],
    ["dark, setting on", { theme: "dark" }, "text paper", "mailcard", false],
    ["dark, setting off", { theme: "dark", lightMail: false }, "text", "mailcard invert", true],
  ])("%s", async (_name, stored, text, card, inFrame) => {
    prefs(stored);
    render(<App client={fakeClient()} />);
    expect((await openText()).className).toBe(text);
    const frame = await openHtml();
    expect(frame.parentElement!.className).toBe(card);
    expect(inverts(frame)).toBe(inFrame);
  });

  it("follows the system theme, and a theme change applies to the open message without a new request", async () => {
    vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: q.includes("dark"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    prefs({ lightMail: false });
    const client = fakeClient();
    render(<App client={client} />);
    const frame = await openHtml();
    expect(inverts(frame)).toBe(true);
    const asked = vi.mocked(client.message).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /alex@work\.example/ }));
    fireEvent.click(screen.getByLabelText("Light"));
    expect(frame.parentElement!.className).toBe("mailcard");
    expect(inverts(frame)).toBe(false);
    expect(vi.mocked(client.message).mock.calls.length).toBe(asked);
    vi.unstubAllGlobals();
  });

  it("is a Reading setting, on by default", async () => {
    history.replaceState(null, "", "#settings/reading");
    render(<App client={fakeClient()} />);
    const group = await screen.findByRole("group", { name: "Show messages on a light background" });
    expect((within(group).getByRole("radio", { name: "On" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(group).getByRole("radio", { name: "Off" }));
    expect(JSON.parse(localStorage.getItem("modern.prefs")!).lightMail).toBe(false);
  });
});
