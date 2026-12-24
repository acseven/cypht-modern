"""Reproductions of Cypht bugs this module works around (see upstream/README.md).

These assert CURRENT Cypht behaviour: they pass while the bug exists and fail once Cypht fixes it.
Lab only. F3, F5, F7, F9 and F10 are reproduced here.
"""
import json, sys, os, pytest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "integration"))
from cypht import Cypht  # noqa: E402

@pytest.fixture(scope="module")
def c():
    s = Cypht(); s.login("labuser", "labpass"); return s


def test_F3_malformed_output_whitelist():
    cfg = "/srv/lab/cypht/config/dynamic.php"
    import subprocess
    out = subprocess.run(["php", "-r", f'$c=include "{cfg}"; foreach($c["input_filters"]["allowed_output"] as $k=>$v) if(!is_array($v)) echo "$k\\n";'],
                         capture_output=True, text=True).stdout.split()
    # mailbox_name is declared correctly by sievefilters too, which hides the broken entry when that module is on.
    assert {"contact_added", "contact_updated"} <= set(out)


def test_F5_cross_account_move_purges_other_deleted_mail(c):
    """Cypht's cross-server move removes the source with a plain EXPUNGE, which also purges every
    other message in that folder that is only flagged \\Deleted (e.g. by another mail client)."""
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "integration"))
    from test_move import append, find, wipe
    a = json.loads(c.ajax("ajax_modern_accounts").json()["modern"])["accounts"]
    ids = {x["name"]: x["id"] for x in a}
    keep = "f5-flagged-elsewhere"; s = "f5-moved"
    append("work@lab.test", "Projects", keep, "\\Deleted")
    uid = append("work@lab.test", "Projects", s)
    src_hex, dst_hex = "Projects".encode().hex(), "INBOX".encode().hex()
    r = c.s.post(c.base, params={"page": "ajax_imap_move_copy_action", "list_path": f"imap_{ids['Work']}_{src_hex}"},
                 data={"hm_page_key": c.key, "imap_move_to": f"imap_{ids['Personal']}_{dst_hex}", "imap_move_page": "message_list",
                       "imap_move_action": "move", "imap_move_ids": f"imap_{ids['Work']}_{uid}_{src_hex}"},
                 headers={"X-Requested-With": "xmlhttprequest", "Origin": c.base.rstrip("/")})
    assert r.status_code == 200
    assert find("work@lab.test", "Projects", s) == [] and len(find("personal@lab.test", "INBOX", s)) == 1, "the move itself worked"
    assert find("work@lab.test", "Projects", keep) == [], "upstream behaviour: the unrelated \\Deleted message was purged too"
    wipe("personal@lab.test", "INBOX", s)


def test_F7_rename_moves_nested_folder_to_top_level_on_slash_servers(c):
    """Hm_Mailbox::rename_folder() finds the parent by splitting on "." only. On servers whose delimiter is
    "/" (Dovecot's default), renaming Projects/X without a parent moves it out of Projects."""
    import imaplib
    a = json.loads(c.ajax("ajax_modern_accounts").json()["modern"])["accounts"]
    pid = next(x["id"] for x in a if x["name"] == "Work")
    m = imaplib.IMAP4("127.0.0.1", 143); m.login("work@lab.test", "labpass")
    m.create('"Projects/F7 probe"')
    r = c.s.post(c.base, params={"page": "ajax_imap_folders_rename"},
                 data={"hm_page_key": c.key, "imap_server_id": pid, "folder": f"imap_{pid}_{'Projects/F7 probe'.encode().hex()}", "new_folder": "F7 renamed"},
                 headers={"X-Requested-With": "xmlhttprequest", "Origin": c.base.rstrip("/")})
    _, top = m.list('""', '"F7 renamed"'); _, nested = m.list('""', '"Projects/F7 renamed"')
    for f in ('"F7 renamed"', '"Projects/F7 renamed"', '"Projects/F7 probe"'):
        m.delete(f)
    m.logout()
    assert top[0] is not None and nested[0] is None, "upstream behaviour: moved to the top level"


def test_F9_draft_in_reply_to_becomes_reply_to():
    """prepare_draft_mime passes its arguments one place off: a draft's In-Reply-To is written as Reply-To
    and the In-Reply-To header is lost."""
    import imaplib
    c = Cypht(); c.login("labuser", "labpass")
    d = json.loads(c.ajax("ajax_modern_identities").json()["modern"])
    ident = next(i for i in d["identities"] if i["address"] == "work@lab.test")
    # Through this module's draft endpoint, which runs Cypht's own smtp_save_draft handler unchanged.
    r = json.loads(c.ajax("ajax_modern_draft", {"draft_smtp": ident["id"], "draft_to": "a@lab.test", "draft_subject": "F9 repro", "draft_body": "x",
        "modern_format": "plain", "draft_id": "0", "draft_in_reply_to": "<orig@lab.test>"}).json()["modern"])
    assert r["draft_id"]
    m = imaplib.IMAP4("127.0.0.1", 143); m.login("work@lab.test", "labpass"); m.select('"Drafts"')
    _, u = m.uid("SEARCH", None, 'HEADER Subject "F9 repro"')
    assert u[0], "draft saved"
    _, h = m.uid("FETCH", u[0].split()[-1], "(BODY.PEEK[HEADER])")
    head = h[0][1].decode()
    for x in u[0].split(): m.uid("STORE", x, "+FLAGS", "(\\Deleted)"); m.uid("EXPUNGE", x)
    m.logout()
    assert "Reply-To: <orig@lab.test>" in head and "In-Reply-To" not in head, "upstream behaviour"


def test_F10_domain_block_cannot_be_removed():
    """prepare_sieve_script() strips "*" from stored entries, so the block toggle never finds "*@domain" again:
    a second click adds a second entry instead of unblocking, and the domain stays blocked."""
    import base64, pathlib
    c = Cypht(); c.login("labuser", "labpass")
    a = json.loads(c.ajax("ajax_modern_accounts").json()["modern"])["accounts"]
    pid = next(x["id"] for x in a if x["name"] == "Personal")
    d = json.loads(c.ajax("ajax_modern_list", {"list_path": "combined_inbox"}).json()["modern"])
    m = next(x for x in d["messages"] if x["account"] == pid)
    script = pathlib.Path("/srv/lab/mail/personal@lab.test/sieve/blocked_senders.sieve")
    try:
        for _ in range(2):   # block, then "unblock" (same toggle)
            c.s.post(c.base, params={"page": "ajax_sieve_block_unblock"}, data={"hm_page_key": c.key, "hm_ajax_hook": "ajax_sieve_block_unblock",
                "imap_server_id": pid, "folder": m["folder"], "imap_msg_uid": m["uid"], "block_action": "default", "scope": "domain"},
                headers={"X-Requested-With": "xmlhttprequest", "Origin": c.base.rstrip("/")})
        header = script.read_text().splitlines()[1][2:]
        entries = json.loads(base64.b64decode(header))
        vals = sorted(entries.values() if isinstance(entries, dict) else entries)
        assert vals == ["*@lab.test", "@lab.test"], ("upstream behaviour: still blocked, now twice", vals)
    finally:
        script.write_text("")   # lab cleanup
        # Cypht's block handler reads headers without PEEK, so it marks the message read: put it back.
        c.ajax("ajax_modern_flag", {"imap_server_id": pid, "folder": m["folder"], "modern_uids": m["uid"], "modern_action": "unread"})
