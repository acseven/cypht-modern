"""Search, tags and folders over real HTTP against the lab."""
import json
import pytest
from cypht import Cypht
from test_move import append, find, wipe

H = lambda s: s.encode().hex()

@pytest.fixture(scope="module")
def ctx():
    c = Cypht(); c.login("labuser", "labpass")
    a, _ = c.modern("ajax_modern_accounts")
    return c, {x["name"]: x["id"] for x in a["accounts"]}

def search(c, q, scope="inboxes"):
    d, _ = c.modern("ajax_modern_search", {"modern_query": json.dumps(q), "modern_scope": scope})
    return d

def test_search_inboxes_and_everywhere(ctx):
    c, _ = ctx
    d = search(c, {"text": "bill"})
    assert [m["subject"] for m in d["messages"]][:1] == ["Your December bill is ready"]
    d = search(c, {"from": "newsletter", "since": "2026-12-01"})
    assert all(m["from"]["email"] == "news@newsletter.lab.test" for m in d["messages"]) and d["messages"]
    assert d["messages"] == sorted(d["messages"], key=lambda m: m["date"], reverse=True)
    probe = search(c, {"subject": "Image proxy probe"}, "everywhere")
    assert [m["subject"] for m in probe["messages"]] == ["Image proxy probe"], "everywhere includes other folders"
    assert search(c, {"subject": "Image proxy probe"})["messages"] == [], "inboxes only by default"

def test_search_unread_flagged(ctx):
    c, _ = ctx
    d = search(c, {"flagged": True})
    assert {m["subject"] for m in d["messages"]} == {"Notes from Thursday's meeting"}
    assert all(m["unread"] for m in search(c, {"unread": True, "from": "newsletter"})["messages"])

@pytest.mark.parametrize("q", ['{"text":"x","admin":1}', '{}', 'nope', '{"since":"2026-13-40"}', '{"tag":"a b"}', '{"text":' + json.dumps("x" * 300) + '}'])
def test_search_input_is_strict(ctx, q):
    c, _ = ctx
    d, _ = c.modern("ajax_modern_search", {"modern_query": q})
    assert d.get("error") == "bad_request"

def test_search_quotes_and_backslashes_are_harmless(ctx):
    c, _ = ctx
    d = search(c, {"text": 'x\\" OR ALL "'})
    assert d["messages"] == [], "no injected OR ALL: the value is searched literally (quotes and backslashes removed)"

def test_tags_add_list_search_remove(ctx):
    c, ids = ctx
    uid = append("work@lab.test", "Projects", "tag-me")
    ref = f"{ids['Work']}:{H('Projects')}:{uid}"
    d, _ = c.modern("ajax_modern_tag", {"modern_items": ref, "modern_action": "add", "modern_tag": "Cliente_A"})
    assert d["results"] == [{"from": ref, "ok": True}]
    l, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{ids['Work']}_{H('Projects')}"})
    assert next(m for m in l["messages"] if m["uid"] == uid)["tags"] == ["Cliente_A"]
    assert [m["subject"] for m in search(c, {"tag": "Cliente_A"}, "everywhere")["messages"]] == ["tag-me"]
    c.modern("ajax_modern_tag", {"modern_items": ref, "modern_action": "remove", "modern_tag": "Cliente_A"})
    l, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{ids['Work']}_{H('Projects')}"})
    assert next(m for m in l["messages"] if m["uid"] == uid)["tags"] == []
    wipe("work@lab.test", "Projects", "tag-me")

@pytest.mark.parametrize("tag", ["\\Seen", "\\Deleted", "a b", "x)", "(y", "", "z" * 65])
def test_tag_cannot_set_system_flags_or_inject(ctx, tag):
    c, ids = ctx
    d, _ = c.modern("ajax_modern_tag", {"modern_items": f"{ids['Work']}:{H('INBOX')}:1", "modern_action": "add", "modern_tag": tag})
    assert d.get("error") == "bad_request"

def names(c, sid):
    a, _ = c.modern("ajax_modern_accounts")
    return [f["path"] for f in next(x for x in a["accounts"] if x["id"] == sid)["folders"]]

