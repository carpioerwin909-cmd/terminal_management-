# Validation — 6 December 2026

- Eight backend test groups passed: authentication, staff permissions, CSRF, first-login password changes, all collection types, duplicate submissions, 12 concurrent ticket allocations, market invoice settlement, shifts, notifications, administration, reports, archiving, voids, settings, logo storage, and session expiry.
- 160 browser layout checks passed across administrator and staff screens at 320, 390, 768, and 1440 pixels. No JavaScript errors were observed.
- A separate fresh-install browser test configured markets, stalls, terminal fees and staff, then saved transactions through all six assigned staff workspaces. End shifts, notification clearing, CSV exports and JSON exports passed.
- All financial test records were created only in isolated local databases.
- Live HTTPS login, HttpOnly/Secure session cookies, first-password replacement, CSP and unauthorized-access rejection were checked.
- The online database was initialized fresh, with one new administrator, two basic Parking A/B areas and default settings. It contained zero staff accounts, renters, parking transactions, rental records, terminal fees, bus monitoring records or bus/van fee records at handover.
- GitHub Actions validation passed for the published source.

The original XAMPP application and MySQL database were not changed. The Cloudflare D1 database does not synchronize with the laptop database.

These checks cover the implemented workflows; they do not establish capacity beyond Cloudflare free-plan quotas. Confirm rates, receipts, opening balances and collection procedures before live use.


## Original design restoration

The original PHP application's login markup, sidebar, dashboard styles, management styles, staff styles, report styles and admin glass theme were restored for the Cloudflare interface. Bootstrap, Bootstrap Icons and Inter are served locally. The original fixed brand/footer and independently scrolling sidebar navigation are preserved.

- Nine backend test groups passed, including accurate overview counts, filters and archive-folder access permissions.
- 136 responsive checks passed across the login screen, 27 admin pages and all six staff workspaces.
- All six staff collection forms, end-shift flows, archive folder navigation and the notification dropdown passed browser checks.
- The first-password screen reuses the original login styling.
- Targeted checks confirmed search/status filters retain overall staff summary totals.
- Test accounts and collections were created only in the isolated local database. No production records, passwords, rates or settings were changed by the restoration.
