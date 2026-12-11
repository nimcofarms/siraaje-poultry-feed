// Database-level checks with the SAME Prisma adapter settings the Worker uses
// (PrismaPg max 5, maxUses 1), against an isolated test database.
// Usage: TEST_DB_CONFIRM=RESET-TEST-DATABASE DATABASE_URL=... node tests/regression/db-checks.mjs [--connections-only]
// 1) An interactive $transaction that throws is fully rolled back.
// 2) A transaction that succeeds is committed.
// 3) After the app has served requests, no database connections are left open
//    (checks pg_stat_activity for other sessions of the same user).
import pg from "pg";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

import { createRequire } from "node:module";
const { assertTestDatabase } = createRequire(import.meta.url)("./guard.cjs");

const url = process.env.DATABASE_URL || "";
await assertTestDatabase(url); // refuses anything that is not a disposable test database
let failures = 0;
const check = (name, ok, detail = {}) => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`); };

if (!process.argv.includes("--connections-only")) {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 5, maxUses: 1 }) });
  const batch = await prisma.productionBatch.create({
    data: { date: new Date(), location: "Rollback test", items: { create: [{ feedType: "Layer", bagSizeKg: 50, quantity: 2, totalKg: 100 }] } },
    include: { items: true },
  });
  let threw = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.productionItem.deleteMany({ where: { batchId: batch.id } });
      await tx.productionBatch.update({ where: { id: batch.id }, data: { location: "SHOULD NOT PERSIST" } });
      throw new Error("forced failure inside transaction");
    });
  } catch { threw = true; }
  const after = await prisma.productionBatch.findUnique({ where: { id: batch.id }, include: { items: true } });
  check("failed interactive transaction is rolled back", threw && after?.items.length === 1 && after.location === "Rollback test", { items: after?.items.length, location: after?.location });

  await prisma.$transaction(async (tx) => {
    await tx.productionItem.deleteMany({ where: { batchId: batch.id } });
    await tx.productionBatch.update({ where: { id: batch.id }, data: { location: "Committed", items: { create: [{ feedType: "Grower", bagSizeKg: 25, quantity: 4, totalKg: 100 }] } } });
  });
  const committed = await prisma.productionBatch.findUnique({ where: { id: batch.id }, include: { items: true } });
  check("successful interactive transaction is committed", committed?.location === "Committed" && committed.items.length === 1 && committed.items[0].feedType === "Grower", { location: committed?.location });

  // On Workers every request has its own client, so model 10 concurrent requests as 10 clients.
  // (The app runs at most one interactive transaction per request: app/api/feed-production.)
  const clients = Array.from({ length: 10 }, () => new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 5, maxUses: 1 }) }));
  const results = await Promise.all(clients.map((db, i) => db.$transaction(async (tx) => {
    const b = await tx.productionBatch.create({ data: { date: new Date(), location: `parallel-${i}` } });
    return tx.productionBatch.findUnique({ where: { id: b.id } });
  })));
  check("10 concurrent requests' transactions each see their own write", results.every((r, i) => r?.location === `parallel-${i}`));
  await Promise.all(clients.map((db) => db.$disconnect()));
  await prisma.productionBatch.deleteMany({ where: { location: { startsWith: "parallel-" } } });
  await prisma.productionBatch.delete({ where: { id: batch.id } });
  await prisma.$disconnect();
}

// Connection cleanup: wait briefly, then count other sessions of this DB user.
await new Promise((r) => setTimeout(r, 3000));
const c = new pg.Client({ connectionString: url });
await c.connect();
const { rows } = await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = current_user AND datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'");
check("no leftover database connections after requests", rows[0].n === 0, { openConnections: rows[0].n });
await c.end();

console.log(failures ? `\n${failures} DB check(s) failed` : "\nall DB checks passed");
process.exit(failures ? 1 : 0);
