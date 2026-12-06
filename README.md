# Terminal Management — Cloudflare

Cloudflare Workers + D1 version of the Terminal Management system.

Online application: https://terminal-management-cloudflare.carpioerwin909.workers.dev

Includes administrator dashboard, staff accounts, market and stall setup, unified admin parking management, separate Parking A and Parking B staff workspaces, terminal fees, market collections, bus monitoring, bus/van fees, reports, notifications, announcements, and connected settings.

## Development

Use Node.js 24 or newer.

1. Run npm ci.
2. Create a Cloudflare D1 database and set its database_id in wrangler.jsonc.
3. Run npm run db:local.
4. Bootstrap an administrator with the private setup script described below.
5. Create an ignored .dev.vars file containing APP_ENV="development".
6. Run npm run dev.

Run npm run check and npm test before deploying.

## Deployment

The Worker name is terminal-management-cloudflare. Its D1 binding is DB. Static assets are served from public/. No PHP server or running laptop is required after deployment.

Run wrangler login, npm run db:remote, then npm run deploy.

To deploy automatically from GitHub, connect this repository in Cloudflare:
Workers & Pages → terminal-management-cloudflare → Settings → Builds → Connect.
Choose the main branch, root directory /, build command npm run check, deploy command npx wrangler deploy. Authorize Cloudflare’s GitHub integration for this repository if prompted. Keep database migrations separate and reviewed.

## Online database

This deployment starts fresh: no existing staff, renters, payments, monitoring records, or personal branding are imported. A new administrator account and the two basic Parking A/B areas are initialized privately. Configure terminal fee rates, markets, stalls, and staff accounts before collecting.

## Private records and credentials

This repository contains application code and empty database schemas only. Existing user information, collection history, uploaded branding, initial passwords, Cloudflare login tokens, and SQL data exports are excluded.

The original MySQL database stays separate. The online D1 database is a migration copy; there is no automatic synchronization with XAMPP. Choose one system for live collection after checking opening balances and reports.

Initial imported accounts require password replacement on first sign-in. Account passwords in this conversion use PBKDF2 SHA-256 with a unique salt; sessions use HttpOnly, Secure, SameSite cookies, CSRF tokens, inactivity expiry, and account-version checks.

## Financial records

All currency columns are stored as integer PHP cents, including those with historical names such as total, fee, and amount_paid. See docs/currency-storage.json. API inputs are decimal strings; the server validates and computes totals and change. Financial writes use D1 batches and persistent idempotency keys. Voiding preserves the original record and reason in the audit log. Archiving hides records from admin collection lists; reports still include them.

Parking A and Parking B keep their assigned staff workflow and manual fee input. Other configured parking areas are managed through the administrator screens.

## Backups and limits

Settings provides a paged operational JSON export. It is not a transactionally consistent database snapshot and is not a one-click restore file. Use Cloudflare D1 Time Travel or wrangler d1 export for database recovery. Preserve offsite copies and test recovery before using daily collections.

Free Workers and D1 have daily request, CPU, row-read, row-write, and storage quotas. Exceeding a free quota can interrupt collections until the quota resets. Monitor Cloudflare usage; this repository does not enable paid billing.

Official documentation:
- https://developers.cloudflare.com/workers/ci-cd/builds/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/d1/reference/time-travel/
