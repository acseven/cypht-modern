"""Folders and subscriptions over real HTTP against the lab."""
import base64, json, subprocess
import pytest
from cypht import Cypht

H = lambda s: s.encode().hex()

@pytest.fixture
def ctx():
    c = Cypht(); c.login("labuser", "labpass")
    a, _ = c.modern("ajax_modern_accounts")
    ids = {x["name"]: x["id"] for x in a["accounts"]}
    yield c, ids
    for n in ("Zz Moved/Sub", "Zz Moved", "Zz Test/Sub", "Zz Test", "Zz Solo"):   # leave the lab as found
        folder(c, ids["Work"], modern_action="delete", folder=H(n))
    folder(c, ids["Work"], modern_action="detect")

def folder(c, sid, **kw):
    d, _ = c.modern("ajax_modern_folder", {"imap_server_id": sid, **kw}); return d

def rows(c, sid):
    d, _ = c.modern("ajax_modern_folders", {"imap_server_id": sid})
    assert d["ok"], d
    return {r["hex"]: r for r in d["folders"]}

def test_list_has_exactly_the_planned_fields(ctx):
    c, ids = ctx
    for sid in ids.values():
        r = rows(c, sid)
        for row in r.values():
            assert list(row) == ["hex", "name", "parent_hex", "delim", "noselect", "subscribed", "special", "sieve_used"]
    w = rows(c, ids["Work"])
    assert w[H("Projects/Phase 3")]["parent_hex"] == H("Projects") and w[H("Projects/Phase 3")]["name"] == "Phase 3"
    assert w[H("Projects")]["subscribed"] is True and w[H("Projects/Phase 3")]["subscribed"] is True   # the lab seed subscribes all; a parent with a subscribed child reads right (upstream F16)
    assert w[H("Sent")]["special"] == "sent" and w[H("Drafts")]["special"] == "drafts"

def test_list_unknown_account_is_refused_without_detail(ctx):
    c, _ = ctx
    d, _ = c.modern("ajax_modern_folders", {"imap_server_id": "nope"})
    assert d == {"ok": False, "error": "account_unavailable", "v": 1}

def test_role_set_read_back_and_cleared(ctx):
    c, ids = ctx; w = ids["Work"]
    assert folder(c, w, modern_action="create", modern_name="Zz Test")["ok"]
    d = folder(c, w, modern_action="special", folder=H("Zz Test"), modern_role="junk")
    assert d["ok"] and d["special"]["junk"] == H("Zz Test")
    assert rows(c, w)[H("Zz Test")]["special"] == "junk"
    folder(c, w, modern_action="special", folder=H("Zz Test"), modern_role="draft")   # writes only the draft entry
    d = folder(c, w, modern_action="unspecial", modern_role="draft")
    assert d["ok"] and d["special"]["junk"] == H("Zz Test"), "the junk entry is untouched"
    d = folder(c, w, modern_action="unspecial", modern_role="junk")
    assert d["ok"] and rows(c, w)[H("Zz Test")]["special"] is None
    folder(c, w, modern_action="detect")
    assert rows(c, w)[H("Drafts")]["special"] == "drafts"

def test_junk_role_can_be_cleared(ctx):
    """Clearing a role also works for Junk (see upstream F11)."""
    c, ids = ctx; w = ids["Work"]
    folder(c, w, modern_action="create", modern_name="Zz Test")
    folder(c, w, modern_action="special", folder=H("Zz Test"), modern_role="junk")
    assert folder(c, w, modern_action="unspecial", modern_role="junk")["ok"]
    assert rows(c, w)[H("Zz Test")]["special"] is None

def test_special_needs_an_existing_selectable_folder(ctx):
    c, ids = ctx; w = ids["Work"]
    assert folder(c, w, modern_action="special", folder=H("No Such"), modern_role="sent")["error"] == "not_found"
    assert folder(c, w, modern_action="special", folder=H("INBOX"), modern_role="sent")["ok"]
    folder(c, w, modern_action="detect")
    assert rows(c, w)[H("Sent")]["special"] == "sent"

def test_rename_and_delete_keep_roles_honest(ctx):
    c, ids = ctx; w = ids["Work"]
    folder(c, w, modern_action="create", modern_name="Zz Test")
    folder(c, w, modern_action="create", modern_name="Sub", modern_parent=H("Zz Test"))
    folder(c, w, modern_action="special", folder=H("Zz Test/Sub"), modern_role="archive")
    d = folder(c, w, modern_action="rename", folder=H("Zz Test"), modern_name="Zz Moved")
    assert d["ok"] and d["special"]["archive"] == H("Zz Moved/Sub"), "the role follows the renamed subtree"
    assert rows(c, w)[H("Zz Moved/Sub")]["special"] == "archive"
    d = folder(c, w, modern_action="delete", folder=H("Zz Moved"))
    assert d["ok"] and d["special"].get("archive") != H("Zz Moved/Sub")
    assert H("Zz Moved/Sub") not in rows(c, w)
    folder(c, w, modern_action="detect")

