# Lab setup (from scratch)

The lab is a throwaway Linux machine or VM with test mail only. Nothing here may point at real accounts. The accounts and passwords below exist only in this local test lab; never use them anywhere else. These steps rebuild the environment the test suite was last run in (Ubuntu 24.04, 2026-12-20).

All commands run **on the lab machine**, as root unless noted.

## 1. Packages

```sh
apt-get update
apt-get install -y php8.3-cli php8.3-sqlite3 php8.3-mbstring php8.3-curl php8.3-xml php8.3-intl php8.3-zip composer git \
  dovecot-imapd dovecot-managesieved dovecot-sieve python3-pip
# Node 22 (nodesource or your usual source), Google Chrome stable at /usr/bin/google-chrome
pip install --break-system-packages pytest requests playwright aiosmtpd
```

## 2. Cypht checkout (the release the image ships)

The same Cypht as `deploy/Dockerfile`: release 2.15.0 plus `deploy/patches/cypht-pr2174-outlook.patch`. Change both together.

```sh
mkdir -p /srv/lab && cd /srv/lab
git clone https://github.com/cypht-org/cypht.git && cd cypht
git checkout v2.15.0   # 4cf00017503682e699e780cdedde6b7c75345445
patch -p1 --forward --fuzz=0 --no-backup-if-mismatch < <repo>/deploy/patches/cypht-pr2174-outlook.patch
composer install
cp .env.example .env
```

Set these in `/srv/lab/cypht/.env` (everything else as shipped):

```
DB_DRIVER=sqlite
DB_NAME=/srv/lab/cypht/storage/cypht.sqlite
AUTH_TYPE=DB
USER_CONFIG_TYPE=file
USER_SETTINGS_DIR=/srv/lab/hm3/users
ATTACHMENT_DIR=/srv/lab/hm3/attachments
ALLOW_INTERNAL_SERVERS=true      # lab only: the IMAP server is on 127.0.0.1. Never in production.
MODERN_TRUSTED_AUTHSERV=mx.lab.test   # test_sender_verified.py; it skips without this line
DISABLE_VERSION_CHECK=true       # tests expect no outbound release check
REDIRECT_AFTER_LOGIN="?page=modern"   # the new interface is the landing page (tests/integration/test_land.py)
CYPHT_MODULES="core,contacts,local_contacts,imap,smtp,account,idle_timer,themes,profiles,imap_folders,tags,history,nux,sievefilters,brute_force,api_json"
# List defaults: 6 weeks, 50 per account. Existing users keep saved values.
DEFAULT_SETTING_ALL_SINCE='-6 weeks'
DEFAULT_SETTING_ALL_PER_SOURCE=50
DEFAULT_SETTING_ALL_EMAIL_SINCE='-6 weeks'
DEFAULT_SETTING_ALL_EMAIL_PER_SOURCE=50
DEFAULT_SETTING_UNREAD_SINCE='-6 weeks'
DEFAULT_SETTING_UNREAD_PER_SOURCE=50
DEFAULT_SETTING_FLAGGED_SINCE='-6 weeks'
DEFAULT_SETTING_FLAGGED_PER_SOURCE=50
DEFAULT_SETTING_SENT_SINCE='-6 weeks'
DEFAULT_SETTING_SENT_PER_SOURCE=50
DEFAULT_SETTING_DRAFT_SINCE='-6 weeks'
DEFAULT_SETTING_DRAFT_PER_SOURCE=50
DEFAULT_SETTING_JUNK_SINCE='-6 weeks'
DEFAULT_SETTING_JUNK_PER_SOURCE=50
DEFAULT_SETTING_TRASH_SINCE='-6 weeks'
DEFAULT_SETTING_TRASH_PER_SOURCE=50
DEFAULT_SETTING_TAGS_SINCE='-6 weeks'
DEFAULT_SETTING_TAGS_PER_SOURCE=50
DEFAULT_SETTING_SNOOZED_SINCE='-6 weeks'
DEFAULT_SETTING_SNOOZED_PER_SOURCE=50
```

```sh
mkdir -p /srv/lab/cypht/storage /srv/lab/hm3/users /srv/lab/hm3/attachments
php scripts/setup_database.php
php scripts/create_account.php labuser labpass
php scripts/create_account.php otheruser otherpass
```

### Database variant (settings kept in the database)

