#!/usr/bin/env python3
"""Seed the LAB Dovecot with deterministic test mail. Never point this at a real server."""
import imaplib, sys, email.utils, time
from email.message import EmailMessage

HOST = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
assert HOST in ("127.0.0.1", "localhost"), "seed.py only runs against a local lab server"
PW = "labpass"
BASE = int(time.time() // 3600 * 3600)  # top of the current hour; tests assert relative order only

def msg(frm, to, subj, body, minutes_ago, html=None, attach=None, msgid=None, reply_to_id=None):
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = frm, to, subj
    m["Date"] = email.utils.formatdate(BASE - minutes_ago * 60, localtime=False)
    m["Message-ID"] = msgid or email.utils.make_msgid(domain="lab.test")
    if reply_to_id:
        m["In-Reply-To"] = reply_to_id
        m["References"] = reply_to_id
    m.set_content(body)
    if html:
        m.add_alternative(html, subtype="html")
    if attach:
        name, data, mime = attach
        maintype, subtype = mime.split("/")
        m.add_attachment(data, maintype=maintype, subtype=subtype, filename=name)
    return m

ACCOUNTS = {
  "work@lab.test": {
    "folders": ["Invoices", "Projects", "Projects/Phase 3"],
    "INBOX": [
      (msg("Maya Chen <maya@work.lab.test>", "work@lab.test", "Revised proposal for the spring project",
           "Hi,\n\nThe revised proposal is attached.\n\nMaya", 6,
           attach=("Proposal_rev2.pdf", b"%PDF-1.4 lab", "application/pdf")), ""),
      (msg("City Power <billing@citypower.lab.test>", "work@lab.test", "Your December bill is ready",
           "Your December bill is now available.", 28,
           html='<p>Your <b>December</b> bill is now available.</p><img src="https://tracker.example/pixel.gif"><script>alert(1)</script>'), ""),
      (msg("Cloud Hosting <billing@cloudhost.lab.test>", "work@lab.test", "Invoice 1042 for December",
           "Dear customer, your invoice is attached.", 50), "\\Seen"),
      (msg("Leo Martins <leo@work.lab.test>", "work@lab.test", "Notes from Thursday's meeting",
           "The meeting notes are attached for review.", 60 * 24 * 3), "\\Seen \\Flagged"),
    ],
  },
  "studio@lab.test": {
    "folders": ["Clients", "Invoices", "Archive"],
    "INBOX": [
      (msg("Sam Patel <sam@client.lab.test>", "studio@lab.test", "Re: Updated quantities",
           "Confirmed for section 4.", 60 * 14), "\\Seen"),
      (msg("Town Planning Office <office@town.lab.test>", "studio@lab.test", "Permit request — decision",
           "Your request 1432/26 has a decision.", 60 * 24 * 2), ""),
      # A conversation: the client's question and, a day later, their follow-up (threading tests).
      (msg("Olivia Grant <olivia@client.lab.test>", "studio@lab.test", "Kitchen redesign quote",
           "Could you send the quote by Friday?", 60 * 24 * 4 + 45, msgid="<quote-1@client.lab.test>"), "\\Seen"),
      (msg("Olivia Grant <olivia@client.lab.test>", "studio@lab.test", "Re: Kitchen redesign quote",
           "Just checking that you received the request.", 60 * 20, reply_to_id="<quote-1@client.lab.test>"), ""),
      (msg("Accounts Team <accounts@studio.lab.test>", "studio@lab.test", "December close — missing receipts",
           "Three supplier receipts are missing.", 60 * 24 * 3 + 30), "\\Seen"),
    ],
  },
  "personal@lab.test": {
    "folders": [],
    "INBOX": [
      (msg("Emma Wilson <emma@personal.lab.test>", "personal@lab.test", "Dinner on Saturday?",
           "Are you still free on Saturday?", 60 * 15), ""),
      (msg("Noah Brooks <noah@personal.lab.test>", "personal@lab.test", "Site visit next week",
           "Could we meet on Tuesday morning?", 60 * 24 * 4), "\\Seen"),
      (msg("Ünïcödé Sender <u@personal.lab.test>", "personal@lab.test", "=?utf-8?q?Assunto_com_acentos_=C3=A7=C3=A3o?=",
           "Corpo com emoji 🎉 e acentos ção.", 60 * 24 * 5), "\\Seen"),
    ],
  },
}

# Image-proxy probe (not in any inbox): every remote image points at an internal address.
# The proxy must refuse all of them without connecting (tests check the lab web log).
ACCOUNTS["work@lab.test"]["extra"] = {"Invoices": [
    (msg("Probe <probe@lab.test>", "work@lab.test", "Image proxy probe", "probe", 60 * 24 * 9,
         html='<p>probe</p><img src="http://127.0.0.1:8080/modern-ssrf-probe.png"><img src="http://localhost:8080/modern-ssrf-probe2.png">'
              '<img src="http://169.254.169.254/latest/meta-data/"><img src="http://[::1]:8080/modern-ssrf-probe3.png">'
              '<img src="http://10.0.0.1/x.png"><img src="file:///etc/passwd">'), "\\Seen"),
]}

# Bulk, older mail for paging tests: one message a day going back 60 days, every 3rd unread.
ACCOUNTS["personal@lab.test"]["INBOX"] += [
    (msg(f"Weekly Newsletter <news@newsletter.lab.test>", "personal@lab.test", f"Newsletter no. {i:02d}",
         f"Issue {i:02d} of the newsletter.", 60 * 24 * (6 + i) + 7), "" if i % 3 == 0 else "\\Seen")
    for i in range(1, 61)
]

for user, spec in ACCOUNTS.items():
    c = imaplib.IMAP4(HOST, 143)
    c.login(user, PW)
    # idempotent: wipe INBOX and custom folders first
    for f in sorted(spec["folders"], reverse=True):
        c.delete(f'"{f}"')
    typ, d = c.select("INBOX")
    if int(d[0]) > 0:
        c.store("1:*", "+FLAGS", "\\Deleted"); c.expunge()
    c.close()
    for f in spec["folders"]:
        c.create(f'"{f}"'); c.subscribe(f'"{f}"')
    for m, flags in spec["INBOX"]:
        when = imaplib.Time2Internaldate(email.utils.parsedate_to_datetime(m["Date"]).timestamp())
        c.append("INBOX", f"({flags})" if flags else None, when, m.as_bytes())
    for folder, items in spec.get("extra", {}).items():
        for m, flags in items:
            when = imaplib.Time2Internaldate(email.utils.parsedate_to_datetime(m["Date"]).timestamp())
            c.append(f'"{folder}"', f"({flags})" if flags else None, when, m.as_bytes())
    c.logout()
    print(f"seeded {user}: {len(spec['INBOX'])} messages, folders {spec['folders']}")
