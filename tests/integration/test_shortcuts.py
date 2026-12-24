"""Shortcuts and highlights prefs over real HTTP against the lab."""
import json
import pytest
from cypht import Cypht

def put(c, patch):
    return c.modern("ajax_modern_settings", {"modern_settings": json.dumps(patch)})[0]

@pytest.fixture
def c():
    c = Cypht(); c.login("labuser", "labpass")
    yield c
    put(c, {"shortcuts": {}, "highlights": []})

def test_round_trip_drops_defaults(c):
    d = put(c, {"shortcuts": {"archive": "q", "next": "j"}, "highlights": [{"match": "from", "value": " billing ", "style": "bold"}]})
    assert d["shortcuts"] == {"archive": "q"}
    assert d["highlights"] == [{"match": "from", "value": "billing", "style": "bold"}]
    again, _ = c.modern("ajax_modern_settings")
    assert again["shortcuts"] == {"archive": "q"} and again["highlights"] == d["highlights"]

@pytest.mark.parametrize("bad", [
    {"shortcuts": {"nope": "q"}},
    {"shortcuts": {"archive": "Mod+w"}},
    {"shortcuts": {"archive": "Alt+q"}},
    {"shortcuts": {"archive": "Escape"}},
    {"shortcuts": {"archive": "j"}},                      # default of Next
    {"shortcuts": {"archive": "ArrowDown"}},              # fixed alias
    {"shortcuts": {"archive": "q", "reply": "q"}},        # shared key
    {"shortcuts": {"archive": "<b>"}},
    {"shortcuts": ["q"]},
    {"highlights": [{"match": "from", "value": "x", "style": "red"}]},
    {"highlights": [{"match": "body", "value": "x", "style": "bold"}]},
    {"highlights": [{"match": "from", "value": "a\nb", "style": "bold"}]},
    {"highlights": [{"match": "from", "value": "x" * 201, "style": "bold"}]},
    {"highlights": [{"match": "from", "value": "x", "style": "bold", "extra": 1}]},
    {"highlights": [{"match": "from", "value": "x", "style": "bold"}] * 51},
    {"highlights": {"a": 1}},
])
def test_refusals_change_nothing(c, bad):
    put(c, {"shortcuts": {"forward": "g"}})
    r = put(c, bad)
    assert r.get("error") == "bad_request", bad
    d, _ = c.modern("ajax_modern_settings")
    assert d["shortcuts"] == {"forward": "g"}
