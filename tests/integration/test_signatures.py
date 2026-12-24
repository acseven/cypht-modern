"""Signatures over real HTTP against the lab: what the new interface stores must read back the same
in Cypht's own compose page (its Sign button uses the profile_signatures values printed there)."""
import glob, html, json, re
import pytest
from cypht import Cypht, BASE
from test_compose import SINK, sent_since, send
from test_move import wipe

ADDR = "studio@lab.test"

def login():
    c = Cypht(); c.login("labuser", "labpass")
    return c

def ident(c):
    d, _ = c.modern("ajax_modern_identities")
    return next(i for i in d["identities"] if i["address"] == ADDR), d["signature_format"]

def save(c, profile, fmt, sig):
    d, _ = c.modern("ajax_modern_signature", {"modern_profile": profile, "modern_format": fmt, "modern_sig": sig})
    return d

def classic_signatures(c):
    """The signatures Cypht's own compose page gives its Sign button."""
    page = c.s.get(BASE + "?page=compose").text
    m = re.search(r"var profile_signatures = (\{.*?\});?</script>", page, re.S)
    return json.loads(m.group(1)) if m else {}, "window.sig_is_html = true" in page

def set_compose_type(c, value):
    key = re.search(r'name="hm-page-key" content="([0-9a-f]+)"', c.s.get(BASE + "?page=modern").text).group(1)
    c.s.post(BASE + "?page=settings", data={"hm_page_key": key, "save_settings": "1", "smtp_compose_type": str(value)}, headers={"Origin": BASE.rstrip("/")})

@pytest.fixture
def c():
    c = login()
    yield c
    i, fmt = ident(c)
    if fmt != "text": set_compose_type(c, 0)
    save(c, ident(c)[0]["profile_id"], "text", "")

def test_text_mode_round_trip_with_classic_compose(c):
    i, fmt = ident(c)
    assert fmt == "text"
    d = save(c, i["profile_id"], "text", "Alex M.\r\n<Studio> & Co\n-- \n")
    assert d["ok"] is True and d["sig_kind"] == "text"
    assert d["sig_text"] == "Alex M.\n<Studio> & Co\n-- "
    i2, _ = ident(c)
    assert (i2["sig_text"], i2["sig_kind"]) == (d["sig_text"], "text")
    assert "<Sete" not in i2["sig_html"], "markup-looking text reaches the browser escaped"
    sigs, is_html = classic_signatures(c)
    assert not is_html
    stored = sigs[i["id"]]
    assert stored == "\nAlex M.\n&lt;Studio&gt; & Co\n-- \n", "Cypht prints it with its own newlines"
    # Cypht's Sign button (plain mode): innerHTML into a div, then textContent.
    assert html.unescape(stored).strip("\n") == "Alex M.\n<Studio> & Co\n-- "

def test_signature_sent_from_new_interface_keeps_lines(c):
    i, _ = ident(c)
    save(c, i["profile_id"], "text", "Alex M.\nStudio, Ltd")
    before = set(glob.glob(f"{SINK}/*.eml"))
    d = send(c, i, modern_format="markdown", compose_subject="Sig lines test", compose_body="Hi\n\nAlex M.  \nStudio, Ltd")
    assert d["sent"] is True
    [m] = sent_since(before)
    assert re.search(r"Alex M\.<br\s*/?>\s*Studio, Ltd", m.get_body(("html",)).get_content())
    text = m.get_body(("plain",)).get_content()
    assert re.search(r"Alex M\.\s*\n\s*Studio, Ltd", text), text
    wipe(ADDR, "Sent", "Sig lines test")

def test_html_mode_uses_cyphts_purifier_and_classic_reads_it(c):
    set_compose_type(c, 1)
    i, fmt = ident(c)
    assert fmt == "html"
    d = save(c, i["profile_id"], "html", '<b>Alex</b><br><a href="https://work.example" onclick="x()">work</a><img src=x onerror="alert(1)"><script>alert(2)</script>')
    assert d["sig_kind"] == "html"
    for bad in ("onclick", "onerror", "<img", "<script", "alert"):
        assert bad not in d["sig_html"], bad
    sigs, is_html = classic_signatures(c)
    assert is_html and sigs[i["id"]].startswith("<b>Alex</b><br")
    assert "onerror" not in sigs[i["id"]] and "<script" not in sigs[i["id"]]
    assert d["sig_text"] == "Alex\nwork"

def test_format_must_match_cyphts_setting(c):
    i, _ = ident(c)
    assert save(c, i["profile_id"], "html", "<b>x</b>").get("error") == "format_changed"
    assert ident(c)[0]["sig_text"] == "", "nothing stored"

def test_other_users_profiles_are_out_of_reach(c):
    i, _ = ident(c)
    o = Cypht(); o.login("otheruser", "otherpass")
    assert save(o, i["profile_id"], "text", "hijack").get("error") == "not_found"
    assert ident(c)[0]["sig_text"] == ""

def test_signature_shape_is_checked(c):
    i, _ = ident(c)
    assert save(c, "../x", "text", "a").get("error") == "bad_request"
    assert save(c, i["profile_id"], "rtf", "a").get("error") == "bad_request"
    assert save(c, i["profile_id"], "text", "a" * 10001).get("error") == "too_long"
