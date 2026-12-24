"""Landing on the new interface and returning after a save, over real HTTP.
Needs REDIRECT_AFTER_LOGIN="?page=modern" in the lab .env (lab/SETUP.md). Saves only as otheruser."""
import os
import pytest, requests
from cypht import Cypht, BASE, page_key

ORIGIN = {"Origin": BASE.rstrip("/")}
NEW = "?page=modern"
SHOWN = '"text":"Settings saved"'      # the notice itself; the bare words are in every page's translation table

@pytest.fixture(autouse=True)
def lab_setting():
    env = os.environ.get("LAB_ENV", "/srv/lab/cypht/.env")
    if not os.path.exists(env) or f'REDIRECT_AFTER_LOGIN="{NEW}"' not in open(env).read().splitlines():
        pytest.skip(f'needs REDIRECT_AFTER_LOGIN="{NEW}" in the lab .env (lab/SETUP.md)')

def get(s, query=""):
    return s.get(BASE + query, allow_redirects=False)

def sign_in(user="otheruser", pw="otherpass"):
    c = Cypht()
    r = c.s.post(BASE, data={"username": user, "password": pw, "hm_page_key": page_key(c.s.get(BASE).text)},
                 headers=ORIGIN, allow_redirects=False)
    return c, r

def save(c, pw="otherpass", button="save_settings_permanently", target=None):
    data = {"hm_page_key": page_key(c.s.get(BASE + "?page=save").text), "password": pw, button: "Save"}
    if target is not None:
        data["modern_return"] = target
    return c.s.post(BASE + "?page=save", data=data, headers=ORIGIN, allow_redirects=False)

def set_start_page(c, value):
    key = page_key(c.s.get(BASE + "?page=settings").text)
    c.s.post(BASE + "?page=settings", data={"hm_page_key": key, "start_page": value, "save_settings": "Save"}, headers=ORIGIN)
    assert save(c).status_code == 303

def test_signed_in_bare_address_opens_the_new_interface():
    c, r = sign_in()
    assert (r.status_code, r.headers["Location"]) == (303, NEW)
    r = get(c.s)
    assert (r.status_code, r.headers["Location"]) == (303, NEW)

@pytest.mark.parametrize("query", ["?page=home", "?code=abc&state=def", "?x=1"])
def test_any_query_is_not_redirected(query):
    c, _ = sign_in()
    r = get(c.s, query)
    assert r.status_code == 200 and "Location" not in r.headers, (query, r.status_code, r.headers.get("Location"))

def test_logged_out_gets_the_login_page():
    s = requests.Session()
    for query in ("", "?page=home"):
        r = get(s, query)
        assert r.status_code == 200 and 'name="username"' in r.text, query
    assert "url=?page=home" in get(s, NEW).text       # the shell sends to the login page, which does not send back

def test_start_page_does_not_take_over():
    c, _ = sign_in()
    set_start_page(c, "page=contacts")
    try:
        d, r = sign_in()
        assert r.headers["Location"] == NEW, "fresh sign-in"
        assert get(d.s).headers["Location"] == NEW, "bare address"
    finally:
        set_start_page(sign_in()[0], "none")

def test_good_save_returns_to_the_last_page_and_keeps_the_message():
    c, _ = sign_in()
    r = save(c, target="?page=contacts")
    assert (r.status_code, r.headers["Location"]) == (303, "?page=contacts")
    assert SHOWN in c.s.get(BASE + "?page=contacts").text
    assert SHOWN not in c.s.get(BASE + "?page=contacts").text, "shown once"

def test_good_save_without_a_target_opens_the_new_interface_and_drops_the_message():
    c, _ = sign_in()
    assert save(c).headers["Location"] == NEW
    assert "hm_msgs" in c.s.cookies
    c.s.get(BASE + NEW)
    assert "hm_msgs" not in c.s.cookies
    assert SHOWN not in c.s.get(BASE + "?page=contacts").text

@pytest.mark.parametrize("target", ["https://evil.test/", "//evil.test", "?page=home&next=//evil.test", "?page=home\r\nX-Evil: 1",
                                    "?page=save", "?page=logout", "?page=ajax_modern_save", "?page=home&page=save"])
def test_hostile_return_target(target):
    c, _ = sign_in()
    r = save(c, target=target)
    assert (r.status_code, r.headers["Location"]) == (303, NEW) and "X-Evil" not in r.headers

def test_wrong_password_keeps_cyphts_reload():
    c, _ = sign_in()
    r = save(c, pw="not-the-password", target="?page=contacts")
    assert r.status_code == 303 and r.headers["Location"].endswith("?page=save")
    assert "Incorrect password" in c.s.get(BASE + "?page=save").text

def test_save_and_logout_keeps_cyphts_behaviour():
    c, _ = sign_in()
    r = save(c, button="save_settings_permanently_then_logout", target="?page=contacts")
    assert r.status_code == 303 and r.headers["Location"].endswith("?page=save")