Cypht can keep each user's settings in the database instead of a file (the "Save now" check reads the stored row back).
To run the lab this way, change two lines in `/srv/lab/cypht/.env`, then run `lab/bootstrap.py` again (the old settings file is not read). After any config regeneration (`php scripts/config_gen.php`, which `lab/sync.sh` runs) wait 3 s and send one request before anyone signs in: the new config has a new SITE_ID, and the server (opcache, 2 s) can keep the old one for a moment, so a session started in that window fails its next request with `{"status":"not callable"}`. `lab/sync.sh` already waits:

```
USER_CONFIG_TYPE=DB
# USER_SETTINGS_DIR is not used in this mode; leave it set
```

The `hm_user_settings` table comes from Cypht's own database setup (`scripts/setup_database.php`, same as `AUTH_TYPE=DB` users); the first sign-in adds labuser's empty row. Both variants must pass `tests/integration/test_save.py`.
Switch back with `USER_CONFIG_TYPE=file` when done.

## 3. Dovecot (IMAP on 127.0.0.1:143, ManageSieve on 127.0.0.1:4190)

```sh
useradd -r -u 5000 -d /srv/lab/mail -s /usr/sbin/nologin vmail
mkdir -p /srv/lab/mail && chown vmail:vmail /srv/lab/mail
cp <repo>/lab/dovecot-local.conf /etc/dovecot/local.conf
cat > /etc/dovecot/lab-users <<'USERS'
personal@lab.test:{PLAIN}labpass
studio@lab.test:{PLAIN}labpass
work@lab.test:{PLAIN}labpass
USERS
```

## 4. Start, configure accounts, seed, test

From the repository root:

```sh
lab/up.sh                     # Dovecot, SMTP sink (127.0.0.1:2525, mail to /tmp/lab-smtp), Cypht on 127.0.0.1:8080
lab/sync.sh                   # copy modules/api_json into the lab Cypht and regenerate its config
python3 lab/bootstrap.py      # give labuser the three accounts (Personal, Studio, Work) and save
python3 lab/enable_sieve.py   # turn on Sieve for those accounts (Block sender tests)
python3 lab/seed.py           # reset the test mailboxes
lab/demo_up.sh && python3 tests/e2e/shots_readme.py docs/screenshots   # README screenshots: user demo, English demo mail
(cd client && npm ci) && composer install
playwright install-deps || true
./test.sh                     # every suite
```

## Notes

- Background processes stop when the machine's session ends; `lab/up.sh` is safe to run again.
- `test.sh` reseeds the mailboxes before the integration suite, because the browser tests mark mail read.
- One integration test (Send later) waits about 65 seconds for a scheduled message to fall due.
- If a mutation or failed run leaves labuser's settings empty, run `lab/bootstrap.py` and `lab/enable_sieve.py` again (account ids change; tests look accounts up by name).

## OrbStack on macOS (Apple silicon)

The lab also runs in an OrbStack Ubuntu 24.04 arm64 machine (`orb create ubuntu:noble cypht-lab`). Run as root: `orb -m cypht-lab -u root bash -c '…'`. OrbStack mounts `/Users`, so the repository path is the same inside the machine. Differences from the steps above:

- **Packages:** also install `php8.3-soap` (`garethp/php-ews` needs `ext-soap`; `composer install` fails without it). Run Composer with `COMPOSER_ALLOW_SUPERUSER=1` as root.
- **Browser:** there is no `google-chrome` arm64 build. Use Playwright's Chromium and link it to the path the tests use:
  ```sh
  export PLAYWRIGHT_BROWSERS_PATH=/srv/lab/pw
  playwright install --with-deps chromium
  ln -sf /srv/lab/pw/chromium-*/chrome-linux-arm64/chrome /usr/bin/google-chrome
  ```
- **Dovecot auth:** Ubuntu's default `auth-system` passdb answers first and rejects the lab users. Disable it, then restart Dovecot:
  ```sh
  sed -i 's|^!include auth-system.conf.ext|#&|' /etc/dovecot/conf.d/10-auth.conf
  pkill dovecot; lab/up.sh
  ```
- **Order:** `lab/up.sh` starts PHP from `/srv/lab/cypht/site`, which `lab/sync.sh` creates. On a fresh machine run `lab/up.sh`, `lab/sync.sh`, then `lab/up.sh` again.
- `useradd -r -u 5000` prints a harmless "uid greater than SYS_UID_MAX" warning.
- **Dovecot log:** one security test counts logins in `/tmp/dovecot.log` and skips if it is missing. `lab/dovecot-local.conf` now sets `log_path` and `info_log_path` there; copy it to `/etc/dovecot/local.conf` and restart Dovecot (`pkill dovecot; lab/up.sh`). Without it that test is skipped.
