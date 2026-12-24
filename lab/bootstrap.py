#!/usr/bin/env python3
"""LAB: give labuser the three test IMAP accounts and save them permanently."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tests", "integration"))
from cypht import Cypht, page_key

ACCOUNTS = [("Personal", "personal@lab.test"), ("Studio", "studio@lab.test"), ("Work", "work@lab.test")]

c = Cypht()
c.login("labuser", "labpass")
for name, email in ACCOUNTS:
    r = c.ajax("ajax_quick_servers_setup", {
        "srv_setup_stepper_profile_name": name, "srv_setup_stepper_email": email,
        "srv_setup_stepper_password": "labpass", "srv_setup_stepper_provider": "other",
        "srv_setup_stepper_is_sender": "true", "srv_setup_stepper_is_receiver": "true",
        "srv_setup_stepper_smtp_address": "127.0.0.1", "srv_setup_stepper_smtp_port": "2525",
        "srv_setup_stepper_smtp_tls": "false", "srv_setup_stepper_imap_address": "127.0.0.1",
        "srv_setup_stepper_imap_port": "143", "srv_setup_stepper_imap_tls": "false",
        "srv_setup_stepper_enable_sieve": "false", "srv_setup_stepper_create_profile": "true",
        "srv_setup_stepper_profile_is_default": "false", "srv_setup_stepper_profile_signature": "",
        "srv_setup_stepper_profile_reply_to": email, "srv_setup_stepper_imap_sieve_host": "127.0.0.1",
        "srv_setup_stepper_imap_sieve_mode_tls": "false", "srv_setup_stepper_only_jmap": "false",
        "srv_setup_stepper_imap_hide_from_c_page": "false", "srv_setup_stepper_jmap_address": "",
        "srv_setup_stepper_imap_server_id": "", "srv_setup_stepper_smtp_server_id": ""})
    print(name, r.json().get("router_user_msgs"))
r = c.s.get(c.base + "?page=save")
r = c.s.post(c.base + "?page=save", data={"hm_page_key": page_key(r.text), "password": "labpass", "save_settings_permanently": "1"},
             headers={"Origin": c.base.rstrip("/")})
print("save", r.status_code)