def test_create_or_rename_onto_an_existing_folder_says_exists(ctx):
    c, ids = ctx; w = ids["Work"]
    assert folder(c, w, modern_action="create", modern_name="Zz Test")["ok"]
    assert folder(c, w, modern_action="create", modern_name="Zz Test")["error"] == "exists"
    assert folder(c, w, modern_action="create", modern_name="Zz Solo")["ok"]
    assert folder(c, w, modern_action="rename", folder=H("Zz Solo"), modern_name="Zz Test")["error"] == "exists"
    assert H("Zz Solo") in rows(c, w), "the refused rename moved nothing"

def test_subscribe_state_reads_back(ctx):
    c, ids = ctx; w = ids["Work"]
    assert folder(c, w, modern_action="unsubscribe", folder=H("Projects/Phase 3"))["ok"]
    assert rows(c, w)[H("Projects/Phase 3")]["subscribed"] is False
    assert folder(c, w, modern_action="subscribe", folder=H("Projects/Phase 3"))["ok"]
    assert rows(c, w)[H("Projects/Phase 3")]["subscribed"] is True
    assert folder(c, w, modern_action="unsubscribe", folder=H("Projects"))["ok"]
    assert rows(c, w)[H("Projects")]["subscribed"] is False
    assert folder(c, w, modern_action="subscribe", folder=H("Projects"))["ok"]   # back as the lab seed has it
    assert rows(c, w)[H("Projects")]["subscribed"] is True

def test_subscribe_unknown_folder_changes_nothing(ctx):
    c, ids = ctx; w = ids["Work"]
    before = json.dumps(rows(c, w), sort_keys=True)
    assert folder(c, w, modern_action="subscribe", folder=H("Ghost"))["error"] == "not_found"
    assert json.dumps(rows(c, w), sort_keys=True) == before

@pytest.mark.parametrize("name", ['a"b', "a\\b", "a\r\nb", "x\x00y"])
def test_subscribe_refuses_quote_breaking_names(ctx, name):
    c, ids = ctx; w = ids["Work"]
    before = json.dumps(rows(c, w), sort_keys=True)
    assert folder(c, w, modern_action="subscribe", folder=H(name)).get("error") == "bad_request"
    assert json.dumps(rows(c, w), sort_keys=True) == before

def test_bad_shapes_are_refused_and_change_nothing(ctx):
    c, ids = ctx; w = ids["Work"]
    before = json.dumps(rows(c, w), sort_keys=True)
    for kw in ({"modern_action": "special", "folder": H("Sent"), "modern_role": "inbox"},
               {"modern_action": "special", "folder": H("Sent")},
               {"modern_action": "unspecial", "modern_role": "sent", "folder": H("Sent")},
               {"modern_action": "detect", "modern_name": "x"},
               {"modern_action": "subscribe", "folder": H("Sent"), "modern_role": "sent"},
               {"modern_action": "delete", "folder": H("Sent"), "modern_role": "sent"}):
        assert folder(c, w, **kw).get("error") == "bad_request", kw
    assert json.dumps(rows(c, w), sort_keys=True) == before

def test_only_subscribed_setting_is_a_bool_and_is_classic_cypht_key(ctx):
    c, _ = ctx
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"only_subscribed_folders": True})})
    assert d["only_subscribed_folders"] is True
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"only_subscribed_folders": "yes"})})
    assert d.get("error") == "bad_request"
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"only_subscribed_folders": False})})
    assert d["only_subscribed_folders"] is False

def sieve_put(user, name, script):
    return subprocess.run(["doveadm", "sieve", "put", "-u", user, name], input=script, text=True, capture_output=True)

def test_delete_refused_when_a_sieve_filter_uses_the_folder(ctx):
    c, ids = ctx; p = ids["Personal"]
    d = folder(c, p, modern_action="create", modern_name="Zz Test")
    assert d["ok"]
    obj = base64.b64encode(json.dumps([{"action": "move", "value": "Zz Test"}]).encode()).decode()
    r = sieve_put("personal@lab.test", "zz_filter", f"# CYPHT GENERATED CONDITION\n# x\n# {obj}\n")
    try:
        if r.returncode != 0: pytest.skip("doveadm sieve not usable here: " + r.stderr[:80])
        assert rows(c, p)[H("Zz Test")]["sieve_used"] is True
        assert folder(c, p, modern_action="delete", folder=H("Zz Test"))["error"] == "sieve_used"
        assert H("Zz Test") in rows(c, p), "refused delete changed nothing"
    finally:
        subprocess.run(["doveadm", "sieve", "delete", "-u", "personal@lab.test", "zz_filter"], capture_output=True)
        folder(c, p, modern_action="delete", folder=H("Zz Test"))

def test_sidebar_honours_only_subscribed(ctx):
    c, ids = ctx; w = ids["Work"]
    names = lambda: {f["path"] for a in c.modern("ajax_modern_accounts")[0]["accounts"] if a["id"] == w for f in a["folders"]}
    assert folder(c, w, modern_action="create", modern_name="Zz Solo")["ok"]
    assert folder(c, w, modern_action="unsubscribe", folder=H("Zz Solo"))["ok"]
    try:
        assert "Zz Solo" in names()
        d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"only_subscribed_folders": True})})
        assert d["only_subscribed_folders"] is True
        assert "Zz Solo" not in names() and "INBOX" in names()
    finally:
        c.modern("ajax_modern_settings", {"modern_settings": json.dumps({"only_subscribed_folders": False})})
    assert "Zz Solo" in names()
