"""Compose over real HTTP: identities, send (plain, Markdown, reply, attachments), drafts. Mail goes to the lab sink only."""
import glob, json, os, re, time, email
from email import policy
import pytest
from cypht import Cypht
from test_move import find, wipe

SINK = "/tmp/lab-smtp"

@pytest.fixture(scope="module")
def ctx():
    c = Cypht(); c.login("labuser", "labpass")
    d, _ = c.modern("ajax_modern_identities")
    ids = {i["address"]: i for i in d["identities"]}
    return c, ids

def sent_since(before):
    for _ in range(20):
        new = sorted(set(glob.glob(f"{SINK}/*.eml")) - before)
        if new: return [email.message_from_binary_file(open(f, "rb"), policy=policy.default) for f in new]
        time.sleep(0.1)
    return []

def send(c, ident, **kw):
    data = {"smtp_send": "1", "compose_smtp_id": ident["id"], "compose_to": "personal@lab.test", "compose_subject": "s",
            "compose_body": "b", "modern_format": "plain", "draft_id": "0", "post_archive": "0", "next_email_post": ""}
    data.update(kw)
    d, _ = c.modern("ajax_modern_send", data)
    return d

def test_identities(ctx):
    _, ids = ctx
    assert set(ids) == {"personal@lab.test", "studio@lab.test", "work@lab.test"}
    i = ids["work@lab.test"]
    assert set(i) == {"id", "name", "address", "account", "default", "profile_id", "sig_kind", "sig_html", "sig_text", "replyto", "remark", "smtp", "locked"}
    assert re.match(r"^[A-Za-z0-9_-]+\.\d+$", i["id"]) and i["account"]

def test_send_plain_saves_sent_copy(ctx):
    c, ids = ctx
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(c, ids["work@lab.test"], compose_subject="Plain test ção", compose_body="Olá\nlinha 2")
    assert d["sent"] is True and d["sent_uid"]
    [m] = sent_since(before)
    assert m["From"] == "Work <work@lab.test>" and m["Subject"] == "Plain test ção"
    assert m.get_content_type() == "text/plain" and "linha 2" in m.get_content()
    assert len(find("work@lab.test", "Sent", "Plain test")) >= 1
    wipe("work@lab.test", "Sent", "Plain test")

def test_markdown_becomes_safe_html(ctx):
    c, ids = ctx
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(c, ids["work@lab.test"], modern_format="markdown", compose_subject="MD test",
             compose_body="**bold** [bad](javascript:alert(1)) [good](https://example.org)\n\n<script>alert(1)</script><img src=x onerror=y>")
    assert d["sent"] is True
    [m] = sent_since(before)
    html = m.get_body(("html",)).get_content()
    assert "<strong>bold</strong>" in html and 'href="https://example.org"' in html
    assert "javascript:" not in html and "<script" not in html and "onerror" not in html
    wipe("work@lab.test", "Sent", "MD test")

def test_reply_threads_and_marks_answered(ctx, accounts):
    c, ids = ctx
    studio = next(a for a in accounts if a["name"] == "Studio")
    lst, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{studio['id']}_494e424f58"})
    orig = next(m for m in lst["messages"] if m["subject"] == "Permit request — decision")
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(c, ids["studio@lab.test"], compose_to="office@town.lab.test", compose_subject="Re: Permit request — decision",
             compose_in_reply_to=orig["message_id"], compose_msg_path=f"imap_{studio['id']}_494e424f58", compose_msg_uid=orig["uid"])
    assert d["sent"] is True
    [m] = sent_since(before)
    assert m["In-Reply-To"] == orig["message_id"]
    lst, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{studio['id']}_494e424f58"})
    assert next(x for x in lst["messages"] if x["uid"] == orig["uid"])["answered"] is True
    wipe("studio@lab.test", "Sent", "Re: Permit request")

