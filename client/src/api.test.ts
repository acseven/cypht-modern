import { describe, expect, it, vi } from "vitest";
import { ApiError, createClient, parseStyles, readPageKey, unwrap } from "./api";

const inner = (o: object) => ({ router_login_state: true, modern: JSON.stringify({ v: 1, ...o }) });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as ApiError).code; } return "none"; };

describe("unwrap", () => {
  it("returns the inner payload", () => {
    expect(unwrap(inner({ accounts: [] }))).toEqual({ v: 1, accounts: [] });
  });
  it.each([
    [{ status: "modern_forbidden" }, "forbidden"],
    [{ status: "modern_bad_request" }, "bad_request"],
    [{ router_user_msgs: {} }, "logged_out"],
    [{ router_login_state: false }, "logged_out"],
    [inner({ error: "not_found" }), "not_found"],
    [{ modern: JSON.stringify({ v: 2 }) }, "contract"],
    [{ modern: "{not json" }, "contract"],
    [{ modern: "null" }, "contract"],
    [null, "contract"],
    ["string", "contract"],
    [{ router_login_state: true }, "contract"],
  ])("maps %j to %s", (env, expected) => {
    expect(code(() => unwrap(env))).toBe(expected);
  });
});

describe("readPageKey", () => {
  it("reads a hex key from the meta tag", () => {
    document.head.innerHTML = '<meta name="hm-page-key" content="c93bb82d69ddfce789ffc548b9644efff2e2fdc8444655b8a47379a94db7d549">';
    expect(readPageKey()).toMatch(/^c93b/);
  });
  it.each(["", "not-hex!", "abc", "x".repeat(200)])("rejects %j", (v) => {
    document.head.innerHTML = `<meta name="hm-page-key" content="${v}">`;
    expect(code(() => readPageKey())).toBe("logged_out");
  });
});

