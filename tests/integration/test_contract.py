"""Shape and content of the JSON contract against the seeded lab mail (lab/seed.py)."""
import re

ISO = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

def test_three_accounts_with_roles(accounts):
    names = [a["name"] for a in accounts]
    assert sorted(names) == ["Personal", "Studio", "Work"]
    for a in accounts:
        assert a["connected"] is True
        roles = {f["role"] for f in a["folders"]}
        assert {"inbox", "sent", "drafts", "trash", "archive"} <= roles
        assert a["folders"][0]["role"] == "inbox"

def test_nested_folder(accounts):
    work = next(a for a in accounts if a["name"] == "Work")
    phase = next(f for f in work["folders"] if f["path"] == "Projects/Phase 3")
    assert (phase["name"], phase["parent"], phase["depth"]) == ("Phase 3", "Projects", 1)

def test_unread_counts_match_list(accounts, inbox):
    for a in accounts:
        inbox_folder = next(f for f in a["folders"] if f["role"] == "inbox")
        unread = sum(1 for m in inbox if m["account"] == a["id"] and m["unread"])
        assert inbox_folder["unread"] == unread

def test_combined_inbox_merges_and_sorts(inbox):
    assert len(inbox) == 72, "all mail, not only Cypht's one-week window"
    assert len({m["account"] for m in inbox}) == 3
    dates = [m["date"] for m in inbox]
    assert all(ISO.match(d) for d in dates)
    assert dates == sorted(dates, reverse=True)
    assert len(set(dates)) == len(dates), "dates come from the message, not from the fetch time"
    by = {m["from"]["name"]: m["date"] for m in inbox}
    assert by["Maya Chen"] > by["City Power"] > by["Cloud Hosting"] > by["Sam Patel"]
    assert len({m["id"] for m in inbox}) == len(inbox)

def test_flags_from_seed(inbox):
    by = {m["from"]["name"]: m for m in inbox}
    assert by["Emma Wilson"]["unread"] and not by["Emma Wilson"]["flagged"]
    assert not by["Leo Martins"]["unread"] and by["Leo Martins"]["flagged"]
    assert by["Maya Chen"]["has_attachment"]
    assert by["Ünïcödé Sender"]["subject"] == "Assunto com acentos ção"

def test_single_folder_list(lab, accounts):
    studio = next(a for a in accounts if a["name"] == "Studio")
    data, _ = lab.modern("ajax_modern_list", {"list_path": f"imap_{studio['id']}_494e424f58", "imap_server_ids": studio["id"], "imap_folder_ids": "494e424f58"},
                         params={"list_path": f"imap_{studio['id']}_494e424f58"})
    assert data["count"] == 5
    assert {m["account"] for m in data["messages"]} == {studio["id"]}

def test_unread_and_flagged_lists(lab, inbox):
    from conftest import walk
    unread = walk(lab, "unread")
    assert unread and all(m["unread"] for m in unread)
    assert {m["id"] for m in unread} == {m["id"] for m in inbox if m["unread"]}
    flagged = walk(lab, "flagged")
    assert [m["from"]["name"] for m in flagged] == ["Leo Martins"]

def test_message_plain_text_and_attachment(lab, inbox):
    m = next(x for x in inbox if x["from"]["name"] == "Maya Chen")
    data, _ = lab.modern("ajax_modern_message", {"imap_msg_uid": m["uid"], "imap_server_id": m["account"], "folder": m["folder"], "imap_prefetch": "1"})
    msg = data["message"]
    assert msg["id"] == m["id"] and msg["html"] is None
    assert "revised proposal" in msg["text"]
    assert msg["attachments"] == [{"part": "0.2", "name": "Proposal_rev2.pdf", "mime": "application/pdf", "size": 18, "inline": False}]

def test_contract_version(lab):
    for page in ["ajax_modern_accounts", "ajax_modern_list"]:
        data, _ = lab.modern(page, {"list_path": "combined_inbox"})
        assert data["v"] == 1