def upload(c, name, data=b"%PDF-1.4 lab"):
    r = c.s.post(c.base + "?page=ajax_modern_attach", data={"hm_page_key": c.key}, files={"modern_file": (name, data, "application/pdf")},
                 headers={"X-Requested-With": "xmlhttprequest", "Origin": c.base.rstrip("/")})
    return json.loads(r.json()["modern"])

def test_attachment_upload_send_and_remove(ctx):
    c, ids = ctx
    n = f"report {time.time_ns()}.pdf"
    a = upload(c, "../../etc/" + n)
    assert a["ok"] and a["name"] == n, "path parts are dropped"
    b = upload(c, n)
    assert b["name"] == n.replace(".pdf", " (2).pdf"), "no overwrite"
    stored = glob.glob("/srv/lab/hm3/attachments/*/" + n)[0]
    assert b"%PDF" not in open(stored, "rb").read(), "stored encrypted"
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(c, ids["work@lab.test"], compose_subject="With attachment", send_uploaded_files=json.dumps([a["name"]]))
    assert d["sent"] is True
    [m] = sent_since(before)
    names = [p.get_filename() for p in m.iter_attachments()]
    assert names == [n]
    assert next(m.iter_attachments()).get_content() == b"%PDF-1.4 lab"
    assert not glob.glob("/srv/lab/hm3/attachments/*/" + n), "the uploaded copy is removed after sending"
    r = c.modern("ajax_modern_attach", {"modern_remove": b["name"]})[0]
    assert r["ok"] is True
    wipe("work@lab.test", "Sent", "With attachment")

@pytest.mark.parametrize("bad", [
    {"compose_subject": "x\r\nBcc: victim@example.org"},
    {"compose_to": "a@lab.test\r\nBcc: victim@example.org"},
    {"compose_in_reply_to": "<a@b>\r\nX: y"},
    {"send_uploaded_files": json.dumps(["../../../etc/passwd"])},
    {"send_uploaded_files": "../../etc/passwd"},
    {"modern_format": "html"},
    {"compose_msg_path": "imap_x_zz", "compose_msg_uid": "1"},
    {"smtp_send": "0"},
])
def test_send_input_is_strict(ctx, bad):
    c, ids = ctx
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(c, ids["work@lab.test"], **bad)
    assert d.get("error") == "bad_request"
    assert set(glob.glob(f"{SINK}/*.eml")) == before

def test_remove_attachment_cannot_escape_user_folder(ctx):
    c, _ = ctx
    r, _ = c.modern("ajax_modern_attach", {"modern_remove": "../x"})
    assert r.get("error") == "bad_request"

def test_drafts_save_and_replace(ctx):
    c, ids = ctx
    p = ids["work@lab.test"]
    d1, _ = c.modern("ajax_modern_draft", {"draft_smtp": p["id"], "draft_to": "a@lab.test", "draft_subject": "Draft one", "draft_body": "1", "modern_format": "plain", "draft_id": "0"})
    assert d1["draft_id"] and d1["draft_id"] > 0
    d2, _ = c.modern("ajax_modern_draft", {"draft_smtp": p["id"], "draft_to": "a@lab.test", "draft_subject": "Draft two", "draft_body": "2", "modern_format": "plain", "draft_id": str(d1["draft_id"])})
    assert d2["draft_id"] and d2["draft_id"] != d1["draft_id"]
    assert find("work@lab.test", "Drafts", "Draft one") == [], "the old version is replaced"
    assert len(find("work@lab.test", "Drafts", "Draft two")) == 1
    wipe("work@lab.test", "Drafts", "Draft two")

def test_other_user_cannot_send_with_labusers_identity(ctx):
    _, ids = ctx
    o = Cypht(); o.login("otheruser", "otherpass")
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(o, ids["work@lab.test"], compose_subject="should not send")
    assert d["sent"] is False
    assert set(glob.glob(f"{SINK}/*.eml")) == before
