// Seeds an ISOLATED TEST database with known test users and data. It TRUNCATES tables.
// Usage: TEST_DB_CONFIRM=RESET-TEST-DATABASE DATABASE_URL=... node tests/regression/seed.cjs
// Refuses to run unless every rule in ./guard.cjs passes (explicit confirmation, local or
// explicitly allowed host, database named *test*/*staging*, and no non-test user accounts).
const { Client } = require("pg");
const bcrypt = require("bcryptjs");
const { assertTestDatabase } = require("./guard.cjs");
const url = process.env.DATABASE_URL || "";

(async () => {
  await assertTestDatabase(url);
  const c = new Client({ connectionString: url });
  await c.connect();
  const hash = await bcrypt.hash("Test-Passw0rd!", 10);
  await c.query('TRUNCATE "User" CASCADE');
  await c.query('TRUNCATE "CompanyDocument" CASCADE');
  for (const [id, name, email, role] of [
    ["u_owner", "Test Owner", "owner@test.local", "OWNER"],
    ["u_worker", "Test Worker", "worker@test.local", "WORKER"],
    ["u_noperm", "No Perm Worker", "noperm@test.local", "WORKER"],
  ]) {
    await c.query('INSERT INTO "User"(id,name,email,password,role,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,now(),now())', [id, name, email, hash, role]);
  }
  // WORKER may view the dashboard, view/add eggs and view expenses only.
  await c.query(`INSERT INTO "UserPermission"(id,"userId","dashboardView","eggsView","eggsAdd","expensesView","createdAt","updatedAt") VALUES('p_worker','u_worker',true,true,true,true,now(),now())`);
  await c.query(`INSERT INTO "Expense"(id,category,name,date,amount,currency,"createdById","updatedById","createdAt","updatedAt") VALUES('e1','Feed','Seed expense',now(),1500,'ETB','u_owner','u_owner',now(),now())`);
  await c.query(`INSERT INTO "Message"(id,message,"senderId","receiverId","createdAt") VALUES('m1','hello worker','u_owner','u_worker',now())`);
  await c.query(`INSERT INTO "CompanyDocument"(id,code,name,category,"fileName","fileUrl","blobPathname","uploadedAt","updatedAt") VALUES('d1','license','Business License','Legal','license.pdf','https://localtest.private.blob.vercel-storage.com/documents/license.pdf','documents/license.pdf',now(),now())`);
  const r = await c.query('SELECT role, count(*)::int AS n FROM "User" GROUP BY role ORDER BY role');
  console.log("seeded test users:", JSON.stringify(r.rows));
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