describe("client", () => {
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));

  it("POSTs with the key in the body, never the URL", async () => {
    const fetcher = vi.fn((_url: string, _init: RequestInit) => ok(inner({ messages: [] })));
    const c = createClient({ key: "abcdef0123456789", fetcher });
    await c.list("combined_inbox");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("?page=ajax_modern_list");
    expect(url).not.toContain("abcdef");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.redirect).toBe("error");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("hm_page_key")).toBe("abcdef0123456789");
    expect(body.get("list_path")).toBe("combined_inbox");
  });

  it("sends the cursor and returns the next one", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ messages: [], next_cursor: "nxt", total: 70, unavailable: ["s2"] })));
    const page = await createClient({ key: "abcdef0123456789", fetcher }).list("imap_s1_494e", { cursor: "abc", limit: 20 });
    const body = new URLSearchParams(String(fetcher.mock.calls[0]![1].body));
    expect([body.get("list_path"), body.get("modern_cursor"), body.get("modern_limit")]).toEqual(["imap_s1_494e", "abc", "20"]);
    expect(page).toEqual({ messages: [], nextCursor: "nxt", total: 70, unavailable: ["s2"] });
  });

  it("omits the cursor on the first page", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ messages: [], next_cursor: null })));
    const page = await createClient({ key: "abcdef0123456789", fetcher }).list("combined_inbox");
    expect(new URLSearchParams(String(fetcher.mock.calls[0]![1].body)).has("modern_cursor")).toBe(false);
    expect(page.nextCursor).toBeNull();
  });

  it("always fetches messages read-only", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ message: {} })));
    await createClient({ key: "abcdef0123456789", fetcher }).message({ uid: "1", account: "a", folder: "49" });
    expect(new URLSearchParams(String(fetcher.mock.calls[0]![1].body)).get("imap_prefetch")).toBe("1");
  });

  it("posts names and id for the two-step accounts read", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ accounts: [] })));
    const c = createClient({ key: "abcdef0123456789", fetcher });
    await c.accounts({ names: true });
    let b = new URLSearchParams(String(fetcher.mock.calls[0]![1].body));
    expect([b.get("modern_action"), b.get("imap_server_id")]).toEqual(["names", null]);
    await c.accounts({ id: "s1" });
    b = new URLSearchParams(String(fetcher.mock.calls[1]![1].body));
    expect([b.get("modern_action"), b.get("imap_server_id")]).toEqual([null, "s1"]);
    await c.accounts();
    b = new URLSearchParams(String(fetcher.mock.calls[2]![1].body));
    expect([b.get("modern_action"), b.get("imap_server_id")]).toEqual([null, null]);
  });

  it("sends folder roles and subscriptions as the server's shapes, and reads the role map back", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ ok: true, special: { drafts: "aa" } })));
    const c = createClient({ key: "abcdef0123456789", fetcher });
    expect((await c.folder("a", "special", { folder: "aa", role: "draft" })).special).toEqual({ drafts: "aa" });
    await c.folder("a", "detect");
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("?page=ajax_modern_folder");
    const b = new URLSearchParams(String(init.body));
    expect([b.get("modern_action"), b.get("folder"), b.get("modern_role"), b.get("modern_name")]).toEqual(["special", "aa", "draft", null]);
    expect([...new URLSearchParams(String(fetcher.mock.calls[1]![1].body)).keys()].sort()).toEqual(["hm_page_key", "imap_server_id", "modern_action"].sort());
  });
  it("reads the folder list and refuses an unavailable account", async () => {
    const row = { hex: "49", name: "I", parent_hex: null, delim: "/", noselect: false, subscribed: true, special: null, sieve_used: false };
    const c = createClient({ key: "abcdef0123456789", fetcher: vi.fn(() => ok(inner({ ok: true, folders: [row, { junk: 1 }] }))) });
    expect(await c.folders("a")).toEqual([row]);
    const bad = createClient({ key: "abcdef0123456789", fetcher: vi.fn(() => ok(inner({ ok: false, error: "account_unavailable" }))) });
    await expect(bad.folders("a")).rejects.toThrow();
  });

  it("flags through the flag endpoint", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ ok: true })));
    expect(await createClient({ key: "abcdef0123456789", fetcher }).flag({ uid: "9", account: "a", folder: "49" }, "read")).toBe(true);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("?page=ajax_modern_flag");
    const b = new URLSearchParams(String(init.body));
    expect([b.get("modern_uids"), b.get("modern_action")]).toEqual(["9", "read"]);
  });

  it("a move waits for a flag request still in flight", async () => {
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const fetcher = vi.fn((u: string) => {
      calls.push(u);
      return u.endsWith("ajax_modern_flag") ? gate.then(() => ok(inner({ ok: true }))) : ok(inner({ results: [] }));
    });
    const c = createClient({ key: "abcdef0123456789", fetcher });
    const f = c.flag({ uid: "9", account: "a", folder: "49" }, "read");
    const m = c.move("move", [{ uid: "9", account: "a", folder: "49" }], { account: "b", folder: "50" });
    expect(calls.filter((u) => u.includes("ajax_modern_move"))).toHaveLength(0);
    release();
    await Promise.all([f, m]);
    expect(calls.filter((u) => u.includes("ajax_modern_move"))).toHaveLength(1);
  });

  it("a rejected flag request still lets the move through", async () => {
    const calls: string[] = [];
    let fail!: (e: Error) => void;
    const gate = new Promise<never>((_, rej) => { fail = rej; });
    const fetcher = vi.fn((u: string) => {
      calls.push(u);
      return u.endsWith("ajax_modern_flag") ? gate : ok(inner({ results: [] }));
    });
    const c = createClient({ key: "abcdef0123456789", fetcher });
    const f = c.flag({ uid: "9", account: "a", folder: "49" }, "read").catch(() => "rejected");   // flag errors stay as they are
    const m = c.move("move", [{ uid: "9", account: "a", folder: "49" }], { account: "b", folder: "50" });
    expect(calls.filter((u) => u.includes("ajax_modern_move"))).toHaveLength(0);
    fail(new TypeError("offline"));
    await m;
    expect(await f).toBe("rejected");
    expect(calls.filter((u) => u.includes("ajax_modern_move"))).toHaveLength(1);
  });

  it("a caller cannot override the key through data", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok(inner({ message: {} })));
    await createClient({ key: "abcdef0123456789", fetcher }).message({ uid: "1", account: "a", folder: "49" });
    expect(new URLSearchParams(String(fetcher.mock.calls[0]![1].body)).getAll("hm_page_key")).toEqual(["abcdef0123456789"]);
  });

  it.each([
    [() => Promise.reject(new TypeError("offline")), "network"],
    [() => Promise.resolve(new Response("oops", { status: 500 })), "server"],
    [() => Promise.resolve(new Response("<html>login</html>", { status: 200 })), "logged_out"],
    [() => ok({ status: "modern_forbidden" }), "forbidden"],
    [() => ok(inner({ accounts: "nope" })), "contract"],
  ])("maps failures to typed errors (%#)", async (impl, expected) => {
    const c = createClient({ key: "abcdef0123456789", fetcher: impl as never });
    await expect(c.accounts()).rejects.toMatchObject({ code: expected });
  });
  it("save maps the server's real error envelope (not a generic failure)", async () => {
    for (const error of ["conflict", "wrong_password", "locked", "storage", "recover"]) {
      const fetcher = vi.fn((_u: string, _i: RequestInit) => ok({ modern: JSON.stringify({ v: 1, ok: false, error }) }));
      expect(await createClient({ key: "abcdef0123456789", fetcher }).save("pw")).toEqual({ ok: false, error });
    }
    const odd = vi.fn((_u: string, _i: RequestInit) => ok({ modern: JSON.stringify({ v: 1, ok: false, error: "weird" }) }));
    expect(await createClient({ key: "abcdef0123456789", fetcher: odd }).save("pw")).toEqual({ ok: false, error: "storage" });
    const good = vi.fn((_u: string, _i: RequestInit) => ok({ modern: JSON.stringify({ v: 1, ok: true }) }));
    expect(await createClient({ key: "abcdef0123456789", fetcher: good }).save("pw")).toEqual({ ok: true });
  });

  it("save still throws for real failures", async () => {
    const fetcher = vi.fn((_u: string, _i: RequestInit) => ok({ status: "modern_bad_request" }));
    await expect(createClient({ key: "abcdef0123456789", fetcher }).save("pw")).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("account styles from the server", () => {
  it("keeps known colours and short monograms only", () => {
    expect(parseStyles({ a: { color: "teal", mono: "SP" }, b: { color: "#f00", mono: "<b>" }, "c d": { color: "teal" }, e: "x" })).toEqual({ a: { color: "teal", mono: "SP" }, b: {} });
    expect(parseStyles([{ color: "teal" }])).toEqual({});
    expect(parseStyles(null)).toEqual({});
  });
});
