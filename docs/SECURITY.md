# Security model

## What the module builds on
- Cypht's session login on every `setup_base_ajax_page` page, and its output allow-list for AJAX responses.
- Cypht's refusal of private and loopback IMAP hosts unless the operator sets `ALLOW_INTERNAL_SERVERS`.
- `open_basedir`: set by Cypht itself (unless its `disable_open_basedir` setting is on), and also by the official image's PHP settings.
- Headers from Cypht: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, a CSP, and `Strict-Transport-Security` over TLS.
- Headers from this module: on the new interface's page, its own stricter CSP and `Cache-Control: no-store`; on attachment downloads, `nosniff` and `no-store`.
- User settings encrypted at rest; message HTML sanitised (`sanitize_email_html` and HTMLPurifier).

## Controls
The module checks each request itself, on every call, and does not rely on a single layer.

| Control | Test |
|---|---|
| Same-origin `Origin` or `Referer` on every call | `test_rejects_foreign_origin`, `testGuard` |
| POST only, with a valid page key | `test_rejects_get` |
| Strict input shapes, checked before any Cypht handler runs | `test_hostile_message_params_fail_closed` |
| A refused request stops the pipeline before a mailbox is opened | `test_refused_request_never_opens_a_mailbox` |
| Block sender accepts a plain address only | `testBlockAddressCheck`, `test_block_refuses_quoted_sender_and_changes_nothing` |

## Data exposure
- The account list exposes only id, name, address, type, connected, folders. Never passwords, tokens, hosts or ports (`testAccountNeverLeaksCredentials`). The connection test in Settings shows host, port, TLS and user name, never a password or token.
- Every response field is built explicitly by `functions.php`; handler data is never passed through.
- Users cannot read each other's messages (`test_other_user_cannot_read_labuser_messages`).

## Outbound requests
- Remote images in a message, fetched by the server only when you allow them (with a click, or for a listed sender that is verified, below): public addresses only, DNS pinned, no redirects, raster types only, with size and time limits ([DECISIONS.md](DECISIONS.md)).
- The update notice reuses Cypht's release check (`DISABLE_VERSION_CHECK=true` turns it off). Its value is validated again before display.
- Everything else is the mail, Sieve and address-book servers Cypht is configured with.

## Message rendering (defence in depth)
1. Server: remote `src`, `srcset`, `background` and `poster` are moved aside and counted, then Cypht's sanitiser, then HTMLPurifier with external resources off.
2. Client: HTML only inside `<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox">`: never scripts, forms or top navigation. Same origin lets the app size the frame and harden links (new tab, noopener, noreferrer, http(s) and mailto only). `referrerpolicy=no-referrer` and a per-frame CSP `default-src 'none'`. Tests fail if `allow-scripts` ever appears.
3. Shell CSP: `script-src 'self'` (no inline script), `frame-ancestors 'none'`, `base-uri 'none'`, `object-src 'none'`. `style-src` allows inline styles because the frame inherits the policy and mail formatting is inline CSS.
4. React renders every header, name and subject as text (`App.test.tsx` hostile-content tests).

## Images that load by themselves
A From address can be forged, so a sender on your list is not enough. The server also requires all of:
- the topmost `Authentication-Results` header of the message carries an id listed in `MODERN_TRUSTED_AUTHSERV` ([DEPLOY.md](DEPLOY.md));
- that header holds one DMARC result, `pass`, whose `header.from` equals the domain of the single From address.

Anything else keeps the images hidden until you click. With the setting empty (the default) nothing loads by itself. Accounts that aren't IMAP are never verified (`SenderVerifiedTest`).

## Running it
- Keep `ALLOW_INTERNAL_SERVERS=false` unless an IMAP server is on your LAN.
- Serve over TLS; hide `X-Powered-By` at the web server.
- Set `DISABLE_VERSION_CHECK=true` if the server must not call GitHub.

## Known limits
- The check relies on your receiving server removing incoming `Authentication-Results` headers that carry its own id. If it doesn't, or a message reaches the mailbox without passing through it (copied or appended over IMAP), a forged header can pass.
- DMARC vouches for the domain, not the person: anyone allowed to send for that domain passes.

## Report a vulnerability
Use GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability"). Please do not open a public issue.

Report vulnerabilities in Cypht itself to the Cypht project, as its security policy asks.
