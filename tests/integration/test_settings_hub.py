"""Settings screen endpoints over real HTTP against the lab."""
import json
from cypht import Cypht


def login():
    c = Cypht(); c.login("labuser", "labpass")
    return c

def ids(c):
    a, _ = c.modern("ajax_modern_accounts")
    return {x["name"]: x["id"] for x in a["accounts"]}

def test_about_lists_available_cypht_pages():
    d, _ = login().modern("ajax_modern_about")
    assert {"servers", "settings", "profiles"} <= set(d["pages"])
    assert all(p.replace("_", "").isalpha() for p in d["pages"])

def test_account_style_round_trip_and_refusals():
    c = login()
    studio = ids(c)["Studio"]
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"account_style": {studio: {"mono": "s7", "color": "teal"}}})})
    assert d["account_style"] == {studio: {"mono": "S7", "color": "teal"}} and d["unsaved"] is True
    for bad in [{studio: {"color": "#123456"}}, {studio: {"mono": "abc"}}, {studio: {"mono": "<"}}, [{"mono": "A"}]]:
        r, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"account_style": bad})})
        assert r.get("error") == "bad_request", bad
    d, _ = c.modern("ajax_modern_settings")
    assert d["account_style"] == {studio: {"mono": "S7", "color": "teal"}}, "refused requests change nothing"
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": '{"account_style":{}}'})
    assert d["account_style"] == {}

def test_connection_test_signs_in_and_never_returns_secrets():
    c = login()
    for name, acct in ids(c).items():
        r = c.ajax("ajax_modern_test", {"imap_server_id": acct})
        assert "labpass" not in r.text, "password never in the response"
        d = json.loads(r.json()["modern"])
        assert d["account"] == acct
        assert d["imap"]["ok"] is True and d["imap"]["error"] is None, name
        assert d["imap"]["server"]["host"] == "127.0.0.1" and d["imap"]["server"]["port"] == 143
        assert set(d["imap"]["server"]) == {"host", "port", "tls", "user", "oauth"}
        assert d["smtp"] and d["smtp"]["ok"] is True and d["smtp"]["server"]["port"] == 2525, name

def test_connection_test_unknown_account():
    d, _ = login().modern("ajax_modern_test", {"imap_server_id": "doesnotexist"})
    assert d.get("error") == "not_found"

def test_connection_test_bad_id_is_refused():
    d, _ = login().modern("ajax_modern_test", {"imap_server_id": "../../etc"})
    assert d.get("error") == "bad_request"
