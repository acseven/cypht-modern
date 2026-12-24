"""Move, copy, trash, archive, delete against the lab. Each test adds its own messages over IMAP and cleans up."""
import imaplib, json, re, time, email.utils
from datetime import datetime, timezone
import pytest
from cypht import Cypht

def imap(user):
    c = imaplib.IMAP4("127.0.0.1", 143); c.login(user, "labpass"); return c

def append(user, folder, subject, flags="", date=None):
    c = imap(user)
    raw = (f"From: Test <t@lab.test>\r\nTo: {user}\r\nSubject: {subject}\r\nDate: {email.utils.formatdate()}\r\n"
           f"Message-ID: <{subject.replace(' ', '-')}-{time.time_ns()}@lab.test>\r\n\r\nbody\r\n").encode()
    c.append(f'"{folder}"', f"({flags})" if flags else None, date, raw)
    c.select(f'"{folder}"'); _, d = c.uid("SEARCH", None, f'HEADER Subject "{subject}"')
    c.logout()
    return d[0].split()[-1].decode()

def find(user, folder, subject):
    c = imap(user); c.select(f'"{folder}"')
    _, d = c.uid("SEARCH", None, f'HEADER Subject "{subject}"')
    flags = []
    for u in d[0].split():
        _, f = c.uid("FETCH", u, "(FLAGS)"); flags.append(f[0].decode())
    c.logout()
    return flags

def wipe(user, folder, subject):
    c = imap(user); c.select(f'"{folder}"')
    _, d = c.uid("SEARCH", None, f'HEADER Subject "{subject}"')
    for u in d[0].split():
        c.uid("STORE", u, "+FLAGS", "(\\Deleted)"); c.uid("EXPUNGE", u)
    c.logout()

H = lambda s: s.encode().hex()

@pytest.fixture(scope="module")
def ctx():
    c = Cypht(); c.login("labuser", "labpass")
    a, _ = c.modern("ajax_modern_accounts")
    ids = {x["name"]: x["id"] for x in a["accounts"]}
    return c, ids

def move(c, action, items, dest=None):
    data = {"modern_action": action, "modern_items": ",".join(items)}
    if dest: data["modern_dest"] = dest
    d, _ = c.modern("ajax_modern_move", data)
    return d

def test_move_within_account_and_undo(ctx):
    c, ids = ctx; p = ids["Work"]; s = "move-same"
    uid = append("work@lab.test", "Projects", s)
    d = move(c, "move", [f"{p}:{H('Projects')}:{uid}"], f"{p}:{H('Invoices')}")
    r = d["results"][0]
    assert r["ok"] and r["to"].startswith(f"{p}:{H('Invoices')}:")
    assert find("work@lab.test", "Projects", s) == [] and len(find("work@lab.test", "Invoices", s)) == 1
    back = move(c, "move", [r["to"]], f"{p}:{H('Projects')}")
    assert back["results"][0]["ok"] and len(find("work@lab.test", "Projects", s)) == 1
    wipe("work@lab.test", "Projects", s)

def test_copy_across_accounts_keeps_unread_and_source(ctx):
    c, ids = ctx; s = "copy-across"
    uid = append("work@lab.test", "Projects", s)
    d = move(c, "copy", [f"{ids['Work']}:{H('Projects')}:{uid}"], f"{ids['Studio']}:{H('Archive')}")
    assert d["results"][0]["ok"]
    assert len(find("work@lab.test", "Projects", s)) == 1
    copied = find("studio@lab.test", "Archive", s)
    assert len(copied) == 1 and "\\Seen" not in copied[0], "unread stays unread"
    assert "\\Seen" not in find("work@lab.test", "Projects", s)[0], "reading the source didn't mark it read"
    wipe("work@lab.test", "Projects", s); wipe("studio@lab.test", "Archive", s)

def flags_date_bytes(user, folder, subject):
    """Flags, INTERNALDATE and raw bytes of the first message with this subject."""
    c = imap(user); c.select(f'"{folder}"')
    _, d = c.uid("SEARCH", None, f'HEADER Subject "{subject}"')
    u = d[0].split()[0]
    _, fd = c.uid("FETCH", u, "(FLAGS INTERNALDATE)")
    row = fd[0].decode()
    _, bd = c.uid("FETCH", u, "(BODY.PEEK[])")   # PEEK: no \Seen side effect on the bytes check
    c.logout()
    m = re.search(r'INTERNALDATE "([^"]+)"', row)
    return row, (m.group(1) if m else None), bd[0][1]

