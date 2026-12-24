"""Reopening drafts and attachment download/copy over real HTTP against the lab."""
import json
from cypht import Cypht
from test_compose import upload
from test_move import find, wipe

def ctx():
    c = Cypht(); c.login("labuser", "labpass")
    d, _ = c.modern("ajax_modern_identities")
    return c, {i["address"]: i for i in d["identities"]}

def accounts(c):
    a, _ = c.modern("ajax_modern_accounts")
    return {x["address"]: x for x in a["accounts"]}

def message(c, acct, folder_hex, uid):
    d, _ = c.modern("ajax_modern_message", {"imap_server_id": acct, "folder": folder_hex, "imap_msg_uid": str(uid), "imap_prefetch": "1"})
    return d["message"]

BODY = "Hi **Maya**,\n\nThe revised [proposal](https://work.example) is attached.\n\nAlex  \nWork"

def test_draft_reopens_with_its_text_recipients_and_attachment():
    c, ids = ctx()
    p = ids["work@lab.test"]
    up = upload(c, "Proposal draft.pdf", b"%PDF-1.4 draft")
    d, _ = c.modern("ajax_modern_draft", {"draft_smtp": p["id"], "draft_to": "Maya Chen <maya@lab.test>", "draft_cc": "", "draft_bcc": "archive@lab.test",
                                          "draft_subject": "Reopen draft test", "draft_body": BODY, "modern_format": "markdown", "draft_id": "0",
                                          "uploaded_files": json.dumps([up["name"]])})
    uid = d["draft_id"]
    assert uid
    acct = accounts(c)["work@lab.test"]
    drafts = next(f for f in acct["folders"] if f["role"] == "drafts")
    m = message(c, acct["id"], drafts["path_hex"], uid)
    assert m["text"].replace("\r\n", "\n").strip() == BODY, "Cypht keeps the draft as the Markdown text (CRLF lines), so it reopens exactly"
    assert m["to"][0]["email"] == "maya@lab.test"
    assert [a["email"] for a in m["bcc"]] == ["archive@lab.test"]
    assert "orig@lab.test" not in json.dumps(m["reply_to"]), "no message id as Reply-To (the app doesn't pass In-Reply-To to Cypht's draft code, upstream F9)"
    [att] = [a for a in m["attachments"] if not a["inline"]]
    # Download: bytes as stored, always as a file.
    r = c.ajax("ajax_modern_part", {"imap_server_id": acct["id"], "folder": drafts["path_hex"], "imap_msg_uid": str(uid), "modern_part": att["part"], "modern_mode": "download"})
    assert r.content == b"%PDF-1.4 draft"
    assert r.headers["content-type"] == "application/octet-stream" and r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["content-disposition"].startswith("attachment;")
    # Copy into the composer, then save again with the same draft id: one draft, attachment kept.
    rr, _ = c.modern("ajax_modern_reattach", {"imap_server_id": acct["id"], "folder": drafts["path_hex"], "imap_msg_uid": str(uid), "modern_parts": att["part"]})
    [f] = rr["files"]
    assert f["ok"] and f["size"] == len(b"%PDF-1.4 draft")
    d2, _ = c.modern("ajax_modern_draft", {"draft_smtp": p["id"], "draft_to": "maya@lab.test", "draft_subject": "Reopen draft test", "draft_body": BODY + "\n\nMore",
                                           "modern_format": "markdown", "draft_id": str(uid), "uploaded_files": json.dumps([f["name"]])})
    assert d2["draft_id"] and d2["draft_id"] != uid
    assert len(find("work@lab.test", "Drafts", "Reopen draft test")) == 1
    m2 = message(c, acct["id"], drafts["path_hex"], d2["draft_id"])
    assert [a["name"] for a in m2["attachments"] if not a["inline"]] == [f["name"]]
    wipe("work@lab.test", "Drafts", "Reopen draft test")

def test_preview_only_for_real_images():
    c, ids = ctx()
    p = ids["work@lab.test"]
    png = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000")
    a = upload(c, "pic.png", png)
    b = upload(c, "fake.png", b"<svg onload=alert(1)>")
    d, _ = c.modern("ajax_modern_draft", {"draft_smtp": p["id"], "draft_to": "a@lab.test", "draft_subject": "Preview test", "draft_body": "x",
                                          "modern_format": "plain", "draft_id": "0", "uploaded_files": json.dumps([a["name"], b["name"]])})
    acct = accounts(c)["work@lab.test"]
    drafts = next(f for f in acct["folders"] if f["role"] == "drafts")
    m = message(c, acct["id"], drafts["path_hex"], d["draft_id"])
    parts = {x["name"]: x["part"] for x in m["attachments"]}
    ok, _ = c.modern("ajax_modern_part", {"imap_server_id": acct["id"], "folder": drafts["path_hex"], "imap_msg_uid": str(d["draft_id"]), "modern_part": parts[a["name"]], "modern_mode": "preview"})
    assert ok["data"].startswith("data:image/png;base64,")
    bad, _ = c.modern("ajax_modern_part", {"imap_server_id": acct["id"], "folder": drafts["path_hex"], "imap_msg_uid": str(d["draft_id"]), "modern_part": parts[b["name"]], "modern_mode": "preview"})
    assert bad.get("error") == "not_previewable"
    wipe("work@lab.test", "Drafts", "Preview test")

def test_parts_are_checked_and_other_users_cannot_read():
    c, _ = ctx()
    acct = accounts(c)["work@lab.test"]
    inbox = next(f for f in acct["folders"] if f["role"] == "inbox")
    for bad in ({"modern_part": "1;DROP", "modern_mode": "download"}, {"modern_part": "2", "modern_mode": "render"}, {"modern_part": "2" + ".1" * 30, "modern_mode": "preview"}):
        d, _ = c.modern("ajax_modern_part", {"imap_server_id": acct["id"], "folder": inbox["path_hex"], "imap_msg_uid": "1", **bad})
        assert d.get("error") == "bad_request", bad
    o = Cypht(); o.login("otheruser", "otherpass")
    d, _ = o.modern("ajax_modern_part", {"imap_server_id": acct["id"], "folder": inbox["path_hex"], "imap_msg_uid": "1", "modern_part": "2", "modern_mode": "download"})
    assert "error" in d, "another user's account id gives nothing"
    d, _ = o.modern("ajax_modern_reattach", {"imap_server_id": acct["id"], "folder": inbox["path_hex"], "imap_msg_uid": "1", "modern_parts": "2"})
    assert all(not f["ok"] for f in d.get("files", [])) or "error" in d

def test_your_replies_are_found_in_sent():
    from test_compose import send
    c, ids = ctx()
    p = ids["work@lab.test"]
    d = send(c, p, compose_subject="Related reply test", compose_body="Thanks", compose_in_reply_to="<related-probe@lab.test>")
    assert d["sent"] is True
    r, _ = c.modern("ajax_modern_related", {"modern_ids": "<related-probe@lab.test> <nothing@lab.test>"})
    assert [m["subject"] for m in r["messages"]] == ["Related reply test"]
    bad, _ = c.modern("ajax_modern_related", {"modern_ids": '<a"b@x>'})
    assert bad.get("error") == "bad_request"
    wipe("work@lab.test", "Sent", "Related reply test")
