#!/usr/bin/env python3
"""LAB: turn on Sieve (ManageSieve on 127.0.0.1:4190) for labuser's three accounts and Cypht's filter setting."""
import sys, os, json, re
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tests", "integration"))
from cypht import Cypht, page_key

c = Cypht(); c.login("labuser", "labpass")
accts = json.loads(c.ajax("ajax_modern_accounts").json()["modern"])["accounts"]
ids = json.loads(c.ajax("ajax_modern_identities").json()["modern"])["identities"]
for a in accts:
    smtp = next(i["id"].split(".")[0] for i in ids if i["account"] == a["id"])
    r = c.ajax("ajax_quick_servers_setup", {
        "srv_setup_stepper_profile_name": a["name"], "srv_setup_stepper_email": a["address"],
        "srv_setup_stepper_password": "labpass", "srv_setup_stepper_provider": "other",
        "srv_setup_stepper_is_sender": "true", "srv_setup_stepper_is_receiver": "true",
        "srv_setup_stepper_smtp_address": "127.0.0.1", "srv_setup_stepper_smtp_port": "2525",
        "srv_setup_stepper_smtp_tls": "false", "srv_setup_stepper_imap_address": "127.0.0.1",
        "srv_setup_stepper_imap_port": "143", "srv_setup_stepper_imap_tls": "false",
        "srv_setup_stepper_enable_sieve": "true", "srv_setup_stepper_create_profile": "false",
        "srv_setup_stepper_profile_is_default": "false", "srv_setup_stepper_profile_signature": "",
        "srv_setup_stepper_profile_reply_to": a["address"], "srv_setup_stepper_imap_sieve_host": "127.0.0.1:4190",
        "srv_setup_stepper_imap_sieve_mode_tls": "false", "srv_setup_stepper_only_jmap": "false",
        "srv_setup_stepper_imap_hide_from_c_page": "false", "srv_setup_stepper_jmap_address": "",
        "srv_setup_stepper_imap_server_id": a["id"], "srv_setup_stepper_smtp_server_id": smtp})
    print(a["name"], r.json().get("router_user_msgs"))
key = page_key(c.s.get(c.base + "?page=settings").text) if False else c.key
c.s.post(c.base + "?page=settings", data={"hm_page_key": c.key, "save_settings": "1", "enable_sieve_filter": "1"}, headers={"Origin": c.base.rstrip("/")})
r = c.s.get(c.base + "?page=save")
r = c.s.post(c.base + "?page=save", data={"hm_page_key": page_key(r.text), "password": "labpass", "save_settings_permanently": "1"}, headers={"Origin": c.base.rstrip("/")})
print("save", r.status_code)
