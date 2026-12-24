import { describe, expect, it } from "vitest";
import { editorToMarkdown, markdownToEditor, parseIdentities, sigBlock, sigFragment, swapPlainSig, formatRecipients, mdEscape, mentionsAttachment, parseRecipient, pickIdentity, prefixed, quoteBlock, replyTargets, splitRecipients, type Identity } from "./compose";

describe("recipients", () => {
  it("parses common shapes", () => {
    expect(parseRecipient("emma@x.example")).toMatchObject({ email: "emma@x.example", name: "", valid: true });
    expect(parseRecipient("Emma Wilson <emma@x.example>")).toMatchObject({ email: "emma@x.example", name: "Emma Wilson", valid: true });
    expect(parseRecipient('"Chen, Maya" <m@x.example>')).toMatchObject({ email: "m@x.example", name: "Chen, Maya", valid: true });
    expect(parseRecipient("not an address").valid).toBe(false);
    expect(parseRecipient("a@b").valid).toBe(false);
  });
  it("splits pasted lists but not inside quotes or brackets", () => {
    const r = splitRecipients('"Chen, Maya" <m@x.example>; emma@x.example\nNoah <noah@x.example>,,');
    expect(r.map((x) => x.email)).toEqual(["m@x.example", "emma@x.example", "noah@x.example"]);
  });
  it("formats headers safely", () => {
    expect(formatRecipients(splitRecipients('"Chen, Maya" <m@x.example>, emma@x.example'))).toBe('"Chen, Maya" <m@x.example>, emma@x.example');
    expect(formatRecipients([{ raw: "", name: "Evil\r\nBcc: x", email: "a@b.example\r\n", valid: true }])).toBe('"Evil  Bcc: x" <a@b.example>');
  });
});

describe("replies", () => {
  const msg = { from: { name: "Emma", email: "emma@x.example" }, to: [{ name: "Me", email: "me@work.example" }, { name: "Noah", email: "noah@x.example" }],
    cc: [{ name: "", email: "emma@x.example" }, { name: "", email: "sam@x.example" }], reply_to: [] };
  it("reply goes to the sender (or Reply-To)", () => {
    expect(replyTargets(msg, "reply", ["me@work.example"]).to.map((r) => r.email)).toEqual(["emma@x.example"]);
    expect(replyTargets({ ...msg, reply_to: [{ name: "", email: "list@x.example" }] }, "reply", []).to.map((r) => r.email)).toEqual(["list@x.example"]);
  });
  it("reply all adds everyone except you, without duplicates", () => {
    const t = replyTargets(msg, "replyAll", ["ME@work.example"]);
    expect(t.to.map((r) => r.email)).toEqual(["emma@x.example", "noah@x.example"]);
    expect(t.cc.map((r) => r.email)).toEqual(["sam@x.example"]);
  });
  it("prefixes once", () => {
    expect(prefixed("Re: x", "reply")).toBe("Re: x");
    expect(prefixed("x", "replyAll")).toBe("Re: x");
    expect(prefixed("FW: x", "forward")).toBe("FW: x");
    expect(prefixed("x", "forward")).toBe("Fwd: x");
  });
  it("quotes plain text and strips markup from HTML", () => {
    const q = quoteBlock({ from: { name: "Emma", email: "a@x" }, date: null, text: "l1\nl2", html: null }, "reply");
    expect(q).toBe("Emma <a@x> wrote:\n> l1\n> l2");
    const h = quoteBlock({ from: { name: "", email: "a@x" }, date: null, text: null, html: "<p>Hello <b>x</b></p><script>bad()</script>" }, "reply");
    expect(h).not.toContain("<");
  });
  it("picks the identity of the receiving account", () => {
    const ids: Identity[] = [
      { id: "s1.1", name: "P", address: "p@x", account: "a1", default: true, profile_id: null, sig_kind: "text", sig_html: "", sig_text: "", replyto: "", remark: "", smtp: null, locked: false },
      { id: "s2.1", name: "S", address: "s@x", account: "a2", default: false, profile_id: null, sig_kind: "text", sig_html: "", sig_text: "", replyto: "", remark: "", smtp: null, locked: false },
    ];
    expect(pickIdentity(ids, "a2")!.id).toBe("s2.1");
    expect(pickIdentity(ids, "zz")!.id).toBe("s1.1");
    expect(pickIdentity(ids, "a1", ["S@x"])!.id).toBe("s2.1");
  });
});

