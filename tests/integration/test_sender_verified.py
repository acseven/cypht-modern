"""The sender check behind `sender_verified`, against the lab. Each test adds its own message over IMAP and cleans up.
Needs MODERN_TRUSTED_AUTHSERV=mx.lab.test in the lab's .env; skips otherwise."""
import os, time
import pytest
from cypht import Cypht
from test_move import imap, find, wipe, H

TRUSTED = "mx.lab.test"
ENV = os.environ.get("LAB_ENV", "/srv/lab/cypht/.env")
LINES = open(ENV).read().splitlines() if os.path.exists(ENV) else []
pytestmark = pytest.mark.skipif(f"MODERN_TRUSTED_AUTHSERV={TRUSTED}" not in LINES,
                                reason=f"MODERN_TRUSTED_AUTHSERV={TRUSTED} is not set in {ENV}")

USER, FOLDER = "work@lab.test", "Projects"

def auth(authserv, result):
    # folded, as receiving servers write it
    return (f"Authentication-Results: {authserv};\r\n"
            f"\tspf=pass smtp.mailfrom=t@lab.test;\r\n"
            f"\t{result}\r\n")

PASS = "dmarc=pass (p=NONE) header.from=lab.test"

@pytest.fixture(scope="module")
def ctx():
    c = Cypht(); c.login("labuser", "labpass")
    a, _ = c.modern("ajax_modern_accounts")
    return c, next(x["id"] for x in a["accounts"] if x["name"] == "Work")

@pytest.fixture
def message(ctx):
    """Append an unread message with these headers on top, read it as the client does, return (sender_verified, flags)."""
    c, account = ctx
    subjects = []

    def read(headers):
        s = f"sender-check-{time.time_ns()}"
        subjects.append(s)
        raw = (f"{headers}From: Test <t@lab.test>\r\nTo: {USER}\r\nSubject: {s}\r\n"
               f"Message-ID: <{s}@lab.test>\r\n\r\nbody\r\n").encode()
        conn = imap(USER)
        conn.append(f'"{FOLDER}"', None, None, raw)
        conn.select(f'"{FOLDER}"'); _, d = conn.uid("SEARCH", None, f'HEADER Subject "{s}"')
        conn.logout()
        d, _ = c.modern("ajax_modern_message", {"imap_server_id": account, "folder": H(FOLDER),
                                                "imap_msg_uid": d[0].split()[-1].decode(), "imap_prefetch": "1"})
        assert d["message"]["subject"] == s, d
        return d["message"]["sender_verified"], find(USER, FOLDER, s)[0]

    yield read
    for s in subjects:
        wipe(USER, FOLDER, s)

def test_topmost_trusted_pass_is_verified(message):
    assert message(auth(TRUSTED, PASS))[0] is True

@pytest.mark.parametrize("headers", [
    auth("other.example.test", PASS) + auth(TRUSTED, PASS),
    auth(TRUSTED, "dmarc=fail (p=NONE) header.from=lab.test"),
    auth(TRUSTED, "=?utf-8?q?dmarc=3Dpass_header=2Efrom=3Dlab=2Etest?="),
], ids=["trusted-below-another-id", "dmarc-fail", "encoded-word"])
def test_anything_else_is_not_verified(message, headers):
    assert message(headers)[0] is False

def test_check_leaves_an_unread_message_unread(message):
    verified, flags = message(auth(TRUSTED, PASS))
    assert "\\Seen" not in flags, flags
    assert verified is True   # the check's second read did happen