def instant(internaldate):
    return datetime.strptime(internaldate, "%d-%b-%Y %H:%M:%S %z")

@pytest.mark.parametrize("action,day", [("copy", "05"), ("move", "05"), ("copy", " 1"), ("copy", "25")])   # a one-digit day has a leading space
def test_across_keeps_date_flags_tags_and_bytes(ctx, action, day):
    c, ids = ctx; s = f"across-keep-{action}-{day.strip()}"
    uid = append("work@lab.test", "Projects", s, "\\Seen \\Flagged ProjectX", f'"{day}-Feb-2020 10:11:12 +0000"')
    src = flags_date_bytes("work@lab.test", "Projects", s)
    d = move(c, action, [f"{ids['Work']}:{H('Projects')}:{uid}"], f"{ids['Studio']}:{H('Archive')}")
    assert d["results"][0]["ok"], d
    row, date, raw = flags_date_bytes("studio@lab.test", "Archive", s)
    assert "\\Seen" in row and "\\Flagged" in row and "ProjectX" in row, row
    assert instant(date) == instant(src[1]), f"{date} != {src[1]}"   # same instant, not the copy time
    assert raw == src[2], "the copy is not byte-identical"
    if action == "move":
        assert find("work@lab.test", "Projects", s) == []
    wipe("work@lab.test", "Projects", s); wipe("studio@lab.test", "Archive", s)

def test_move_across_repairs_a_copied_internaldate(ctx):
    # A copy made before the copy fix carries the copy's time as INTERNALDATE; the move repairs it from the top Received
    c, ids = ctx; s = "across-repair-date"
    raw = (f"Received: from mx.lab.test by lab.test; Sun, 03 Mar 2024 08:00:00 +0000\r\n"
           f"From: Test <t@lab.test>\r\nTo: work@lab.test\r\nSubject: {s}\r\nDate: Mon, 04 Mar 2024 09:00:00 +0000\r\n"
           f"Message-ID: <repair-{time.time_ns()}@lab.test>\r\n\r\nbody\r\n").encode()
    conn = imap("work@lab.test")
    conn.append('"Projects"', None, datetime.now(timezone.utc).strftime('"%d-%b-%Y %H:%M:%S +0000"'), raw)
    conn.select('"Projects"'); _, d = conn.uid("SEARCH", None, f'HEADER Subject "{s}"')
    uid = d[0].split()[-1].decode(); conn.logout()
    d = move(c, "move", [f"{ids['Work']}:{H('Projects')}:{uid}"], f"{ids['Studio']}:{H('Archive')}")
    assert d["results"][0]["ok"], d
    _, date, _ = flags_date_bytes("studio@lab.test", "Archive", s)
    assert instant(date) == datetime(2024, 3, 3, 8, 0, 0, tzinfo=timezone.utc), date   # the Received instant, not the copy time, and not the Date header
    wipe("work@lab.test", "Projects", s); wipe("studio@lab.test", "Archive", s)

def test_move_across_keeps_unread(ctx):
    c, ids = ctx; s = "move-across-unread"
    uid = append("work@lab.test", "Projects", s)
    d = move(c, "move", [f"{ids['Work']}:{H('Projects')}:{uid}"], f"{ids['Studio']}:{H('Archive')}")
    assert d["results"][0]["ok"], d
    assert find("work@lab.test", "Projects", s) == []
    copied = find("studio@lab.test", "Archive", s)
    assert len(copied) == 1 and "\\Seen" not in copied[0], "an unread message stays unread on both sides"
    wipe("studio@lab.test", "Archive", s)

