# Deployment and handover

1. Keep the SQL data migration and initial credentials outside this public repository.
2. Apply schema migrations to an empty D1 database.
3. Import the private migration once. Never re-import it into a database with live collections.
4. Deploy the Worker and verify login, reports, balances, assigned modules, and branding.
5. Change each temporary password at first login.
6. Use the online system as the collection source after cutover. Local XAMPP does not synchronize.
7. Configure GitHub integration in the Cloudflare dashboard if automated deployments are wanted.
8. Monitor free plan quotas and make regular exports. D1 Time Travel retention depends on the plan.

A build does not require private customer data. Do not put SQL data, initial passwords, .dev.vars, Cloudflare tokens, or database exports in GitHub.

For a fresh installation with no migration, create the first admin using scripts/bootstrap-admin.mjs. It writes a private SQL file containing a salted password hash, not a plaintext password. Apply it to your chosen D1 database with wrangler d1 execute DB --remote --file=<private-file>. Remove the local temporary SQL after importing and keep the password privately.
