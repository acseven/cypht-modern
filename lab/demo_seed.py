#!/usr/bin/env python3
"""Seed the LAB Dovecot with the README demo mail (English, made-up senders). Never point this at a real server."""
import imaplib, sys, email.utils, time
from email.message import EmailMessage

HOST = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
assert HOST in ("127.0.0.1", "localhost"), "demo_seed.py only runs against a local lab server"
PW = "labpass"
BASE = int(time.time() // 3600 * 3600)  # top of the current hour; the screenshots only need relative order

def msg(frm, to, subj, body, minutes_ago, html=None, attach=None, msgid=None, reply_to_id=None):
    m = EmailMessage()
    m["From"], m["To"], m["Subject"] = frm, to, subj
    m["Date"] = email.utils.formatdate(BASE - minutes_ago * 60, localtime=False)
    m["Message-ID"] = msgid or email.utils.make_msgid(domain="demo.test")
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
  "work@demo.test": {
    "folders": ["Invoices", "Projects"],
    "INBOX": [
      (msg("Maya Chen <maya@northwind.demo.test>", "work@demo.test", "Revised proposal for the spring project",
           "Hi,\n\nThe revised proposal is attached.\n\nMaya", 6,
           attach=("Proposal_rev2.pdf", b"%PDF-1.4 demo", "application/pdf")), ""),
      (msg("City Power <billing@citypower.demo.test>", "work@demo.test", "Your December bill is ready",
           "Your December bill is now available.", 28,
           html='<p>Your <b>December</b> bill is now available.</p><img src="https://tracker.example/pixel.gif">'), ""),
      (msg("Cloud Hosting <billing@cloudhost.demo.test>", "work@demo.test", "Invoice 1042 for December",
           "Dear customer, your invoice is attached.", 50), "\\Seen"),
      (msg("Leo Martins <leo@work.demo.test>", "work@demo.test", "Notes from Thursday's meeting",
           "The meeting notes are attached for review.", 60 * 24 * 3), "\\Seen \\Flagged"),
    ],
  },
  "studio@demo.test": {
    "folders": ["Clients", "Invoices", "Archive"],
    "INBOX": [
      (msg("Sam Patel <sam@client.demo.test>", "studio@demo.test", "Re: Updated quantities",
           "Confirmed for section 4.", 60 * 14), "\\Seen"),
      (msg("Town Planning Office <office@town.demo.test>", "studio@demo.test", "Permit request — decision",
           "Your request 1432/26 has a decision.", 60 * 24 * 2), ""),
      # A conversation: the client's question and, a day later, their follow-up.
      (msg("Olivia Grant <olivia@client.demo.test>", "studio@demo.test", "Kitchen redesign quote",
           "Could you send the quote by Friday?", 60 * 24 * 4 + 45, msgid="<quote-1@client.demo.test>"), "\\Seen"),
      (msg("Olivia Grant <olivia@client.demo.test>", "studio@demo.test", "Re: Kitchen redesign quote",
           "Just checking that you received the request.", 60 * 20, reply_to_id="<quote-1@client.demo.test>"), ""),
      (msg("Accounts Team <accounts@studio.demo.test>", "studio@demo.test", "December close — missing receipts",
           "Three supplier receipts are missing.", 60 * 24 * 3 + 30), "\\Seen"),
    ],
  },
  "personal@demo.test": {
    "folders": [],
    "INBOX": [
      (msg("Emma Wilson <emma@personal.demo.test>", "personal@demo.test", "Dinner on Saturday?",
           "Are you still free on Saturday?", 60 * 15), ""),
      (msg("Noah Brooks <noah@personal.demo.test>", "personal@demo.test", "Site visit next week",
           "Could we meet on Tuesday morning?", 60 * 24 * 4), "\\Seen"),
      (msg("Book Club <hello@bookclub.demo.test>", "personal@demo.test", "This month's pick",
           "We meet on the first Thursday.", 60 * 24 * 5), "\\Seen"),
    ],
  },
}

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
    c.logout()
    print(f"seeded {user}: {len(spec['INBOX'])} messages, folders {spec['folders']}")
