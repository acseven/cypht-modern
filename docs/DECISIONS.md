# Design decisions

Why the module works the way it does, by topic. [context.md](../context.md) explains the terms.

## Architecture and API

- **Separate endpoints**: `ajax_modern_*` pages reuse Cypht's handlers. Cypht's own pages are untouched, so the classic interface keeps working and upgrades stay safe.
- **One JSON string per response**: Cypht's output filter stringifies booleans and numbers inside arrays, so the payload travels as a single JSON string in the `modern` key.
- **`setup.php` has no loose variables**: Cypht's config builder `require`s it inside its own loop, and a `$mod` variable once stopped the module's files being copied. A test guards this.
- **Versions**: the module is `YYYY.MM.N` (`MODERN_VERSION`, checked against `client/package.json` in tests). The running release is Cypht's `CYPHT_VERSION`; the newest release comes from Cypht's `version_upgrade_checker` (session-cached, turned off by `DISABLE_VERSION_CHECK`). The module accepts only a stable `x.y.z` tag and builds the link from it. No extra outbound request and no extra setting.
- **Releases** are tarballs: a version tag builds `cypht-modern-YYYY.MM.N.tar.gz` and its `.sha256` on a GitHub release ([DEPLOY.md](DEPLOY.md)). `deploy/Dockerfile` can build an image locally.

## Security

The model and its tests are in [SECURITY.md](SECURITY.md).

- **Request guard** on every call: POST, valid page key, same origin, strict input shapes.
- **Inline styles in CSP** are allowed, for styles only, because mail formatting needs them inside the sandboxed frame.
- **Internal IMAP servers**: keep `ALLOW_INTERNAL_SERVERS` off in production.
- **A settings write never uses `save_user_data`**: it runs even after a halt, and the guard halts before `load_user_data`, so a refused request would replace the session's settings with an empty copy. The settings page writes the session copy itself, and a test refuses every endpoint and checks that the accounts survive.
- **Credentials stay in Cypht's forms**: server addresses, passwords and adding or removing accounts open Cypht's restyled pages. The new settings screen shows server details and can test the connection with the saved settings; passwords and tokens are never sent to the browser.

## Lists, paging and speed

- **True paged inbox**: per-source offsets in an opaque cursor, k-way merge by date. No mail is skipped and no account is crowded out.
- **Dates**: INTERNALDATE (arrival), then the Date header. Cypht's list `timestamp` is not the message date.
- **Read state comes from the server's own flags**: lists, search and related mail take unread, flagged and answered from the module's own `UID FLAGS` fetch, because Cypht's flag string has no separators (F8). Only the first flag list in each response row counts, so preview text cannot change a message's state.
- **Preview line**: server PREVIEW (RFC 8970) where it gives readable text. Otherwise the client asks `ajax_modern_previews` after the list is on screen, which reads the first 16 KB of each message (read-only). Never in compact view.
- **Live updates by polling** (every 60 s while the tab is visible, and on return), because PHP requests cannot hold IMAP IDLE. Only the first page is re-read and merged; older loaded pages and the selection stay.
- **Check for new mail** is a sidebar button per account and one for all inboxes. It merges like the background refresh, and the spinner also ends on failure.
- **Windowed list**: one fixed row height, measured from a hidden sample row, so about 34 rows are in the DOM for 10,000 messages. Options carry `aria-setsize` and `aria-posinset`.
- **Loading rows** appear only after 200 ms. Screen readers get a status line.
- **Performance**: Lighthouse cannot measure the signed-in app in the lab. Measured in Chrome instead: the desktop list shows 0.4 s after load; a phone with 4× slower CPU on slow 4G paints at 2.1 s and lists at 3.0 s, 387 KB uncompressed (about half is the typeface).

## Folders

- **Folder roles**: the user's Cypht folder mapping, else the server's SPECIAL-USE flag. No guessing from names.
- **Folders screen** (Settings, Folders) uses `ajax_modern_folders` (read) and `ajax_modern_folder` (create, rename, delete, subscribe, special folders, detect). One LIST and one LSUB per account.
- **Setting a role writes only that role**, in Cypht's `special_imap_folders`; rename and delete update the entries. The server reports `drafts` and takes `draft`; the client maps.
- **"None" cannot hide a server flag**: a role the server marks (SPECIAL-USE) still shows.
- **Delete fails closed**: refused with `sieve_used` when a filter uses the folder or a subfolder, and with `sieve_unavailable` when Sieve cannot be read.
- **Names** are built with the server's delimiter. INBOX cannot be renamed or deleted; a folder cannot move into itself.
- **Show only subscribed folders** is stored under Cypht's own key, so both interfaces honour it. The sidebar keeps subscribed folders, INBOX and their parents, from a direct LSUB. Settings, Folders always lists every folder.
- **Folder tree**: the server sends the shape (`under`, `level`); which folders are open is remembered per device.
- **Favorites** are `<account id>:<path hex>` pairs in Cypht's settings (at most 50). A renamed, moved or deleted folder drops out because its path changed.

