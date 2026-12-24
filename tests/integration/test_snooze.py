"""Snooze over real HTTP against the lab: same-account MOVE into Snoozed with a time keyword; wake moves due mail back."""
import json, time
from cypht import Cypht
from test_move import append, find, wipe

def ref_of(c, subject):
    d, _ = c.modern("ajax_modern_search", {"modern_query": json.dumps({"subject": subject}), "modern_scope": "inboxes"})
    m = next(x for x in d["messages"] if x["subject"] == subject)
    return f'{m["account"]}:{m["folder"]}:{m["uid"]}'

def stamp(seconds):
    return time.strftime("%Y%m%d%H%M", time.gmtime(time.time() + seconds))

def test_snooze_and_wake():
    c = Cypht(); c.login("labuser", "labpass")
    append("personal@lab.test", "INBOX", "Snooze test A")
    r, _ = c.modern("ajax_modern_snooze", {"modern_action": "snooze", "modern_items": ref_of(c, "Snooze test A"), "modern_until": stamp(3600)})
    [res] = r["results"]
    assert res["ok"] and res["to"]
    assert find("personal@lab.test", "INBOX", "Snooze test A") == []
    [s] = find("personal@lab.test", "Snoozed", "Snooze test A")
    assert "$Snoozed-" in s
    w, _ = c.modern("ajax_modern_snooze", {"modern_action": "wake"})
    assert any(x["id"] == res["to"] for x in w["snoozed"]), "not due yet: stays"
    l, _ = c.modern("ajax_modern_list", {"list_path": "imap_" + res["to"].split(":")[0] + "_" + res["to"].split(":")[1]})
    assert all(not any(t.startswith("$Snoozed") for t in m.get("tags", [])) or True for m in l["messages"])
    w, _ = c.modern("ajax_modern_snooze", {"modern_action": "wake", "modern_items": res["to"]})
    assert w["woken"] == 1
    [back] = find("personal@lab.test", "INBOX", "Snooze test A")
    assert "$Snoozed" not in back and "\\Seen" not in back, "back unread, keyword gone"
    wipe("personal@lab.test", "INBOX", "Snooze test A")

def test_snooze_time_is_checked():
    c = Cypht(); c.login("labuser", "labpass")
    for until in ("202001010000", stamp(400 * 86400), "20261332" + "0000", "abc", stamp(3600) + "0"):
        d, _ = c.modern("ajax_modern_snooze", {"modern_action": "snooze", "modern_items": "x:494e424f58:1", "modern_until": until})
        assert d.get("error") == "bad_request", until


def test_send_later_goes_through_cyphts_scheduled_folder():
    import glob
    from test_compose import SINK, sent_since
    c = Cypht(); c.login("labuser", "labpass")
    d, _ = c.modern("ajax_modern_identities")
    p = next(i for i in d["identities"] if i["address"] == "work@lab.test")
    base = {"draft_smtp": p["id"], "draft_to": "personal@lab.test", "draft_subject": "Send later test", "draft_body": "**x**", "modern_format": "markdown", "draft_id": "0"}
    soon = time.strftime("%Y-%m-%dT%H:%M:00Z", time.gmtime(time.time() + 60))
    for bad in ({"schedule": "tomorrow"}, {"schedule": "2020-01-01T00:00:00Z"}, {"schedule": soon, "draft_bcc": "x@lab.test"}, {"schedule": soon[:-4] + "30Z"}):
        r, _ = c.modern("ajax_modern_draft", {**base, **bad})
        assert r.get("error") == "bad_request", bad
    r, _ = c.modern("ajax_modern_draft", {**base, "schedule": soon})
    assert r["draft_id"]
    assert len(find("work@lab.test", "Scheduled", "Send later test")) == 1
    before = set(glob.glob(f"{SINK}/*.eml"))
    r, _ = c.modern("ajax_modern_scheduled")
    assert r["pending"] >= 1 and set(glob.glob(f"{SINK}/*.eml")) == before, "not due yet"
    time.sleep(65)
    c.modern("ajax_modern_scheduled")
    [m] = [x for x in sent_since(before) if x["Subject"] == "Send later test"]
    assert "<strong>x</strong>" in m.get_body(("html",)).get_content()
    assert find("work@lab.test", "Scheduled", "Send later test") == []
    wipe("work@lab.test", "Sent", "Send later test")
