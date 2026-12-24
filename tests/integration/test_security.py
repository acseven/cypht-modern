"""Security properties of the ajax_modern_* endpoints, tested over real HTTP."""
import json, pytest
from cypht import Cypht

PAGES = ["ajax_modern_accounts", "ajax_modern_list", "ajax_modern_message", "ajax_modern_flag", "ajax_modern_about", "ajax_modern_images", "ajax_modern_settings", "ajax_modern_move", "ajax_modern_identities", "ajax_modern_identity", "ajax_modern_send", "ajax_modern_draft", "ajax_modern_attach", "ajax_modern_search", "ajax_modern_tag", "ajax_modern_folder", "ajax_modern_folders", "ajax_modern_test", "ajax_modern_signature", "ajax_modern_part", "ajax_modern_reattach", "ajax_modern_related", "ajax_modern_contacts", "ajax_modern_snooze", "ajax_modern_scheduled", "ajax_modern_block", "ajax_modern_save", "ajax_modern_previews"]

@pytest.mark.parametrize("page", PAGES)
def test_requires_login(page):
    anon = Cypht()
    r = anon.s.get(anon.base)  # session cookie but not logged in
    r = anon.ajax(page, {"list_path": "combined_inbox"}, key=False)
    body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    assert "modern" not in body
    assert body.get("router_login_state") in (None, False)

@pytest.mark.parametrize("page", PAGES)
def test_rejects_missing_csrf_key(page):
    c = Cypht(); c.login("labuser", "labpass")
    r = c.ajax(page, {"list_path": "combined_inbox"}, key=False)
    assert _refused(r)

@pytest.mark.parametrize("page", PAGES)
def test_rejects_empty_post_body(page):
    """An empty POST body is refused too."""
    c = Cypht(); c.login("labuser", "labpass")
    r = c.s.post(c.base, params={"page": page}, headers={"Origin": c.base.rstrip("/"), "X-Requested-With": "xmlhttprequest"})
    assert _refused(r)

def _refused(r):
    """No data: either Cypht dropped the response, or our guard answered forbidden."""
    body = r.json() if r.text.startswith("{") else {}
    if "modern" not in body:
        return body.get("status") in (None, "modern_forbidden", "not callable") or "router_login_state" not in body
    return False

def test_rejects_wrong_csrf_key():
    c = Cypht(); c.login("labuser", "labpass")
    good = c.key
    c.key = "0" * len(good)
    assert _refused(c.ajax("ajax_modern_accounts"))
    c.key = good
    assert not _refused(c.ajax("ajax_modern_accounts")), "a bad key does not end the session in Cypht"

def test_rejects_foreign_origin():
    c = Cypht(); c.login("labuser", "labpass")
    r = c.s.post(c.base, params={"page": "ajax_modern_accounts"}, data={"hm_page_key": c.key},
                 headers={"Origin": "https://evil.example", "X-Requested-With": "xmlhttprequest"})
    assert _refused(r)

def test_rejects_missing_origin_and_referer():
    c = Cypht(); c.login("labuser", "labpass")
    r = c.ajax("ajax_modern_accounts", origin=False)
    assert _refused(r)

def test_rejects_get():
    c = Cypht(); c.login("labuser", "labpass")
    r = c.ajax("ajax_modern_accounts", method="GET")
    assert _refused(r)
    r = c.s.get(c.base, params={"page": "ajax_modern_accounts", "hm_page_key": c.key},
                headers={"Origin": c.base.rstrip("/"), "X-Requested-With": "xmlhttprequest"})
    assert _refused(r), "key in the query string is not accepted either"

def test_accounts_do_not_leak_credentials_or_hosts(lab):
    _, outer = lab.modern("ajax_modern_accounts")
    raw = json.dumps(outer)
    for secret in ["labpass", "127.0.0.1", '"pass"', "access_token", "refresh_token"]:
        assert secret not in raw

def test_other_user_cannot_read_labuser_messages(inbox):
    m = inbox[0]
    other = Cypht(); other.login("otheruser", "otherpass")
    data, _ = other.modern("ajax_modern_message", {"imap_msg_uid": m["uid"], "imap_server_id": m["account"], "folder": m["folder"], "imap_prefetch": "1"})
    assert data.get("error") == "not_found"
    assert "message" not in data
    acc, _ = other.modern("ajax_modern_accounts")
    assert acc["accounts"] == []

def test_html_is_sanitised_and_tracking_blocked(lab, inbox):
    m = next(x for x in inbox if x["from"]["name"] == "City Power")
    data, _ = lab.modern("ajax_modern_message", {"imap_msg_uid": m["uid"], "imap_server_id": m["account"], "folder": m["folder"], "imap_prefetch": "1"})
    html = data["message"]["html"]
    assert html and "<b>December</b>" in html
    for bad in ["<script", "alert(1)", "tracker.example", "onerror", "javascript:"]:
        assert bad not in html.lower()
    assert data["message"]["remote_resources_blocked"] == 1