## Reading and rendering

- **Reading never marks as read**: the fetch is read-only (the endpoint refuses otherwise). The client marks a message read after it has stayed open (immediately, after a delay, or never), and only while the reader is on screen. A message you mark unread is not marked read again while it stays open.
- **Conversations** are grouped by reply headers only, never by subject. Your replies come from each account's Sent folder, in date order.
- **Message frame**: sandbox `allow-same-origin allow-popups allow-popups-to-escape-sandbox`, never `allow-scripts`. The app sizes the frame to its content.
- **Links** open in a new tab with noopener and noreferrer; the real address is the title; only http(s) and mailto links stay clickable.
- **Remote images** are blocked by default, with a count and a per-sender allow. They load through the server (`ajax_modern_images`): the client only names the message, and the server fetches the addresses found in it, so the endpoint cannot fetch arbitrary URLs. Each fetch: http(s) on ports 80 and 443, no credentials, every DNS answer public and the connection pinned to it, no redirects, no proxy, 3 MB per image, 12 MB and 20 s per message, 30 images, only JPEG, PNG, GIF and WebP checked by content. Images come back as `data:` URLs.
- **Messages on a light background** also in dark mode (per device, on by default, honoured by both interfaces). Off turns HTML mail dark by inverting the frame and inverting pictures back.
- **Attachments** download as `application/octet-stream` with nosniff, so nothing renders in Cypht's origin. Preview is for real raster images only. There is no PDF preview, because the page's security policy blocks frames.

## Compose, send and drafts

- **Send** uses Cypht's own pipeline (MIME, Sent copy, answered flag, profiles). Rich text is sent as Markdown, which Cypht converts with raw HTML stripped. Paste is text-only. Header fields with CR or LF are refused. Sending waits 5 s so it can be undone.
- **Attachments** are stored encrypted with the session key, like Cypht's own uploads, and removed after sending or discarding. A dropped upload is retried twice.
- **Pasted images** become attachments, because Cypht's mail builder cannot embed images in a message.
- **Forward keeps attachments**, copied on the server into your uploads (25 MB per file).
- **Drafts** go to the account's Drafts folder (the Cypht mapping, else SPECIAL-USE, which is then recorded). They are saved as this app's Markdown and reopen with formatting; nothing in a draft is parsed as HTML. Saving again replaces the draft only when it is in the sending account's Drafts folder.
- **In-Reply-To is not sent with drafts**. The open composer keeps it; a reply draft reopened later sends without threading headers.
- **Recipient suggestions** use Cypht's contact search over every enabled address book.
- **Send later** uses Cypht's Scheduled folder and sender, so mail is sent only while this app or Cypht is open. It is not supported with Bcc. Scheduling never passes a draft id.

## Move, copy, search and tags

- **Moves across accounts** append to the other account, then remove the original with `UID EXPUNGE` only; without UIDPLUS the move is refused.
- **A move to another account repairs a wrong INTERNALDATE**: when the top `Received:` header (else `Date:`) is more than a day earlier than the source's INTERNALDATE, the copy carries the earlier time. A date is only moved back, never forward.
- **Undo** moves messages back using the new UIDs (COPYUID), for 10 s. Permanent delete asks first and has no undo.
- **Copy a folder tree to another account**: folders are created first, stopping before any mail is copied if one cannot be; nothing changes in the original.
- **Search** values never contain quotes or backslashes. Scope is inboxes, or all folders except Trash and Junk (at most 60), newest 200. Search starts in the folder you are in. The filter chips edit the search text, which is the only state; periods are stored as `when:` so saved searches roll.
- **Tags** are IMAP keywords, shared with Thunderbird and others; `$label1`–`$label5` get their usual names.

## Snooze and blocked senders

- **Snooze** moves mail to a Snoozed folder of the same account, with the wake time as a keyword. It comes back unread when the app is open at or after that time. A server job is not possible: Cypht keeps accounts encrypted with your password, so nothing can sign in while you are away.
- **Block sender** uses Cypht's Sieve block list. Cypht's block action is a toggle, so the module reads the list first and acts only when the state really changes: Block never unblocks. The sender is read with `BODY.PEEK`. Only a plain address is accepted. Domain blocking is not offered (F10).

## Settings and saving

