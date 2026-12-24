"""Identities over real HTTP against the lab, through Cypht's own profile handlers."""
import glob, json, re
import pytest
from cypht import Cypht, BASE
from test_compose import SINK, sent_since, send

NEW = "newid@example.test"

def login():
    c = Cypht(); c.login("labuser", "labpass"); return c

def listing(c):
    d, _ = c.modern("ajax_modern_identities")
    return d

def act(c, action, **kw):
    d, _ = c.modern("ajax_modern_identity", {"modern_action": action, **kw})
    return d

def fields(d, address=NEW, **over):
    base = {"modern_name": "New Person", "modern_address": address, "modern_replyto": address, "imap_server_id": d["identities"][0]["account"],
            "modern_smtp": d["smtp_servers"][0]["id"], "modern_remark": ""}
    return {**base, **over}

def profiles_page(c):
    # Cypht prints a clock with seconds on every page; without it two reads can be compared.
    return re.sub(r">\d{1,2}:\d\d:\d\d</div>", "></div>", c.s.get(BASE + "?page=profiles").text)

def snapshot(c):
    return json.dumps(listing(c)["identities"], sort_keys=True)

def find(d, address):
    return next((i for i in d["identities"] if i["address"] == address), None)

@pytest.fixture
def c():
    c = login()
    yield c
    for i in listing(c)["identities"]:
        if i["address"] in (NEW, "other@example.test") and not i["locked"]:
            act(c, "delete", modern_profile=i["profile_id"])

def test_create_edit_default_delete_round_trip(c):
    d = listing(c)
    before = len(d["identities"])
    out = act(c, "create", **fields(d, modern_replyto="r@example.test", modern_remark="work"))
    assert out["ok"] is True and out["identity"]["address"] == NEW
    i = find(listing(c), NEW)
    assert (i["name"], i["replyto"], i["remark"], i["default"], i["locked"]) == ("New Person", "r@example.test", "work", False, False)
    assert i["smtp"] == d["smtp_servers"][0]["id"] and len(listing(c)["identities"]) == before + 1
    assert NEW in profiles_page(c), "classic Cypht lists the stored profile"
    out = act(c, "edit", modern_profile=i["profile_id"], **fields(d, modern_name="Renamed", modern_remark="x"))
    assert out["ok"] is True
    j = find(listing(c), NEW)
    assert (j["name"], j["remark"], j["profile_id"]) == ("Renamed", "x", i["profile_id"])
    assert act(c, "default", modern_profile=i["profile_id"])["ok"] is True
    ids = listing(c)["identities"]
    assert [x["address"] for x in ids if x["default"]] == [NEW]
    old = next(x for x in ids if x["address"] != NEW and x["profile_id"])
    act(c, "default", modern_profile=old["profile_id"])
    assert act(c, "delete", modern_profile=i["profile_id"])["ok"] is True
    assert find(listing(c), NEW) is None and len(listing(c)["identities"]) == before

def test_edit_keeps_signature_and_default(c):
    d = listing(c)
    act(c, "create", **fields(d))
    i = find(listing(c), NEW)
    c.modern("ajax_modern_signature", {"modern_profile": i["profile_id"], "modern_format": "text", "modern_sig": "Hello"})
    act(c, "edit", modern_profile=i["profile_id"], **fields(d, modern_name="Again"))
    j = find(listing(c), NEW)
    assert j["sig_text"] == "Hello" and j["name"] == "Again"

def test_server_and_user_come_from_the_account_not_the_request(c):
    d = listing(c)
    # Cypht drops post fields that are not on its allow-list, so these never reach the handler
    assert act(c, "create", **fields(d, server="evil.example.test", user="mallory"))["ok"] is True
    page = profiles_page(c)
    assert "evil.example.test" not in page and "mallory" not in page

def test_duplicate_is_refused(c):
    d = listing(c)
    assert act(c, "create", **fields(d))["ok"] is True
    n = len(listing(c)["identities"])
    out = act(c, "create", **fields(d))
    assert out == {"v": 1, "ok": False, "error": "duplicate"} or out.get("error") == "duplicate"
    assert len(listing(c)["identities"]) == n