# ---------- paging ----------

def test_paging_walk_small_pages(lab, inbox):
    from conftest import walk
    pages = walk(lab, limit="10")
    assert [m["id"] for m in pages] == [m["id"] for m in inbox]

def test_paging_includes_old_mail(inbox):
    oldest = min(m["date"] for m in inbox)
    import datetime
    age = datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(oldest.replace("Z", "+00:00"))
    assert age.days >= 60

def test_first_page_reports_total_and_cursor(lab):
    d, _ = lab.modern("ajax_modern_list", {"list_path": "combined_inbox", "modern_limit": "20"})
    assert d["count"] == 20 and d["total"] == 72 and d["next_cursor"]

def test_server_previews(inbox):
    by = {m["from"]["name"]: m for m in inbox}
    assert by["Maya Chen"]["preview"].startswith("Hi")
    assert "boundary" not in by["Maya Chen"]["preview"].lower()

# ---------- reading and flags ----------

def _flag(lab, m, action):
    d, _ = lab.modern("ajax_modern_flag", {"imap_server_id": m["account"], "folder": m["folder"], "modern_uids": m["uid"], "modern_action": action})
    return d

def _state(lab, m):
    from conftest import walk
    return next(x for x in walk(lab) if x["id"] == m["id"])

def test_opening_a_message_does_not_mark_it_read(lab, inbox):
    m = next(x for x in inbox if x["from"]["name"] == "Emma Wilson")
    assert _flag(lab, m, "unread")["ok"]
    lab.modern("ajax_modern_message", {"imap_msg_uid": m["uid"], "imap_server_id": m["account"], "folder": m["folder"], "imap_prefetch": "1"})
    assert _state(lab, m)["unread"] is True

def test_flag_round_trip(lab, inbox):
    m = next(x for x in inbox if x["from"]["name"] == "Emma Wilson")
    assert _flag(lab, m, "read")["ok"] and _state(lab, m)["unread"] is False
    assert _flag(lab, m, "unread")["ok"] and _state(lab, m)["unread"] is True
    assert _flag(lab, m, "flag")["ok"] and _state(lab, m)["flagged"] is True
    assert _flag(lab, m, "unflag")["ok"] and _state(lab, m)["flagged"] is False

def test_about_versions(lab):
    d, _ = lab.modern("ajax_modern_about")
    shipped = re.search(r"'CYPHT_VERSION',\s*'([^']+)'", open("/srv/lab/cypht/lib/version.php").read()).group(1)
    assert d["cypht"] == shipped, "Cypht's own CYPHT_VERSION"
    assert re.match(r"^20\d\d\.\d\d\.\d+$", d["module"])
    assert d["update_check"] is False and d["update"] is None, "DISABLE_VERSION_CHECK=true in the lab, so no network call"
    assert d["user"] == "labuser"
    assert set(d) == {"v", "cypht", "module", "update", "update_check", "user", "pages"}

def test_sign_out_from_modern_shell():
    from cypht import Cypht, BASE
    c = Cypht(); c.login("labuser", "labpass")
    shell = c.s.get(BASE + "?page=modern").text
    key = re.search(r'name="hm-page-key" content="([0-9a-f]+)"', shell).group(1)
    c.s.post(BASE + "?page=logout", data={"hm_page_key": key, "logout": "1"}, headers={"Origin": BASE.rstrip("/")})
    after = c.s.get(BASE + "?page=modern").text
    assert 'name="hm-page-key"' not in after, "session is gone after sign out"
    c.key = key
    r = c.ajax("ajax_modern_about")
    assert "modern" not in r.json()

def test_reply_headers_for_conversations(inbox):
    q = next(m for m in inbox if m["subject"] == "Kitchen redesign quote")
    r = next(m for m in inbox if m["subject"] == "Re: Kitchen redesign quote")
    assert q["message_id"] == "<quote-1@client.lab.test>"
    assert r["in_reply_to"] == q["message_id"]
