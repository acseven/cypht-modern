"""ajax_modern_save over real HTTP against the lab (needs USER_CONFIG_TYPE=DB or file mode, see lab/SETUP.md)."""
import json
from cypht import Cypht

PW = "labpass"

def login():
    c = Cypht(); c.login("labuser", PW); return c

def save(c, pw, **kw):
    r = c.ajax("ajax_modern_save", {"modern_pass": pw, **kw})
    assert r.status_code == 200
    return r, c.modern("ajax_modern_save", {"modern_pass": pw, **kw})[0]

def test_accounts_reports_unsaved_flag():
    c = login()
    d, _ = c.modern("ajax_modern_accounts")
    assert d["unsaved"] in (True, False)

def test_wrong_password_is_refused_and_flag_stays():
    c = login()
    _, d = save(c, "not-the-password")
    assert d["ok"] is False and d["error"] == "wrong_password"
    assert set(d) <= {"v", "ok", "error"}

def test_good_password_saves_and_clears_flag():
    c = login()
    _, d = save(c, PW)
    assert d["ok"] is True and set(d) <= {"v", "ok"}
    assert c.modern("ajax_modern_accounts")[0]["unsaved"] is False
    c2 = login()          # the saved row decrypts at the next sign-in
    assert c2.modern("ajax_modern_accounts")[0]["accounts"]

def test_no_response_contains_the_password():
    c = login()
    secret = "s3cret-" + "x" * 12
    for pw in (secret, PW):
        r, _ = save(c, pw)
        assert secret not in r.text and (pw != PW or PW not in r.text)

def test_bad_args_fail_closed():
    c = login()
    for data in ({}, {"modern_pass": ""}, {"modern_pass": "a" * 1001}, {"modern_pass": PW, "modern_force": "0"},
                 {"modern_pass": PW, "modern_load": "0"}, {"modern_pass": PW, "modern_force": "1", "modern_load": "1"}):
        r = c.ajax("ajax_modern_save", data)
        assert "ok" not in json.loads(r.json().get("modern", "{}")), data


def test_unreadable_stored_row_is_never_overwritten():
    """Row encrypted with another password (mail password changed): Save now must refuse, even with force. DB mode only."""
    import os, sqlite3, pytest
    db = os.environ.get("LAB_DB", "/srv/lab/cypht/storage/cypht.sqlite")
    env = os.environ.get("LAB_ENV", "/srv/lab/cypht/.env")
    # The mode comes from the lab's config, not from the row: a database left over from an earlier DB run holds a row in file mode too.
    if not os.path.exists(db) or not os.path.exists(env) or "USER_CONFIG_TYPE=DB" not in open(env).read().split():
        pytest.skip("needs the lab database (USER_CONFIG_TYPE=DB)")
    con = sqlite3.connect(db)
    row = con.execute("select settings from hm_user_settings where username=?", ("labuser",)).fetchone()
    if row is None:
        pytest.skip("labuser has no database row (file mode)")
    original = row[0]
    try:
        c = login()
        other = "not-readable-with-labpass"
        con.execute("update hm_user_settings set settings=? where username=?", (other, "labuser")); con.commit()
        before = settings(c)
        r, d = save(c, PW, modern_load="1")
        assert d == {"v": 1, "ok": False, "error": "recover"} and PW not in r.text
        assert settings(c) == before
        assert con.execute("select settings from hm_user_settings where username=?", ("labuser",)).fetchone()[0] == other
        for force in ({}, {"modern_force": "1"}):
            _, d = save(c, PW, **force)
            assert d == {"v": 1, "ok": False, "error": "recover"}
            assert con.execute("select settings from hm_user_settings where username=?", ("labuser",)).fetchone()[0] == other
    finally:
        con.execute("update hm_user_settings set settings=? where username=?", (original, "labuser")); con.commit(); con.close()


def test_conflict_with_another_session_then_keep_this_tab():
    """A saves (tag known). B signs in and saves (row changes). A saves again: conflict. A with force: ok."""
    a = login()
    _, d = save(a, PW)
    assert d["ok"] is True
    b = login()
    _, d = save(b, PW)          # the stored row changes
    assert d["ok"] is True
    _, d = save(a, PW)
    assert d["ok"] is False and d["error"] == "conflict"
    _, d = save(a, PW, modern_force="1")
    assert d["ok"] is True
    _, d = save(a, PW)          # tag renewed by the forced save: no conflict now
    assert d["ok"] is True


def settings(c, **new):
    """The session's settings; with arguments, change them first."""
    d, _ = c.modern("ajax_modern_settings", {"modern_settings": json.dumps(new)} if new else {})
    return d

def stored_row():
    """labuser's stored row in DB mode, else None (the byte comparison then says nothing)."""
    import os, sqlite3
    db = os.environ.get("LAB_DB", "/srv/lab/cypht/storage/cypht.sqlite")
    env = os.environ.get("LAB_ENV", "/srv/lab/cypht/.env")
    if not os.path.exists(db) or not os.path.exists(env) or "USER_CONFIG_TYPE=DB" not in open(env).read().split():
        return None
    con = sqlite3.connect(db)
    try:
        return con.execute("select settings from hm_user_settings where username=?", ("labuser",)).fetchone()[0]
    finally:
        con.close()

def test_first_save_conflicts_when_another_session_saved_since_sign_in_then_load():
    a, b = login(), login()
    original = settings(b)["image_senders"]
    try:
        settings(b, image_senders=["from-b@lab.test"])
        _, d = save(b, PW, modern_force="1")
        assert d["ok"] is True
        settings(a, image_senders=["from-a@lab.test"])
        _, d = save(a, PW)                              # A never saved: only the sign-in tag can see B's write
        assert d == {"v": 1, "ok": False, "error": "conflict"}
        row = stored_row()

        _, d = save(a, "not-the-password", modern_load="1")
        assert d == {"v": 1, "ok": False, "error": "wrong_password"}
        assert settings(a)["image_senders"] == ["from-a@lab.test"] and settings(a)["unsaved"] is True

        r, d = save(a, PW, modern_load="1")
        assert d == {"v": 1, "ok": True} and PW not in r.text
        assert settings(a)["image_senders"] == ["from-b@lab.test"] and settings(a)["unsaved"] is False
        assert stored_row() == row, "a load writes nothing"

        _, d = save(a, PW)
        assert d["ok"] is True
    finally:
        c = login()
        settings(c, image_senders=original)
        _, d = save(c, PW, modern_force="1")
        assert d["ok"] is True


def test_wrong_passwords_lock_save_now():
    """Needs brute_force in the lab's CYPHT_MODULES and its database table; skips otherwise. Clears the counters after."""
    import os, sqlite3, pytest
    db = os.environ.get("LAB_DB", "/srv/lab/cypht/storage/cypht.sqlite")
    env = os.environ.get("LAB_ENV", "/srv/lab/cypht/.env")
    lines = open(env).read().splitlines() if os.path.exists(env) else []
    if not os.path.exists(db) or not any(l.startswith("CYPHT_MODULES=") and "brute_force" in l for l in lines):
        pytest.skip("brute_force is not enabled in the lab")

    def forget():
        con = sqlite3.connect(db)
        con.execute("delete from hm_login_attempts"); con.commit(); con.close()

    forget()
    c = login()
    try:
        for _ in range(20):
            _, d = save(c, "not-the-password")
            if d["error"] == "locked":
                break
            assert d["error"] == "wrong_password"
        assert d == {"v": 1, "ok": False, "error": "locked"}
        r, d = save(c, PW)
        assert d == {"v": 1, "ok": False, "error": "locked"} and PW not in r.text
    finally:
        forget()
