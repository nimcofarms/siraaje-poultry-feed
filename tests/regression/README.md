# Cloudflare migration regression tests

These tests check that the app behaves the same on Cloudflare Workers (workerd) as on Node.js.
**They create, change and delete records and files. Only run them against an isolated test
database and test file store, never production.**

| File | Purpose |
|---|---|
| `seed.cjs` | Resets and seeds a test database with 3 test users (refuses non-local hosts unless `SEED_ALLOWED_HOST` names the staging test DB) |
| `mock-blob.cjs` | Local fake of the Vercel Blob API on `127.0.0.1:4599` (uploads never leave the machine) |
| `regression.mjs` | 59 HTTP checks: pages, auth, authorization, CRUD, transactions, files, concurrency, per-user isolation, cache headers |
| `db-checks.mjs` | Transaction rollback/commit and "no leftover DB connections", using the Worker's Prisma pool settings |

## Linux (recommended; same as CI)

The workflow `.github/workflows/cloudflare-verify.yml` runs everything on `ubuntu-latest` with a
throwaway PostgreSQL 17 service. To run by hand on Linux/WSL:

```bash
npm ci
export DATABASE_URL=postgresql://siraaje_test:local_test_only@127.0.0.1:5432/siraaje_test   # a LOCAL test DB
npx prisma db push && node tests/regression/seed.cjs
npx opennextjs-cloudflare build
cat > .dev.vars <<EOF
DATABASE_URL=$DATABASE_URL
JWT_SECRET=local-test-only-$(openssl rand -hex 16)
BLOB_READ_WRITE_TOKEN=vercel_blob_rw_localtest_notarealsecret
VERCEL_BLOB_API_URL=http://127.0.0.1:4599
EOF
node tests/regression/mock-blob.cjs &
npx opennextjs-cloudflare preview --port 8787 --ip 127.0.0.1 &
node tests/regression/regression.mjs http://127.0.0.1:8787 workerd
node tests/regression/db-checks.mjs
```

To compare with Node.js, run `npm run build && npx next start -p 3100` with the same variables
exported and point `regression.mjs` at `http://127.0.0.1:3100`.

Windows note: OpenNext's build is not fully supported on Windows (symlinks). Use Linux, WSL or CI.

## Staging (Cloudflare, behind Cloudflare Access)

Only against the separate staging test database and test file store:

```bash
DATABASE_URL='<staging TEST db url>' npx prisma db push
SEED_ALLOWED_HOST='<staging test db host>' DATABASE_URL='<staging TEST db url>' node tests/regression/seed.cjs
CF_ACCESS_CLIENT_ID=... CF_ACCESS_CLIENT_SECRET=... node tests/regression/regression.mjs https://siraaje-poultry-feed-staging.<subdomain>.workers.dev staging
```
