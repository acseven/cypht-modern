#!/usr/bin/env python3
"""LAB ONLY: SMTP sink on 127.0.0.1:2525. Accepts *@lab.test and *@demo.test (README demo) / labpass, stores each message in /tmp/lab-smtp.
Never delivers anything anywhere."""
import os, time, asyncio
from aiosmtpd.controller import Controller
from aiosmtpd.smtp import AuthResult, LoginPassword

OUT = "/tmp/lab-smtp"
os.makedirs(OUT, exist_ok=True)

class Store:
    async def handle_DATA(self, server, session, envelope):
        name = f"{time.time_ns()}.eml"
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(f"X-Lab-Mail-From: {envelope.mail_from}\r\nX-Lab-Rcpt-To: {','.join(envelope.rcpt_tos)}\r\n".encode())
            f.write(envelope.original_content or envelope.content)
        return "250 OK stored in lab sink"

def auth(server, session, envelope, mechanism, data):
    ok = isinstance(data, LoginPassword) and data.login.decode().endswith(("@lab.test", "@demo.test")) and data.password == b"labpass"
    return AuthResult(success=ok)

c = Controller(Store(), hostname="127.0.0.1", port=2525, authenticator=auth, auth_require_tls=False, auth_required=True)
c.start()
print("lab SMTP sink on 127.0.0.1:2525", flush=True)
try:
    asyncio.get_event_loop().run_forever()
except KeyboardInterrupt:
    c.stop()