@pytest.mark.parametrize("flags,unread", [("\\Seen urgent", False), ("\\Seen $NotJunk", False), ("urgent", True)])
@pytest.mark.parametrize("dest", [("Work", "work@lab.test", "Invoices"), ("Studio", "studio@lab.test", "Archive")])
def test_moved_mail_with_keywords_is_listed_with_its_read_state(ctx, dest, flags, unread):
    # Cypht joins flags ("\\Seenurgent"), so read mail that carries a keyword was listed as unread
    c, ids = ctx; s = "move-listed-read"; name, user, folder = dest
    uid = append("work@lab.test", "Projects", s, flags)
    d = move(c, "move", [f"{ids['Work']}:{H('Projects')}:{uid}"], f"{ids[name]}:{H(folder)}")
    assert d["results"][0]["ok"], d
    l, _ = c.modern("ajax_modern_list", {"list_path": f"imap_{ids[name]}_{H(folder)}"})
    q, _ = c.modern("ajax_modern_search", {"modern_query": json.dumps({"subject": s}), "modern_scope": "everywhere"})
    wipe(user, folder, s)
    for got in (l, q):
        assert [m["unread"] for m in got["messages"] if m["subject"] == s] == [unread], got

def test_move_across_accounts_never_purges_other_deleted_mail(ctx):
    c, ids = ctx; s = "move-across"; keep = "marked-deleted-elsewhere"
    other = append("work@lab.test", "Projects", keep, "\\Deleted")
    uid = append("work@lab.test", "Projects", s)
    d = move(c, "move", [f"{ids['Work']}:{H('Projects')}:{uid}"], f"{ids['Personal']}:{H('INBOX')}")
    assert d["results"][0]["ok"], d
    assert find("work@lab.test", "Projects", s) == []
    assert len(find("personal@lab.test", "INBOX", s)) == 1
    assert len(find("work@lab.test", "Projects", keep)) == 1, "a message only marked deleted was purged"
    wipe("work@lab.test", "Projects", keep); wipe("personal@lab.test", "INBOX", s)

def test_trash_and_archive_use_each_accounts_folder(ctx):
    c, ids = ctx; p = ids["Work"]
    t = append("work@lab.test", "Projects", "to-trash"); a = append("work@lab.test", "Projects", "to-archive")
    d = move(c, "trash", [f"{p}:{H('Projects')}:{t}"]); assert d["results"][0]["ok"]
    d = move(c, "archive", [f"{p}:{H('Projects')}:{a}"]); assert d["results"][0]["ok"]
    assert len(find("work@lab.test", "Trash", "to-trash")) == 1 and len(find("work@lab.test", "Archive", "to-archive")) == 1
    d = move(c, "trash", [f"{p}:{H('Trash')}:1"])
    assert d["results"][0] == {"from": f"{p}:{H('Trash')}:1", "ok": False, "error": "already_there"}
    wipe("work@lab.test", "Trash", "to-trash"); wipe("work@lab.test", "Archive", "to-archive")

def test_permanent_delete_removes_only_that_message(ctx):
    c, ids = ctx; p = ids["Work"]
    keep = append("work@lab.test", "Trash", "keep-flagged", "\\Deleted")
    gone = append("work@lab.test", "Trash", "delete-me")
    d = move(c, "delete", [f"{p}:{H('Trash')}:{gone}"])
    assert d["results"][0]["ok"]
    assert find("work@lab.test", "Trash", "delete-me") == []
    assert len(find("work@lab.test", "Trash", "keep-flagged")) == 1
    wipe("work@lab.test", "Trash", "keep-flagged")

@pytest.mark.parametrize("data", [
    {"modern_action": "move", "modern_items": "x:zz:1", "modern_dest": "x:494e"},
    {"modern_action": "move", "modern_items": "x:494e424f58:1"},
    {"modern_action": "trash", "modern_items": "x:494e424f58:1", "modern_dest": "x:494e"},
    {"modern_action": "nuke", "modern_items": "x:494e424f58:1"},
    {"modern_action": "move", "modern_items": ",".join(["x:494e424f58:1"] * 101), "modern_dest": "x:494e"},
    {"modern_action": "move", "modern_items": "x:494e424f58:1;DROP", "modern_dest": "x:494e"},
])
def test_move_input_is_strict(ctx, data):
    c, _ = ctx
    d, _ = c.modern("ajax_modern_move", data)
    assert d.get("error") == "bad_request"

def test_other_user_cannot_move_labusers_mail(ctx):
    _, ids = ctx
    o = Cypht(); o.login("otheruser", "otherpass")
    d = move(o, "trash", [f"{ids['Work']}:{H('INBOX')}:1"])
    assert d["results"][0]["ok"] is False and d["results"][0]["error"] == "account_unavailable"