@pytest.mark.parametrize("uid,server,folder", [
    ("1 OR 1=1", "x", "494e424f58"),
    ("9", "../../etc/passwd", "494e424f58"),
    ("9", "", "zz-not-hex"),
    ("99999999", None, "494e424f58"),
    ("<script>", None, "\x00"),
    ("9", None, "494e424f58\x00"),
    ("9", None, "abc"),
    ("9", None, "zz" * 2000),
])
def test_hostile_message_params_fail_closed(lab, inbox, uid, server, folder):
    server = inbox[0]["account"] if server is None else server
    data, _ = lab.modern("ajax_modern_message", {"imap_msg_uid": uid, "imap_server_id": server, "folder": folder, "imap_prefetch": "1"})
    assert data.get("error") in ("not_found", "bad_request")
    assert "message" not in data

def test_json_is_the_only_payload(lab):
    r = lab.ajax("ajax_modern_accounts")
    assert r.headers["content-type"].startswith("application/json")
    keys = set(r.json())
    assert keys <= {"modern", "date", "router_login_state", "router_user_msgs", "folder_status"}, keys


@pytest.mark.parametrize("path", ["imap_x_zz", "imap__494e", "../../etc", "imap_a_494e424f5", "combined_inbox' OR 1", ""])
def test_hostile_list_paths_are_refused(lab, path):
    data, _ = lab.modern("ajax_modern_list", {"list_path": path}, params={"list_path": path})
    assert data == {"v": 1, "error": "bad_request"}

def test_too_many_server_ids_refused(lab):  # noqa
    ids = ",".join(["abc"] * 51)
    data, _ = lab.modern("ajax_modern_list", {"list_path": "combined_inbox", "imap_server_ids": ids, "imap_folder_ids": ",".join(["aa"] * 51)})
    assert data.get("error") == "bad_request"

def _imap_logins():
    try:
        return sum(1 for line in open("/tmp/dovecot.log") if "imap-login: Info: Login:" in line)
    except OSError:
        pytest.skip("dovecot log not available")

def test_refused_request_never_opens_a_mailbox():
    c = Cypht(); c.login("labuser", "labpass")
    before = _imap_logins()
    for _ in range(3):
        c.s.post(c.base, params={"page": "ajax_modern_accounts"}, data={"hm_page_key": c.key},
                 headers={"Origin": "https://evil.example", "X-Requested-With": "xmlhttprequest"})
        c.ajax("ajax_modern_message", {"imap_msg_uid": "x", "imap_server_id": "a", "folder": "zz"})
    assert _imap_logins() == before

def test_mail_data_is_not_cacheable(lab):
    r = lab.ajax("ajax_modern_accounts")
    cc = r.headers.get("Cache-Control", "").lower()
    assert "no-store" in cc or ("no-cache" in cc and "private" in cc), cc


def test_cursor_tampering_is_refused(lab):
    import base64
    evil = base64.urlsafe_b64encode(json.dumps({"v": 1, "o": {"../../x": 1}}).encode()).decode().rstrip("=")
    for cur in [evil, "not+base64", "A" * 9000]:
        d, _ = lab.modern("ajax_modern_list", {"list_path": "combined_inbox", "modern_cursor": cur})
        assert d.get("error") == "bad_request"

def test_message_without_read_only_flag_is_refused(lab, inbox):
    m = inbox[0]
    d, _ = lab.modern("ajax_modern_message", {"imap_msg_uid": m["uid"], "imap_server_id": m["account"], "folder": m["folder"]})
    assert d.get("error") == "bad_request"

def test_other_user_cannot_flag_labuser_messages(inbox):
    m = inbox[0]
    other = Cypht(); other.login("otheruser", "otherpass")
    d, _ = other.modern("ajax_modern_flag", {"imap_server_id": m["account"], "folder": m["folder"], "modern_uids": m["uid"], "modern_action": "flag"})
    assert d == {"ok": False, "v": 1}

def test_other_user_cannot_list_labuser_folder(inbox):
    m = inbox[0]
    other = Cypht(); other.login("otheruser", "otherpass")
    d, _ = other.modern("ajax_modern_list", {"list_path": f"imap_{m['account']}_{m['folder']}"})
    assert d["messages"] == [] and d["total"] == 0

@pytest.mark.parametrize("action", ["delete", "READ", "move", ""])
def test_flag_rejects_unknown_actions(lab, inbox, action):
    m = inbox[0]
    d, _ = lab.modern("ajax_modern_flag", {"imap_server_id": m["account"], "folder": m["folder"], "modern_uids": m["uid"], "modern_action": action})
    assert d.get("error") == "bad_request"


@pytest.mark.parametrize("page", PAGES)
def test_refused_request_keeps_session_data(page):
    """A refused request must not wipe the session's settings (save_user_data runs even after a halt)."""
    c = Cypht(); c.login("labuser", "labpass")
    c.modern(page, {"modern_settings": "not json", "list_path": "bad", "folder": "zz"})   # bad input
    good = c.key; c.key = "0" * 32
    c.ajax(page, {"x": "1"})                                                            # bad key
    c.key = good
    a, _ = c.modern("ajax_modern_accounts")
    assert len(a["accounts"]) == 3