- **Prefs and settings**: view, theme, text size, mark-read, swipe, reading pane and open accounts are per device (browser storage, parsed defensively, nothing about mail). Account order, colours, monograms, image senders, saved searches, favorites, shortcuts and highlights are per user, in Cypht's settings.
- **Saved on sign out**, like Cypht: changes stay in the session; signing out asks for your password and uses Cypht's `save_and_logout`, or signs out without saving. A bar offers "Save now".
- **Save conflicts count from sign-in**: the stored version is remembered on the sign-in request, so a session's first save conflicts when another session saved since. Cypht's Save, Change Password and Recover Settings pages rewrite the row, so a visit there forgets the version. "Load saved settings" replaces the session's settings and writes nothing. A blocked save says why and points to Recover Settings when that module is enabled.
- **Wrong passwords on the save screens count toward the lockout** of Cypht's `brute_force` set, with its keys and limits, when that set is enabled; without it nothing changes.
- **Always show images from a sender** applies only when the receiving server's `Authentication-Results` header verifies the From domain (`MODERN_TRUSTED_AUTHSERV`); otherwise it takes a click.
- **Settings screen** (`#settings/<section>`, so Back returns to mail). What the new interface owns applies at once; only the signature has a Save button. Filters, contacts, calendar, PGP and sign-in open Cypht's own pages, and a section is listed only when its Cypht module is enabled.
- **Account colours** come from a fixed palette, stored by name, never as CSS. Monograms are one or two letters or digits.
- **Shortcuts** can be rebound, with a conflict check. Cypht's keyboard_shortcuts data is not edited.
- **Highlights** show a message in bold or add a label. No colours.
- **Renaming an account** is done in Cypht: the name is Cypht's server name.

## Identities and signatures

- **Identities** are created, edited, set as default and deleted through Cypht's profile store (`Hm_Profiles`), so Cypht's pages read the same data. Server and user come from the chosen account, never from the request.
- **New identity** starts from the first account's address; if the account's user is not an e-mail address, the form asks for one.
- **Duplicates** (same address or reply-to on the same SMTP server) are refused. Name, address and reply-to are required, as in Cypht's form. Edit never touches the signature or the default mark; create never sets the default. The profile Cypht created for an account is locked while its SMTP server exists.
- **Signatures** are stored in the profile's `sig` field, in Cypht's format for the current outgoing-mail setting (HTML cleaned with Cypht's `purify_html_sig`, or plain text). Saving is refused if that setting changed since the editor opened.
- **In plain text, `<` and `>` are stored as `&lt;` and `&gt;`**, so nothing in a signature can be read as markup. Cypht's identities form shows them as entities.
- **The browser never gets the raw stored value**: the server sends cleaned HTML and a plain-text version, and the composer rebuilds the HTML from a short allow-list in an inert document.
- **In messages** the signature goes below your text and above the quote. Changing From swaps it only if untouched. Bold, italic, links and line breaks are sent; colours and fonts stay in Cypht's own compose.
- **One ambiguity remains**: Cypht records no format with a signature. One with allowed tags is read as HTML, anything else as text; the editor says so and converts on save.

## Interface and accessibility

- **Accounts start collapsed**: the row opens the inbox and shows its unread count; the chevron shows the folders.
- **Phones** open on the list with nothing selected.
- **Sign out** posts Cypht's logout form with the page key. A request that finds the session gone sends you to sign in once; other errors never sign you out.
- **Compact view** keeps the same type sizes. **Text size** scales on top of the browser's own.
- **Resizable list** by drag or arrow keys, remembered per device.
- **Keyboard**: the message list is one Tab stop; arrows and j/k move. Every Tab stop shows a focus ring.
- **Row quick actions** are pointer-only duplicates of the keys and menus, hidden from the accessibility tree.
- **Labels when there is room, icons with tooltips when not**, measured with container queries; accessible names stay.
- **Dark contrast**: control and pop-up borders have their own `--edge` token (at least 3:1).
- **No edge accent bars**: selected rows are shown by their background. The one left bar marks quoted text in the editor.
- **Errors** say what happened and what to do, in plain language.

## Cypht's own pages

- One stylesheet and one small script are added to every page (no Cypht files edited), with an "Open new interface" link that loads the full page. Colours follow the system theme.
- When the operator sets `REDIRECT_AFTER_LOGIN=?page=modern`, the new interface opens on sign in and on the bare address. `?page=home` stays classic.
- When Cypht cannot read a server reply, the page reloads once, then stops and shows a message until it is closed; Cypht alone reloads without end. Our script replaces Cypht's `logout()`, so no Cypht file changes and it works on the official image.
- After "Save" on Cypht's save page you return to the page you came from. The server accepts only a plain `?page=` query of this app.