def test_unknown_account_or_smtp_refused(c):
    d = listing(c)
    before = snapshot(c)
    assert act(c, "create", **fields(d, imap_server_id="nope"))["error"] == "not_found"
    assert act(c, "create", **fields(d, modern_smtp="nope"))["error"] == "not_found"
    assert act(c, "delete", modern_profile="nope")["error"] == "not_found"
    assert act(c, "default", modern_profile="nope")["error"] == "not_found"
    assert snapshot(c) == before

BAD = [
    {"modern_action": "frob"},
    {"modern_action": "create", "modern_name": "", "modern_address": NEW, "modern_replyto": "r@example.test", "imap_server_id": "s", "modern_smtp": "s"},
    {"modern_action": "create", "modern_name": "A", "modern_address": "not-an-email", "modern_replyto": "r@example.test", "imap_server_id": "s", "modern_smtp": "s"},
    {"modern_action": "create", "modern_name": "A", "modern_address": NEW, "modern_replyto": "bad", "imap_server_id": "s", "modern_smtp": "s"},
    {"modern_action": "create", "modern_name": "A\x00", "modern_address": NEW, "modern_replyto": "r@example.test", "imap_server_id": "s", "modern_smtp": "s"},
    {"modern_action": "create", "modern_name": "A", "modern_address": NEW, "modern_replyto": "", "imap_server_id": "s", "modern_smtp": "s"},
    {"modern_action": "delete"},
    {"modern_action": "default", "modern_profile": "../x"},
    {"modern_action": "delete", "modern_profile": "p", "modern_name": "A"},
]

@pytest.mark.parametrize("post", BAD)
def test_refused_request_changes_nothing(c, post):
    before, page = snapshot(c), profiles_page(c)
    out, _ = c.modern("ajax_modern_identity", post)
    assert out.get("ok") is not True and out.get("error")
    assert snapshot(c) == before and profiles_page(c) == page

def test_refused_by_guard_changes_nothing(c):
    d = listing(c)
    before = snapshot(c)
    body = {"modern_action": "create", **fields(d)}
    assert c.ajax("ajax_modern_identity", body, key=False).json().get("modern") is None
    assert c.ajax("ajax_modern_identity", body, origin=False).json().get("modern") is None
    assert c.ajax("ajax_modern_identity", body, method="GET").json().get("modern") is None
    assert snapshot(c) == before

def test_classic_cypht_keeps_working_with_stored_profile(c):
    """Same keys as the classic profile form stores; classic compose lists the new address."""
    d = listing(c)
    act(c, "create", **fields(d))
    assert NEW in c.s.get(BASE + "?page=compose").text
    page = c.s.get(BASE + "?page=profiles").text
    assert NEW in page

def test_output_has_only_allowed_keys(c):
    d = listing(c)
    out = act(c, "create", **fields(d))
    assert set(out) <= {"v", "ok", "error", "profile_id", "identity"}
    assert set(out["identity"]) == {"name", "address", "replyto", "remark", "smtp", "account", "default", "locked", "profile_id", "sig_kind", "sig_html", "sig_text"}
    assert set(d["smtp_servers"][0]) == {"id", "name"}
    assert "pass" not in json.dumps(d).lower()

def test_edit_into_a_duplicate_is_refused_but_own_values_are_fine(c):
    d = listing(c)
    act(c, "create", **fields(d, modern_replyto="a@example.test"))
    act(c, "create", **fields(d, address="other@example.test", modern_replyto="b@example.test"))
    one, two = find(listing(c), NEW), find(listing(c), "other@example.test")
    before = snapshot(c)
    assert act(c, "edit", modern_profile=two["profile_id"], **fields(d, address=NEW, modern_replyto="b@example.test"))["error"] == "duplicate"
    assert act(c, "edit", modern_profile=two["profile_id"], **fields(d, address="other@example.test", modern_replyto="a@example.test"))["error"] == "duplicate"
    assert snapshot(c) == before
    assert act(c, "edit", modern_profile=two["profile_id"], **fields(d, address="other@example.test", modern_replyto="b@example.test", modern_name="Same"))["ok"] is True

def test_sent_mail_carries_the_identitys_reply_to(c):
    d = listing(c)
    act(c, "create", **fields(d, modern_replyto="reply@example.test"))
    i = find(listing(c), NEW)
    before = set(glob.glob(f"{SINK}/*.eml"))
    assert send(c, i)["sent"] is True
    [m] = sent_since(before)
    assert m["Reply-To"] == "reply@example.test" and m["From"] == f"New Person <{NEW}>"
