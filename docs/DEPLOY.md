# Deploying the new interface (api_json module)

These are the commands to run on your own hosts. Each step says **where** it runs.

The module is a normal Cypht module set: no Cypht files are edited. It is copied into Cypht's `modules/` folder, enabled with `CYPHT_MODULES`, and Cypht's own `config_gen.php` (run at container start by the official image) copies its files into the site.

## What you need

- Cypht 2.15.0 or newer (tested on 2.15.0 with the patch under "Cypht patch"; the module reads `CYPHT_VERSION` from `lib/version.php`).
- The folder `modules/api_json` from this repository (it already contains the built app; rebuilding is optional, see the end).

## 1. Copy the module to the Cypht host

**On your workstation** (where this repository is):

```sh
rsync -a --delete modules/api_json/ <you>@<cypht-host>:/srv/cypht/modules/api_json/
```

`/srv/cypht/modules/api_json` is an example path on the Cypht host; use any folder you keep next to your compose file.

## 2. Mount it and enable it

**On the Cypht host**, in the folder with your `docker-compose.yaml`, add to the Cypht service:

```yaml
services:
  cypht:
    volumes:
      - /srv/cypht/modules/api_json:/usr/local/share/cypht/modules/api_json:ro
    environment:
      # your existing list, plus api_json at the end
      - CYPHT_MODULES=core,contacts,local_contacts,imap,smtp,account,idle_timer,themes,profiles,imap_folders,tags,history,nux,api_json
      # open the new interface after signing in
      - REDIRECT_AFTER_LOGIN=?page=modern
      # optional: no update check against api.github.com
      # - DISABLE_VERSION_CHECK=true
```

To use Block sender, also add `sievefilters` and turn Sieve on for each account in Cypht (Accounts), if your mail server offers ManageSieve.

Don't add Cypht's demo or developer modules (`hello_world`, `nasa_apod`, `dev`) to `CYPHT_MODULES`: they add pages you don't need.

Keep `ALLOW_INTERNAL_SERVERS` off (the default) unless one of your IMAP servers is on your LAN. The lab turns it on only because its IMAP server is on 127.0.0.1.

Mounting (instead of baking into an image) means a new Cypht image keeps the module: the container rebuilds the site from the mounted folder at every start.

## Lock out repeated wrong passwords (recommended)

Add `brute_force` to `CYPHT_MODULES`. It is Cypht's own module set: after a number of failed sign-ins it locks the user name and the IP address for a while. With this module, wrong passwords on the save screens (the new interface, and Cypht's Save, Change Password, Recover Settings and "save and sign out" forms) count toward the same limit, and a locked user or address can't save until the lock ends.

Its two settings, with their defaults:

```sh
BRUTE_FORCE_MAX_ATTEMPTS=5          # wrong passwords before the lock
BRUTE_FORCE_LOCKOUT_DURATION=900    # lock length in seconds
```

