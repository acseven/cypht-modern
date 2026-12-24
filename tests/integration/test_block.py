"""Block sender through Cypht's Sieve block list (lab ManageSieve on 127.0.0.1:4190, lab/enable_sieve.py)."""
import socket
import pytest
from cypht import Cypht

def sieve_up():
    try: socket.create_connection(("127.0.0.1", 4190), 1).close(); return True
    except OSError: return False

pytestmark = pytest.mark.skipif(not sieve_up(), reason="lab ManageSieve not running")

def target():
    c = Cypht(); c.login("labuser", "labpass")
    a, _ = c.modern("ajax_modern_accounts")
    pid = next(x["id"] for x in a["accounts"] if x["name"] == "Personal")
    d, _ = c.modern("ajax_modern_list", {"list_path": "combined_inbox"})
    m = next(x for x in d["messages"] if x["account"] == pid)
    return c, {"imap_server_id": m["account"], "folder": m["folder"], "imap_msg_uid": m["uid"]}

def test_block_never_toggles_by_accident():
    c, base = target()
    c.modern("ajax_modern_block", {**base, "modern_action": "unblock", "scope": "sender"})   # start clean
    for scope in ("sender",):
        s, _ = c.modern("ajax_modern_block", {**base, "modern_action": "status", "scope": scope})
        assert s["blocked"] is False, scope
        b1, _ = c.modern("ajax_modern_block", {**base, "modern_action": "block", "scope": scope})
        assert b1["blocked"] and b1["changed"]
        b2, _ = c.modern("ajax_modern_block", {**base, "modern_action": "block", "scope": scope})
        assert b2["blocked"] and not b2["changed"], "a second Block leaves it blocked (Cypht's own action would unblock)"
        u, _ = c.modern("ajax_modern_block", {**base, "modern_action": "unblock", "scope": scope})
        assert u["blocked"] is False and u["changed"]
        u2, _ = c.modern("ajax_modern_block", {**base, "modern_action": "unblock", "scope": scope})
        assert u2["blocked"] is False and not u2["changed"]

def test_block_arguments_are_checked():
    c, base = target()
    for bad in ({"modern_action": "toggle", "scope": "sender"}, {"modern_action": "block", "scope": "everyone"}, {"modern_action": "block", "scope": "domain"}, {"modern_action": "block", "scope": "sender", "imap_msg_uid": "1 OR 1"}):
        d, _ = c.modern("ajax_modern_block", {**base, **bad})
        assert d.get("error") == "bad_request", bad


def test_checking_the_sender_never_marks_the_message_read():
    import json
    c, base = target()
    c.modern("ajax_modern_flag", {"imap_server_id": base["imap_server_id"], "folder": base["folder"], "modern_uids": base["imap_msg_uid"], "modern_action": "unread"})
    c.modern("ajax_modern_block", {**base, "modern_action": "status", "scope": "sender"})
    d, _ = c.modern("ajax_modern_list", {"list_path": f'imap_{base["imap_server_id"]}_{base["folder"]}'})
    m = next(x for x in d["messages"] if x["uid"] == base["imap_msg_uid"])
    assert m["unread"] is True

def stored_script():
    import subprocess, shutil
    if not shutil.which("doveadm"): pytest.skip("doveadm not available")
    r = subprocess.run(["doveadm", "sieve", "get", "-u", "personal@lab.test", "blocked_senders"], capture_output=True, text=True)
    return r.stdout

def drop_message():
    import imaplib
    c = imaplib.IMAP4("127.0.0.1", 143); c.login("personal@lab.test", "labpass"); c.select("INBOX")
    _, ids = c.search(None, "SUBJECT", '"Quoted sender"')
    for i in ids[0].split(): c.store(i, "+FLAGS", "\\Deleted")
    c.expunge(); c.logout()

def put_message(frm):
    import imaplib, email.utils, time
    from email.message import EmailMessage
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = frm, "personal@lab.test", "Quoted sender"
    m["Date"] = email.utils.formatdate(time.time()); m["Message-ID"] = email.utils.make_msgid(domain="lab.test")
    m.set_content("x")
    c = imaplib.IMAP4("127.0.0.1", 143); c.login("personal@lab.test", "labpass")
    c.append("INBOX", None, imaplib.Time2Internaldate(time.time()), m.as_bytes()); c.logout()

def test_block_refuses_quoted_sender_and_changes_nothing():
    """A quoted local part is refused; the stored script stays as it was."""
    c, base = target()
    c.modern("ajax_modern_block", {**base, "modern_action": "unblock", "scope": "sender"})
    before = stored_script()
    put_message('"a\\\\"@example.test')
    try:
        d, _ = c.modern("ajax_modern_list", {"list_path": "combined_inbox"})
        m = next(x for x in d["messages"] if x["account"] == base["imap_server_id"] and x["subject"] == "Quoted sender")
        q = {"imap_server_id": m["account"], "folder": m["folder"], "imap_msg_uid": m["uid"], "scope": "sender"}
        for action in ("status", "block"):
            r, _ = c.modern("ajax_modern_block", {**q, "modern_action": action})
            assert r.get("error") == "bad_sender", (action, r)
        assert stored_script() == before
    finally:
        drop_message()