describe("editor to Markdown", () => {
  const md = (html: string) => { const d = document.createElement("div"); d.innerHTML = html; return editorToMarkdown(d); };
  it("keeps the toolbar's formatting", () => {
    expect(md("<div>Hello <b>bold</b> and <i>italic</i></div><ul><li>one</li><li>two</li></ul>")).toBe("Hello **bold** and *italic*\n\n- one\n- two");
    expect(md('<div><a href="https://x.example/a b">site</a></div>')).toBe("[site](https://x.example/a%20b)");
    expect(md("<blockquote><div>quoted</div></blockquote>")).toBe("> quoted");
  });
  it("text stays literal: Markdown and HTML typed by the person are escaped", () => {
    expect(md("<div>*not* bold &lt;script&gt;</div>")).toBe("\\*not\\* bold \\<script\\>");
    expect(mdEscape("1. item")).toBe("1\\. item");
  });
  it("drops unsafe links", () => {
    expect(md('<div><a href="javascript:alert(1)">x</a></div>')).toBe("x");
  });
});

describe("attachment reminder", () => {
  it("notices mentions in English and Portuguese", () => {
    expect(mentionsAttachment("Segue em anexo a proposta")).toBe(true);
    expect(mentionsAttachment("See attached")).toBe(true);
    expect(mentionsAttachment("Hi")).toBe(false);
  });
});

describe("signatures", () => {
  const host = () => document.createElement("div");
  it("rebuilds only safe formatting, never runs anything", () => {
    (window as unknown as { __sig?: number }).__sig = 0;
    const el = host();
    el.append(sigFragment('<b onclick="window.__sig=1">Alex</b><br><img src=x onerror="window.__sig=1"><script>window.__sig=1</script>'
      + '<a href="javascript:window.__sig=1">bad</a> <a href="https://work.example" style="color:red" target="x">ok</a><span style="color:red">Stu</span><font color=red>dio</font><iframe src="https://x"></iframe><style>*{}</style>'));
    expect(el.innerHTML).toBe('<b>Alex</b><br>bad <a href="https://work.example">ok</a>Studio');
    expect((window as unknown as { __sig?: number }).__sig).toBe(0);
  });
  it("treats source newlines as HTML whitespace", () => {
    const el = host();
    el.append(sigFragment("Alex M.<br>\nStudio &amp; Co"));
    expect(el.innerHTML).toBe("Alex M.<br>Studio &amp; Co");
  });
  it("sends line breaks as line breaks and keeps special characters literal", () => {
    const ed = host();
    const intro = document.createElement("div"); intro.textContent = "Hello";
    const ident = { sig_html: "<b>Alex</b><br>-- <br>1. Studio *Ltd* &lt;x&gt;<br><a href=\"https://work.example\">work.example</a>" } as Identity;
    ed.append(intro, sigBlock(ident));
    expect(editorToMarkdown(ed)).toBe("Hello\n\n**Alex**  \n\\-\\-   \n1\\. Studio \\*Ltd\\* \\<x\\>  \n[work.example](https://work.example)");
  });
  it("an empty signature adds nothing to the message", () => {
    const ed = host();
    const intro = document.createElement("div"); intro.textContent = "Hello";
    ed.append(intro, sigBlock({ sig_html: "" } as Identity));
    expect(editorToMarkdown(ed)).toBe("Hello");
  });
  it("swaps a plain-text signature only while it's unchanged, and never inside the quote", () => {
    const body = "Hi\n\nAlex\nWork\n\nOn Monday, X wrote:\n> Alex\n> Work";
    expect(swapPlainSig("Hi\n\nAlex\nWork", "Alex\nWork", "Alex\nStudio")).toBe("Hi\n\nAlex\nStudio");
    expect(swapPlainSig("Hi\n\nAlex (edited)\nWork", "Alex\nWork", "x")).toBeNull();
    expect(swapPlainSig(body, "Alex\nWork", "S")).toBe("Hi\n\nS\n\nOn Monday, X wrote:\n> Alex\n> Work");
    expect(swapPlainSig("Hi", "", "S")).toBeNull();
  });
  it("reads identities defensively", () => {
    const [i] = parseIdentities([{ id: "s1.1", name: "A", address: "a@x", account: "p", default: true, profile_id: "../x", sig_kind: "evil", sig_html: 3, sig_text: "t" }, { nope: 1 }]);
    expect(i).toEqual({ id: "s1.1", name: "A", address: "a@x", account: "p", default: true, profile_id: null, sig_kind: "text", sig_html: "", sig_text: "t", replyto: "", remark: "", smtp: null, locked: false });
    expect(parseIdentities("x")).toEqual([]);
  });
});

