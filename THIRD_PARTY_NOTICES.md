# Third-party software

Shipped inside the module (`modules/api_json`):

| Component | Where | License | Text |
|---|---|---|---|
| Source Sans 3 typeface (via @fontsource) | `assets/fonts/`, `assets/app/assets/*.woff2` | SIL Open Font License 1.1 | `licenses/OFL-1.1-Source-Sans-3.txt` |
| React, React DOM, scheduler | bundled in `assets/app/assets/main-*.js` | MIT | `licenses/MIT-React.txt` |

Shipped outside the module: `deploy/patches/cypht-pr2174-outlook.patch` is Cypht code (LGPL-2.1, text in `LICENSE`), applied by `deploy/Dockerfile`.

Used at runtime but not shipped (they come with Cypht): Cypht itself (LGPL-2.1), HTMLPurifier (LGPL-2.1), league/commonmark (BSD-3-Clause), php-sieve-manager.

Development only (not shipped): Vite, Vitest, TypeScript, Testing Library, jsdom, axe-core (MPL-2.0), PHPUnit, pytest, Playwright, aiosmtpd. See `client/package.json` and `composer.json`.