- It needs a database (Cypht's `DB_DRIVER` settings), even with `USER_CONFIG_TYPE=file`. Its table, `hm_login_attempts`, is created by `scripts/setup_database.php`, which the official image runs at container start. Without containers, run it yourself after enabling.
- If the database can't be reached, passwords are checked without the lock.
- The IP address is the one PHP sees (`REMOTE_ADDR`). Behind a reverse proxy that is the proxy's address, so wrong passwords from anyone add up to one lock for everyone, unless your web server is set to pass on the client's address (for example nginx's `real_ip` module).

## 3. Restart

**On the Cypht host:**

```sh
docker compose up -d --force-recreate cypht
docker compose logs --tail=50 cypht
```

The log should show no PHP errors.

## 4. Check it

**On your workstation, in a browser:** sign in at your Cypht address (`https://<your-cypht-host>/`). You should land on the new interface (`?page=modern`). The version line under the profile button shows Cypht's version and `Modern 2026.12.1`.

**On the Cypht host**, a quick header check (replace the cookie with one from a signed-in browser if you want to see the signed-in page; signed out you get a redirect to sign-in, which is also fine):

```sh
docker compose exec cypht sh -c 'php -r "require \"lib/version.php\"; echo CYPHT_VERSION, PHP_EOL;"; ls site/modules/api_json/assets/app/assets | head -3'
```

It prints Cypht's version and lists the built app files.

## 5. Snooze and Send later

Both run while the new interface (or Cypht) is open in a browser, checked every minute. Cypht keeps your account passwords encrypted with your own password, so nothing on the server can sign in to your mail while you're signed out: a snoozed message or a scheduled send that falls due while no browser has it open goes out or comes back the next time you open it.

## 6. Settings saved on sign out

Account order, colours, signatures, saved searches and "always show images from" senders are kept in Cypht's settings. Like Cypht, they're saved with your password when you sign out (the new interface asks when something changed).

## Images from listed senders

"Always show from …" loads a sender's images without a click only when your receiving mail server confirms the sender. Until you name that server, every message waits for a click. Add to the Cypht service's `environment:` (or `.env`), then recreate the container (step 3):

```sh
MODERN_TRUSTED_AUTHSERV=mx.example.net     # comma-separated if you have several
```

- To find the id: open the source of a message you received from outside and look at the **topmost** `Authentication-Results:` header. The id is the first word after the colon, before the first `;`. Each mail provider you connect may use its own. Mail from a provider that writes the header without an id is never verified.
- The receiving server **must remove incoming `Authentication-Results` headers that carry its own id** (RFC 8601, section 5). Don't list an id if you can't rely on that.
- The header must report DMARC (`dmarc=pass header.from=…`). Without it, nothing is verified.

## List defaults

Cypht's classic interface reads its defaults for the mail lists (Everything, Unread, Flagged, Sent, Drafts, Junk, Trash, Tags, Snoozed) from its environment: 6 weeks back and 50 messages per account. Add these lines to the Cypht service's `environment:` in your compose file (or to `.env` on an install without containers), then recreate the container (step 3):

```sh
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

- Only users created after the change get these defaults. **Existing users keep their saved values**; each user changes their own in Settings (Everything settings, Unread settings, …).
- 30 days is not a value Cypht offers (its choices are 1, 2, 4 and 6 weeks, 6 months, 1 and 5 years); 6 weeks is the shortest value that covers it.
- The new interface (`?page=modern`) does not use these settings; only the classic lists change.

## Rolling back

**On the Cypht host:** remove `api_json` from `CYPHT_MODULES`, remove the volume line, and run `docker compose up -d --force-recreate cypht`. Cypht's classic interface is untouched throughout; it also stays available at any time from the profile menu ("Classic interface").

## Release (tarball from a version tag)

A version tag produces `cypht-modern-YYYY.MM.N.tar.gz` and a `.sha256` file on a GitHub release of this repository. The tarball holds only `modules/api_json` with the built app. You then use it as in steps 1 to 3 above. (No image is published; `deploy/Dockerfile` can be built locally.)

1. **In the lab, before tagging:** run `./test.sh` (the lab suites are not part of the tag workflow).
2. **On your workstation:** set `MODERN_VERSION` in `modules/api_json/functions.php` and `client/package.json` to the new version, merge, then push the tag `vYYYY.MM.N`. The tag must match `MODERN_VERSION`, or the workflow stops. The workflow runs the unit tests, builds the client, packs the tarball and creates the release.
3. **On your workstation:** download both files from the release page (or `gh release download vYYYY.MM.N --repo <owner>/<repo>`), then check them:

   ```sh
   shasum -a 256 -c cypht-modern-YYYY.MM.N.tar.gz.sha256
   ```

   It must print `OK`.
4. **On your workstation:** unpack and copy the module to the Cypht host (replaces the old copy):

   ```sh
   tar -xzf cypht-modern-YYYY.MM.N.tar.gz
   rsync -a --delete modules/api_json/ <you>@<cypht-host>:/srv/cypht/modules/api_json/
   ```
5. **On the Cypht host:** the compose mount from step 2 stays as it is. Restart: `docker compose up -d --force-recreate cypht`. To roll back, copy the previous tarball's folder the same way.

Local check of the image build, no registry: `docker build -f deploy/Dockerfile -t cypht-modern:YYYY.MM.N .` (from the repository root).

## Rebuilding the app (optional)

**On your workstation** (Node 20+):

```sh
cd client && npm ci && npm run build   # writes into modules/api_json/assets
./test.sh                              # needs the lab; see README
```

Then repeat steps 1 and 3.

## Upgrading Cypht

1. Read the Cypht release notes for changes to handlers the module reuses (`imap_message_content`, `process_compose_form_submit`, `smtp_save_draft`, `imap_save_sent`, `version_upgrade_checker`).
2. In the lab, move the Cypht checkout to the same release as the image (`lab/SETUP.md`, section 2) and run `./test.sh`. The upstream reproduction tests (`tests/upstream`) are expected to start failing once Cypht fixes those issues; that is the signal to drop the matching workaround.
3. Then pull the new image on the Cypht host and recreate the container (step 3).

## Cypht patch

The image applies one upstream patch to Cypht 2.15.0 at build time: `deploy/patches/cypht-pr2174-outlook.patch` (Cypht PR 2174, Outlook.com sign-in, token renewal and SMTP auth). The build fails if it does not apply. It points the Outlook.com defaults at the Microsoft identity platform v2 (`/consumers`), so do not set `OUTLOOK_AUTH_URI`, `OUTLOOK_TOKEN_URI` or `OUTLOOK_REFRESH_URI` to `login.live.com`, and register the redirect URI without a query string (for example `https://mail.example.org/`).

**To drop it:** when the Cypht release in use contains PR 2174 (release notes, or `git merge-base --is-ancestor 47250f9f8343b157ead3398c9bb3fa827252da04 <tag>`), change the base image tag and digest, delete `deploy/patches/cypht-pr2174-outlook.patch` and the `COPY`/`RUN` patch step in `deploy/Dockerfile`, then build.
