# Regression tests (security-update verification)

Copied from the `cloudflare-migration` branch. They create, change and delete data, so they only
run against a throwaway test database (see `guard.cjs`) and the local mock file store.
CI: `.github/workflows/security-verify.yml` (Linux, PostgreSQL 17 service, no secrets).
This commit is verification-only; the release itself is the previous commit (package.json/lockfile).
