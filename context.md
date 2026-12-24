# Context: terms used in this project

## The project

- **Cypht** — a self-hosted PHP webmail that combines many mail accounts in one place. Upstream: github.com/cypht-org/cypht (LGPL-2.1). This project was built and tested against release 2.15.0.
- **Cypht Modern** — this project: a new interface for Cypht (multi-account mail with drag and drop, context menus, keyboard, phone/tablet/desktop) plus the JSON layer it needs. It doesn't change Cypht's files; it's added as a module.
- **`api_json`** — the Cypht module set that is the whole deliverable: `modules/api_json/` (PHP endpoints + the built client + the stylesheet that restyles Cypht's own pages).
- **Client** — the React + TypeScript app in `client/`, built by Vite into `modules/api_json/assets/app/`.
- **Module version** — `YYYY.MM.N` (`MODERN_VERSION` in `functions.php`; currently `2026.12.1`). Cypht's own version is read from `CYPHT_VERSION`.
- **Classic interface / Cypht's own pages** — Cypht's original screens. Still available; restyled to match (`assets/classic.css`) with an "Open new interface" link.

## Cypht internals you'll meet

- **Module set** — a folder under `modules/` with `setup.php`, `modules.php`, assets. Enabled by listing it in `CYPHT_MODULES`.
- **Page** — what `?page=…` selects. Each page has an ordered chain of **handler modules** (do the work, `process()`) and **output modules** (render). Pages starting `ajax_` are AJAX pages.
- **`setup.php`** — registers pages, handlers, outputs and the input allow-lists. It is `require`d inside Cypht's config builder, so it must not leave variables in scope (a stray `$mod` once broke asset copying; a test guards it).
- **`config_gen.php`** — Cypht's config builder; turns every module's `setup.php` into `config/dynamic.php` and copies module assets into the web root. Runs at container start in the official image.
- **`allowed_post` / `allowed_output`** — per-module allow-lists of request fields and output keys. Missing keys become `null`. This module's own keys are prefixed `modern_`.
- **`hm_page_key`** — Cypht's per-session CSRF key, required on every request to this module.
- **Halt** — a handler can stop the chain (`$this->halt()`); some Cypht handlers (like `save_user_data`) still run after a halt, which is why this module's settings page avoids it.
- **Protected output** — `out($key, $value, true)`: later handlers can't overwrite it.
- **`Hm_IMAP_List` / `Hm_Mailbox`** — Cypht's account list and per-account IMAP connection.
- **Profile** — Cypht's identity: name, address, reply-to, SMTP server, signature (`sig`). Stored via `Hm_Profiles`.
- **Compose type** — Cypht's outgoing format setting (`smtp_compose_type`): 0 plain, 1 HTML, 2 Markdown. The new interface sends Markdown; Cypht converts it to HTML with raw HTML stripped.
- **Special folders / roles** — which folder is Sent, Drafts, Trash, Archive, Junk per account: Cypht's mapping first, then the server's SPECIAL-USE flags.
- **Save on sign out** — Cypht keeps settings in the session; they're written to disk, encrypted with your password, when you sign out with your password. The new interface asks for it like Cypht does.
- **Fingerprint** — Cypht ties a session to the browser's User-Agent, Accept-Language, host and IP.

## IMAP and mail terms

- **UID** — a message's stable number inside one folder.
- **UIDPLUS / COPYUID** — server feature that reports the new UIDs after MOVE/COPY; used for Undo.
- **EXPUNGE vs UID EXPUNGE** — plain EXPUNGE removes every message marked deleted in the folder; UID EXPUNGE removes only the named ones. This module only ever uses UID EXPUNGE (see F5).
- **Keyword** — a custom IMAP flag. Tags are keywords (shared with Thunderbird: `$label1`–`$label5`); snooze stores `$Snoozed-YYYYMMDDHHMM` (UTC).
- **PEEK** — reading a message part without marking it read (`BODY.PEEK[...]`).
- **Sieve / ManageSieve** — server-side filter scripts and the protocol to edit them (port 4190). Cypht's block list is a Sieve script called `blocked_senders`.
- **Scheduled folder** — where Cypht keeps messages to send later; sent by Cypht's `send_scheduled_messages` while a Cypht page (or this app) is open.

## Security vocabulary in this repo

- **Guard (`modern_guard`)** — runs right after login on every page of this module: POST only, valid page key, same origin, then strict argument shapes (`modern_valid_args`). Anything else is refused before Cypht's handlers run.
- **Image proxy** — remote images in a message are fetched by the server, never by the browser: only that message's own image addresses, public IPs only (DNS pinned), no redirects, raster types only, size/time limits, returned as `data:` URLs.
- **Sandboxed frame** — message HTML renders in an `<iframe sandbox>` without `allow-scripts`, after Cypht's sanitiser and HTMLPurifier.
- **CSP** — the shell page's Content Security Policy (no inline script, no remote anything).
- **Lab** — a disposable environment with test accounts only (`lab/`). Never real mail.

## Terms of the interface

- **Prefs vs settings** — prefs are per device (view, theme, text size, reading pane, swipe; browser storage). Settings are per user, kept in Cypht (account order and colours, saved searches, image senders, signatures).
- **Conversation** — messages grouped only by their reply headers (In-Reply-To/References), never by subject.
- **Undo window** — 10 s for moves; sending waits 5 s so it can be undone.
- **F ids (F3, F5, …)** — Cypht bugs this module works around, listed in [upstream/README.md](upstream/README.md).
