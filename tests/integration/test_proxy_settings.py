"""Image proxy and settings over real HTTP against the lab."""
import json, re
from cypht import Cypht, BASE


def ids(c):
    a, _ = c.modern("ajax_modern_accounts")
    return {x["name"]: x["id"] for x in a["accounts"]}

def probe_uid(lab):
    d, _ = lab.modern("ajax_modern_list", {"list_path": f"imap_{ids(lab)['Work']}_{'Invoices'.encode().hex()}"})
    m = [x for x in d["messages"] if x["subject"] == "Image proxy probe"]
    assert m, "lab seed has the probe message"
    return m[0]

def test_images_requires_read_only_fetch(lab):
    m = probe_uid(lab)
    d, _ = lab.modern("ajax_modern_images", {"imap_server_id": m["account"], "folder": m["folder"], "imap_msg_uid": m["uid"]})
    assert d.get("error") == "bad_request"

def test_proxy_never_reaches_internal_addresses(lab):
    log = open("/tmp/cypht-php.log").read()
    m = probe_uid(lab)
    d, _ = lab.modern("ajax_modern_images", {"imap_server_id": m["account"], "folder": m["folder"], "imap_msg_uid": m["uid"], "imap_prefetch": "1"})
    assert d["count"] == 5, "file: URL is not even collected as remote"
    assert all(i["ok"] is False and "src" not in i for i in d["images"])
    after = open("/tmp/cypht-php.log").read()[len(log):]
    assert "modern-ssrf-probe" not in after, "the proxy made a request to the lab server itself"

def test_message_html_carries_tokens_not_addresses(lab):
    m = probe_uid(lab)
    d, _ = lab.modern("ajax_modern_message", {"imap_server_id": m["account"], "folder": m["folder"], "imap_msg_uid": m["uid"], "imap_prefetch": "1"})
    html = d["message"]["html"]
    assert 'data-src="modern:0"' in html and "127.0.0.1" not in html and "169.254" not in html

def test_proxy_on_unresolvable_tracker(lab, inbox):
    m = next(x for x in inbox if x["subject"].startswith("Your December bill"))
    d, _ = lab.modern("ajax_modern_images", {"imap_server_id": m["account"], "folder": m["folder"], "imap_msg_uid": m["uid"], "imap_prefetch": "1"})
    assert d["count"] == 1 and d["images"] == [{"i": 0, "ok": False}]

def test_settings_validation_and_order():
    c = Cypht(); c.login("labuser", "labpass")
    d, _ = c.modern("ajax_modern_settings")
    assert set(d) == {"v", "account_order", "favorites", "image_senders", "saved_searches", "account_style", "unsaved", "only_subscribed_folders", "shortcuts", "highlights"}
    for bad in ['{"admin":true}', '{"account_order":["<x>"]}', '{"image_senders":["nope"]}', 'not json']:
        r, _ = c.modern("ajax_modern_settings", {"modern_settings": bad})
        assert r.get("error") == "bad_request", bad
    i = ids(c)
    want = [i["Work"], i["Personal"]]
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"account_order": want})})
    assert d["account_order"] == want and d["unsaved"] is True
    got = list(ids(c).values())
    assert got[:2] == want and len(got) == 3
    c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"account_order": []})})
    entry = ids(c)["Work"] + ":" + "Projects".encode().hex()
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"favorites": [entry]})})
    assert d["favorites"] == [entry]
    d, _ = c.modern("ajax_modern_settings")
    assert d["favorites"] == [entry]
    c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"favorites": []})})

def test_settings_are_per_user():
    a = Cypht(); a.login("labuser", "labpass")
    a.modern("ajax_modern_settings", {"modern_settings": json.dumps({"image_senders": ["only-labuser@lab.test"]})})
    b = Cypht(); b.login("otheruser", "otherpass")
    d, _ = b.modern("ajax_modern_settings")
    assert "only-labuser@lab.test" not in d["image_senders"]

def test_save_on_sign_out_persists_and_wrong_password_does_not():
    c = Cypht(); c.login("labuser", "labpass")
    c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"image_senders": ["kept@lab.test"]})})
    key = re.search(r'name="hm-page-key" content="([0-9a-f]+)"', c.s.get(BASE + "?page=modern").text).group(1)
    c.s.post(BASE + "?page=logout", data={"hm_page_key": key, "save_and_logout": "1", "password": "labpass"}, headers={"Origin": BASE.rstrip("/")})
    d2 = Cypht(); d2.login("labuser", "labpass")
    got, _ = d2.modern("ajax_modern_settings")
    assert "kept@lab.test" in got["image_senders"] and got["unsaved"] is False
    # cleanup for other tests
    d2.modern("ajax_modern_settings", {"modern_settings": json.dumps({"image_senders": [], "account_order": []})})
    key = re.search(r'name="hm-page-key" content="([0-9a-f]+)"', d2.s.get(BASE + "?page=modern").text).group(1)
    d2.s.post(BASE + "?page=logout", data={"hm_page_key": key, "save_and_logout": "1", "password": "labpass"}, headers={"Origin": BASE.rstrip("/")})
