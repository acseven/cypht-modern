#!/bin/sh
# LAB: the README demo's own Dovecot users, Cypht user (demo / labpass) and mail. Nothing here is for production.
# Safe to run again: Dovecot users and the Cypht user are never duplicated, the accounts are added once, the mail is reseeded.
set -e
"$(dirname "$0")/up.sh"
PASSWD=/etc/dovecot/lab-users
for u in personal@demo.test work@demo.test studio@demo.test; do
  grep -qxF "$u:{PLAIN}labpass" "$PASSWD" || echo "$u:{PLAIN}labpass" >> "$PASSWD"
done
(cd /srv/lab/cypht && php scripts/create_account.php demo labpass)   # says "already exists" instead of failing
# shortcut: demo.txt exists once demo saved any settings, not necessarily with the 3 accounts; upgrade if bootstrap fails halfway.
test -s /srv/lab/hm3/users/demo.txt || python3 "$(dirname "$0")/demo_bootstrap.py"
python3 "$(dirname "$0")/demo_seed.py"
echo "demo up: Cypht user demo / labpass with personal@, work@ and studio@demo.test"
