#!/bin/sh
# LAB: start Dovecot and the lab Cypht on 127.0.0.1:8080. Nothing here is for production.
set -e
# Dovecot: judged by its port, not its pid file (the file can outlive the process).
if ! python3 -c "import socket; socket.create_connection(('127.0.0.1', 143), 1)" 2>/dev/null; then
  rm -f /run/dovecot/master.pid; dovecot
fi
pgrep -f "lab/smtp_sink.py" >/dev/null || (nohup python3 "$(dirname "$0")/smtp_sink.py" >/tmp/lab-smtp.log 2>&1 &)
pgrep -f "php -S 127.0.0.1:8080" >/dev/null || (cd /srv/lab/cypht/site && nohup php -S 127.0.0.1:8080 >/tmp/cypht-php.log 2>&1 &)
sleep 1
echo "lab up: IMAP 127.0.0.1:143, SMTP sink 127.0.0.1:2525, Cypht http://127.0.0.1:8080 (labuser / labpass)"
