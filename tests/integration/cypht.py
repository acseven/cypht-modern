"""Minimal HTTP client for the LAB Cypht. Refuses non-local targets."""
import json, re, os
from urllib.parse import urlparse
import requests

BASE = os.environ.get("CYPHT_URL", "http://127.0.0.1:8080/")
assert urlparse(BASE).hostname in ("127.0.0.1", "localhost"), "integration tests only run against a local lab"

KEY_RE = re.compile(r'name="hm_page_key" value="([0-9a-f]+)"|hm_page_key\s*[:=]\s*["\']([0-9a-f]+)["\']')


def page_key(html):
    m = KEY_RE.search(html)
    assert m, "no hm_page_key in page"
    return m.group(1) or m.group(2)


class Cypht:
    def __init__(self, base=BASE):
        self.base = base
        self.s = requests.Session()
        self.key = None

    def login(self, user, password):
        r = self.s.get(self.base)
        r = self.s.post(self.base, data={"username": user, "password": password, "hm_page_key": page_key(r.text)},
                        headers={"Origin": self.base.rstrip("/")})
        r = self.s.get(self.base + "?page=message_list&list_path=combined_inbox")
        # A failed sign-in shows the login form again, with a page key that belongs to no session: every later AJAX call then answers
        # {"status": "not callable"}. Fail here, by name, instead of three requests later.
        assert 'name="username"' not in r.text, f"sign-in failed for {user}: got the login form (HTTP {r.status_code}, url {r.url})"
        self.key = page_key(r.text)
        return r

    def ajax(self, page, data=None, key=True, origin=True, method="POST", params=None):
        body = dict(data or {})
        if key:
            body["hm_page_key"] = self.key
        headers = {"X-Requested-With": "xmlhttprequest"}
        if origin:
            headers["Origin"] = self.base.rstrip("/")
        q = {"page": page, **(params or {})}
        if method == "POST":
            return self.s.post(self.base, params=q, data=body, headers=headers)
        return self.s.get(self.base, params=q, headers=headers)

    def modern(self, page, data=None, params=None):
        r = self.ajax(page, data, params=params)
        assert r.status_code == 200, f"{page}: HTTP {r.status_code}: {r.text[:300]}"
        outer = r.json()
        if "modern" not in outer and str(outer.get("status", "")).startswith("modern_"):
            return {"v": 1, "error": outer["status"][len("modern_"):]}, outer
        assert "modern" in outer, f"{page}: no modern key; HTTP {r.status_code}, body {r.text[:500]}"
        return json.loads(outer["modern"]), outer
