# Cypht bugs this module works around

Functional bugs found while building Cypht Modern, against Cypht 2.15.0, PHP 8.3.
The code and tests refer to them by these ids.

Some have a reproduction in `tests/upstream/test_upstream.py`. Those tests assert the current
behaviour, so they pass today and fail once Cypht is fixed.

| Id | Bug | What this module does |
|---|---|---|
| F3 | Three `allowed_output` entries (`mailbox_name`, `contact_added`, `contact_updated`) have the wrong shape. | Does not use them. |
| F5 | Moving mail between accounts uses a plain `EXPUNGE`, which also removes other messages marked deleted in the folder. | Uses `UID EXPUNGE` only, and refuses the move without UIDPLUS. |
| F7 | Renaming a nested folder moves it to the top level on servers whose delimiter is `/`, because the name is split on `.` only. | Builds names with the server's delimiter. |
| F8 | Message flags are joined without separators. | Fetches flags with its own `UID FLAGS` request. |
| F9 | A saved draft gets `In-Reply-To` as its `Reply-To` header. | Does not pass `In-Reply-To` when it saves a draft. |
| F10 | A domain block cannot be removed, because `*` is stripped from the stored list. | Offers sender blocking only. |
| F11 | "Clear special folder" ignores the junk folder. | Clears the role itself. |
| F12 | Renaming or deleting a folder leaves the special-folder settings stale. | Moves or drops the entry. |
| F14 | The first login can drop special-folder role entries. | Reads roles with `isset`. |
| F15 | The "folder used by a Sieve filter" check throws a `TypeError` when Sieve fails, and the Sieve functions load only on the filters page. | Loads the functions itself and refuses the delete (`sieve_unavailable`). |
| F16 | A subscribed folder with children is read under the wrong name when the delimiter is not `.`. | Reads `LSUB "" "*"` directly. |
| F17 | Special-folder detection stores names still in modified UTF-7. | Decodes them to UTF-8. |
| F18 | Cypht pull request 2174 (Outlook.com OAuth) is not in 2.15.0. | `deploy/Dockerfile` applies `deploy/patches/cypht-pr2174-outlook.patch`. |