describe("reopening drafts (Markdown → editor)", () => {
  const round = (md: string) => { const el = document.createElement("div"); markdownToEditor(md, el); return editorToMarkdown(el); };
  it.each([
    "Hi Maya",
    "**Bold** and *italic* and [work.example](https://work.example)",
    "Line one  \nline two",
    "First paragraph\n\nSecond paragraph",
    "- one\n- two",
    "1. first\n2. second",
    "Studio \\*Ltd\\* \\<x\\> \\-\\-\n\n1\\. not a list",
    "Hi\n\n> quoted line\n> \n> more",
  ])("reads back what this app wrote: %s", (md) => expect(round(md)).toBe(md));
  it("never parses HTML from a draft", () => {
    (window as unknown as { __d?: number }).__d = 0;
    const el = document.createElement("div");
    markdownToEditor('<img src=x onerror="window.__d=1"> [x](javascript:alert(1)) <b>b</b>', el);
    expect(el.querySelector("img, b")).toBeNull();
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("<img src=x");
    expect((window as unknown as { __d?: number }).__d).toBe(0);
  });
  it("keeps the lines of a plain-text draft", () => {
    const el = document.createElement("div");
    markdownToEditor("Alex\nStudio", el);
    expect(el.innerHTML).toBe("<div>Alex<br>Studio</div>");
  });
});

import { attachWithRetry } from "./Composer";
describe("upload retry", () => {
  it("tries again after a dropped connection, but not after a refusal", async () => {
    const net = Object.assign(new Error("x"), { code: "network" });
    let n = 0;
    const flaky = { attach: async () => { if (n++ < 2) throw net; return { name: "a.pdf", size: 1 }; } };
    expect(await attachWithRetry(flaky as never, new File(["x"], "a.pdf"), [1, 1])).toEqual({ name: "a.pdf", size: 1 });
    expect(n).toBe(3);
    let m = 0;
    const refuse = { attach: async () => { m++; throw Object.assign(new Error("y"), { code: "too_large" }); } };
    await expect(attachWithRetry(refuse as never, new File(["x"], "a.pdf"), [1, 1])).rejects.toThrow("y");
    expect(m).toBe(1);
  });
});

describe("parseIdentities settings fields", () => {
  it("reads reply-to, remark, smtp and locked, and defaults safely", () => {
    const [a, b] = parseIdentities([{ id: "s.1", name: "A", address: "a@x.test", profile_id: "p1", replyto: "r@x.test", remark: "hi", smtp: "smtp1", locked: true }, { id: "s.2", locked: "yes", smtp: 3 }]);
    expect(a).toMatchObject({ replyto: "r@x.test", remark: "hi", smtp: "smtp1", locked: true });
    expect(b).toMatchObject({ replyto: "", remark: "", smtp: null, locked: false });
  });
});
