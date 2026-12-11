// Safety guard for test scripts that WRITE to a database (seed.cjs, db-checks.mjs).
// All of these must hold, otherwise the script exits before touching anything:
//  1. TEST_DB_CONFIRM is exactly "RESET-TEST-DATABASE" (explicit intent, never set by the app).
//  2. The host is localhost/127.0.0.1, or exactly equals SEED_ALLOWED_HOST (the staging test DB).
//  3. The database name contains "test" or "staging" as a separate word (e.g. siraaje_test,
//     siraaje_staging). Production databases (e.g. "neondb") are refused.
//  4. The connected database holds no non-test users: every existing "User" e-mail must end
//     in "@test.local". A database with real accounts is refused even if 1-3 pass.
const { Client } = require("pg");

const CONFIRM = "RESET-TEST-DATABASE";

function refuse(reason) {
  console.error(`REFUSING to write to this database: ${reason}`);
  process.exit(1);
}

async function assertTestDatabase(url = process.env.DATABASE_URL || "") {
  if (process.env.TEST_DB_CONFIRM !== CONFIRM) {
    refuse(`set TEST_DB_CONFIRM=${CONFIRM} to confirm this is a disposable test database`);
  }
  let parsed;
  try { parsed = new URL(url); } catch { refuse("DATABASE_URL is missing or invalid"); }
  const host = parsed.hostname;
  const allowedHosts = ["localhost", "127.0.0.1", (process.env.SEED_ALLOWED_HOST || "").trim()].filter(Boolean);
  if (!allowedHosts.includes(host)) refuse(`host "${host}" is not local and not the explicitly allowed test host`);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!/(^|[_-])(test|staging)([_-]|$)/i.test(dbName)) refuse(`database name "${dbName}" does not contain "test" or "staging"`);

  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const t = await c.query(`SELECT to_regclass('"User"') AS t`);
    if (t.rows[0].t) {
      const r = await c.query(`SELECT count(*)::int AS n FROM "User" WHERE email NOT LIKE '%@test.local'`);
      if (r.rows[0].n > 0) refuse(`database contains ${r.rows[0].n} non-test user account(s); it may hold real data`);
    }
  } finally {
    await c.end();
  }
  return { host, dbName };
}

module.exports = { assertTestDatabase, CONFIRM };
