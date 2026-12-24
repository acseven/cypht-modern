<div align="center">

# Cypht Modern

**A fast, keyboard-friendly, multi-account interface for [Cypht](https://cypht.org) webmail.**

[![License: LGPL-2.1+](https://img.shields.io/badge/license-LGPL--2.1--or--later-blue.svg)](LICENSE)
[![Cypht](https://img.shields.io/badge/Cypht-2.15-2f55b5.svg)](https://github.com/cypht-org/cypht)
[![Version](https://img.shields.io/badge/version-2026.12.1-555.svg)](#)

<img src="docs/screenshots/mail-light.png" alt="All inboxes, with the message list and reader" width="860">

</div>

## Features

- **One inbox for every account**: colour-coded, filter by account in one click, conversations grouped by reply.
- **Organise fast**: drag and drop, context menus, multi-select, undo, move and copy across accounts, tags, saved searches.
- **Write well**: rich text, signatures per identity, attachments, drafts that reopen, send later, undo send.
- **Snooze, block sender, ⌘K command palette** and full keyboard control.
- **Private by default**: remote images load through your server, message HTML never runs scripts.
- **Desktop, tablet and phone**: light and dark, compact or comfortable, highly readable type.
- **Drop-in**: a Cypht module; Cypht's own pages keep working and get the same look.

<p align="center">
  <img src="docs/screenshots/mail-dark.png" alt="Dark theme" width="560">
  &nbsp;
  <img src="docs/screenshots/phone.png" alt="Phone" width="180">
</p>

## Deploy

Requires Cypht 2.15 or newer. Each release is a tarball, `cypht-modern-YYYY.MM.N.tar.gz`, that holds the module with the app already built. Unpack it and mount the module into the official Cypht image:

```yaml
services:
  cypht:
    image: cypht/cypht:2.15.0
    volumes:
      - ./modules/api_json:/usr/local/share/cypht/modules/api_json:ro
    environment:
      - CYPHT_MODULES=core,contacts,local_contacts,imap,smtp,account,idle_timer,themes,profiles,imap_folders,tags,history,nux,sievefilters,api_json
      - REDIRECT_AFTER_LOGIN=?page=modern
```

No image is published. To bake the module into an image of your own: `docker build -f deploy/Dockerfile -t cypht-modern:2026.12.1 .`

Full steps, rollback and upgrades: [docs/DEPLOY.md](docs/DEPLOY.md). Image recipe: [deploy/Dockerfile](deploy/Dockerfile).

## Known limitations

- Snooze and Send later act only while this app or Cypht is open in a browser.
- Send later is not supported with Bcc.
- A reply draft that is closed and opened again is sent without threading headers.
- Only single senders can be blocked, not whole domains.
- Pasted images are sent as attachments. PDF attachments download instead of opening in a preview.
- A dropped upload is retried twice; uploads cannot be resumed.
- Renaming a folder does not update filters that use it.
- Server settings, filters, contacts, calendar and PGP use Cypht's own pages. Accounts are renamed there too.

## Development

```sh
composer install && (cd client && npm ci)
lab/up.sh && lab/sync.sh   # local Cypht + Dovecot with test accounts (see lab/SETUP.md)
./test.sh                  # PHP, client, integration, upstream and browser suites
```

Architecture, endpoints and conventions: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) · Design decisions: [docs/DECISIONS.md](docs/DECISIONS.md)

## Security

Every endpoint requires Cypht's session, its CSRF key and a same-origin POST, with strict input checks. See [docs/SECURITY.md](docs/SECURITY.md). Report vulnerabilities privately, with GitHub's "Report a vulnerability" on this repository, not in public issues.

## License

Copyright (C) 2026 Cypht Modern contributors. Licensed under LGPL-2.1-or-later.

[LGPL-2.1-or-later](LICENSE), like Cypht. Bundled third-party components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
