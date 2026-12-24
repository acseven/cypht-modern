"""Contact suggestions from Cypht's address books over real HTTP against the lab."""
from cypht import Cypht

def test_suggestions_come_from_cyphts_contacts_and_are_per_user():
    c = Cypht(); c.login("labuser", "labpass")
    c.ajax("ajax_add_contact", {"contact_source": "local:local", "contact_email": "suggest.probe@lab.test", "contact_name": "Suggest Probe",
                                "add_contact": "1", "hm_ajax_hook": "ajax_add_contact"})
    d, _ = c.modern("ajax_modern_contacts", {"modern_query": "suggest pro"[:7]})
    assert {"name": "Suggest Probe", "email": "suggest.probe@lab.test"} in d["contacts"]
    for bad in ("s", "", "x" * 101, "a\nb"):
        r, _ = c.modern("ajax_modern_contacts", {"modern_query": bad})
        assert r.get("error") == "bad_request", repr(bad)
    o = Cypht(); o.login("otheruser", "otherpass")
    d, _ = o.modern("ajax_modern_contacts", {"modern_query": "suggest"})
    assert all(x["email"] != "suggest.probe@lab.test" for x in d["contacts"])