def folder(c, sid, **kw):
    d, _ = c.modern("ajax_modern_folder", {"imap_server_id": sid, **kw}); return d

def test_folder_create_rename_move_delete(ctx):
    c, ids = ctx; p = ids["Work"]
    d = folder(c, p, modern_action="create", modern_name="Test", modern_parent=H("Projects"))
    assert d["ok"] and bytes.fromhex(d["folder"]).decode() == "Projects/Test"
    assert "Projects/Test" in names(c, p), "the new folder shows up without a reload"
    d = folder(c, p, modern_action="rename", folder=d["folder"], modern_name="Test 2")
    assert bytes.fromhex(d["folder"]).decode() == "Projects/Test 2", "renaming keeps it under its parent"
    d = folder(c, p, modern_action="rename", folder=d["folder"], modern_name="Test 2", modern_parent="")
    assert bytes.fromhex(d["folder"]).decode() == "Test 2", "moved to the top level"
    assert folder(c, p, modern_action="delete", folder=d["folder"])["ok"]
    assert "Test 2" not in names(c, p)

@pytest.mark.parametrize("kw", [
    {"modern_action": "create", "modern_name": "a/b"}, {"modern_action": "create", "modern_name": "INBOX"},
    {"modern_action": "create", "modern_name": "x\r\ny"}, {"modern_action": "create", "modern_name": "*"},
    {"modern_action": "create", "modern_name": " lead"},
])
def test_folder_bad_names(ctx, kw):
    c, ids = ctx
    d = folder(c, ids["Work"], **kw)
    assert d.get("ok") is False or d.get("error") == "bad_request"

def test_inbox_cannot_be_renamed_or_deleted(ctx):
    c, ids = ctx
    assert folder(c, ids["Work"], modern_action="delete", folder=H("INBOX"))["error"] == "inbox"
    assert folder(c, ids["Work"], modern_action="rename", folder=H("INBOX"), modern_name="X")["error"] == "inbox"

def test_folder_cannot_move_into_itself(ctx):
    c, ids = ctx
    d = folder(c, ids["Work"], modern_action="rename", folder=H("Projects"), modern_name="Projects", modern_parent=H("Projects/Phase 3"))
    assert d["error"] == "into_itself"

def test_search_single_folder(ctx):
    c, ids = ctx
    uid = append("work@lab.test", "Projects", "folder scope probe")
    try:
        d, _ = c.modern("ajax_modern_search", {"modern_query": json.dumps({"text": "probe"}), "modern_scope": "folder",
                                               "imap_server_id": ids["Work"], "folder": H("Projects")})
        assert [m["subject"] for m in d["messages"]] == ["folder scope probe"], "only the named folder is searched"
        assert all(m["account"] == ids["Work"] and m["folder"] == H("Projects") for m in d["messages"])
        assert c.modern("ajax_modern_search", {"modern_query": json.dumps({"text": "probe"}), "modern_scope": "folder",
                                               "imap_server_id": ids["Work"]})[0].get("error") == "bad_request", "folder scope needs a folder"
    finally:
        wipe("work@lab.test", "Projects", "folder scope probe")

def test_previews_are_readable_and_read_only(ctx):
    c, ids = ctx
    l, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{ids['Work']}_{H('INBOX')}", "modern_limit": "10"})
    msgs = l["messages"][:2]
    assert len(msgs) == 2
    d, _ = c.modern("ajax_modern_previews", {"imap_server_id": ids["Work"], "folder": H("INBOX"), "modern_uids": ",".join(m["uid"] for m in msgs)})
    assert isinstance(d["previews"], dict) and len(d["previews"]) == 2
    assert all(isinstance(v, str) and v for v in d["previews"].values()), "every asked uid gets a readable preview"
    l2, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{ids['Work']}_{H('INBOX')}", "modern_limit": "10"})
    after = {m["uid"]: m["unread"] for m in l2["messages"]}
    assert all(after[m["uid"]] == m["unread"] for m in msgs), "BODY.PEEK: previews never mark messages read"
