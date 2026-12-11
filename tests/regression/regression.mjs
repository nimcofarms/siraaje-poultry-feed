// Regression suite for siraaje-poultry-feed.
// Usage: node tests/regression/regression.mjs <baseUrl> <label>
// Requires the test users from tests/regression/seed.cjs and, for uploads, a test file store
// (locally: tests/regression/mock-blob.cjs with VERCEL_BLOB_API_URL=http://127.0.0.1:4599).
// Never run it against production: it creates and deletes records and files.
import fs from "node:fs";
const BASE = process.argv[2];
const LABEL = process.argv[3] || "run";

// ---------- target safety guard (runs before any request) ----------
{
  let u;
  try { u = new URL(BASE); } catch { console.error("usage: node regression.mjs <baseUrl> <label>"); process.exit(1); }
  const h = u.hostname.toLowerCase();
  const local = h === "127.0.0.1" || h === "localhost";
  const forbidden = /(^|\.)siraajepoultryfeed\.com$/.test(h) || h.endsWith(".vercel.app");
  const stagingWorker = h.endsWith(".workers.dev") && h.includes("staging");
  if (forbidden) { console.error(`REFUSING: ${h} is a production/Vercel host. This suite writes data.`); process.exit(1); }
  if (!local && !(stagingWorker && process.env.REGRESSION_ALLOW_REMOTE === "staging")) {
    console.error(`REFUSING: ${h} is not local. Only a *staging*.workers.dev host with REGRESSION_ALLOW_REMOTE=staging is allowed.`);
    process.exit(1);
  }
}
const PW = "Test-Passw0rd!";
const results = [];
const today = new Date().toISOString().slice(0, 10);

function rec(name, ok, detail) {
  results.push({ name, ok, ...detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
}
async function req(path, { method = "GET", cookie, json, form, headers = {} } = {}) {
  const h = { ...headers };
  // Staging behind Cloudflare Access: pass a service token via environment variables only.
  if (process.env.CF_ACCESS_CLIENT_ID) {
    h["cf-access-client-id"] = process.env.CF_ACCESS_CLIENT_ID;
    h["cf-access-client-secret"] = process.env.CF_ACCESS_CLIENT_SECRET || "";
  }
  if (cookie) h.cookie = cookie;
  let body;
  if (json !== undefined) { h["content-type"] = "application/json"; body = JSON.stringify(json); }
  if (form) body = form;
  if (method !== "GET") h.origin = BASE;
  const t0 = performance.now();
  const r = await fetch(BASE + path, { method, headers: h, body, redirect: "manual" });
  const buf = Buffer.from(await r.arrayBuffer());
  let data = null;
  if ((r.headers.get("content-type") || "").includes("json")) { try { data = JSON.parse(buf.toString()); } catch {} }
  return { status: r.status, headers: r.headers, data, text: buf.toString("utf8"), size: buf.length, ms: Math.round(performance.now() - t0) };
}
async function login(email, password = PW) {
  const r = await req("/api/login", { method: "POST", json: { email, password } });
  const sc = r.headers.get("set-cookie") || "";
  const m = sc.match(/siraaje_session=([^;]*)/);
  return { r, sc, cookie: m ? `siraaje_session=${m[1]}` : null };
}

// ---------- public / static / SEO ----------
{
  const r = await req("/");
  const title = (r.text.match(/<title>([^<]*)<\/title>/) || [])[1];
  const desc = (r.text.match(/<meta name="description" content="([^"]*)"/) || [])[1];
  const lang = (r.text.match(/<html[^>]*lang="([^"]*)"/) || [])[1];
  rec("GET / renders", r.status === 200, { status: r.status, title, desc, lang });
  const css = (r.text.match(/\/_next\/static\/[^"]+\.css/) || [])[0];
  if (css) { const c = await req(css); rec("static CSS asset served + immutable cache", c.status === 200, { status: c.status, cacheControl: c.headers.get("cache-control") }); }
}
for (const p of ["/dashboard", "/dashboard/eggs", "/dashboard/documents"]) { const r = await req(p); rec(`GET ${p}`, r.status === 200, { status: r.status }); }
for (const p of ["/robots.txt", "/sitemap.xml", "/does-not-exist"]) { const r = await req(p); rec(`GET ${p} (status recorded)`, true, { status: r.status }); }
{ const r = await req("/favicon.ico"); rec("favicon", r.status === 200, { status: r.status, type: r.headers.get("content-type") }); }
{ const r = await req("/siraaje-logo.png"); rec("logo original asset", r.status === 200, { status: r.status, bytes: r.size }); }
{ const r = await req("/_next/image?url=%2Fsiraaje-logo.png&w=256&q=75", { headers: { accept: "image/avif,image/webp,*/*" } });
  rec("next/image optimization", r.status === 200 && r.size < 1306456, { status: r.status, type: r.headers.get("content-type"), bytes: r.size }); }
{ const r = await req("/");
  rec("security-relevant response headers (recorded)", true, { xPoweredBy: r.headers.get("x-powered-by"), cacheControl: r.headers.get("cache-control") }); }

// ---------- authentication ----------
{ const r = await req("/api/me"); rec("GET /api/me unauthenticated -> 401", r.status === 401, { status: r.status }); }
{ const r = await req("/api/login", { method: "POST", json: {} }); rec("login missing fields -> 400", r.status === 400, { status: r.status }); }
{ const { r } = await login("owner@test.local", "wrong"); rec("login wrong password -> 401", r.status === 401, { status: r.status }); }
{ const { r } = await login("nobody@test.local"); rec("login unknown user -> 401", r.status === 401, { status: r.status }); }
const owner = await login("owner@test.local");
if (owner.r.status !== 200) {
  // The seeded test owner does not exist here: this is not a seeded test database. Stop before any write.
  console.error("ABORTING: test owner login failed; target is not a seeded test environment. No data was changed.");
  process.exit(1);
}
{
  const flags = owner.sc.split(";").map((s) => s.trim().split("=")[0].toLowerCase()).filter((k) => k !== "siraaje_session").sort();
  const maxAge = (owner.sc.match(/Max-Age=(\d+)/i) || [])[1];
  const sameSite = (owner.sc.match(/SameSite=(\w+)/i) || [])[1];
  rec("owner login -> 200 + session cookie (HttpOnly, Secure, SameSite=Lax, 7 days)", owner.r.status === 200 && !!owner.cookie && flags.includes("httponly") && flags.includes("secure") && /^lax$/i.test(sameSite || "") && maxAge === "604800", { status: owner.r.status, cookieFlags: flags, maxAge, sameSite });
}
{ const r = await req("/api/me", { cookie: owner.cookie }); rec("owner /api/me", r.status === 200 && r.data?.user?.role === "OWNER" && r.data.user.isOwner === true, { status: r.status, role: r.data?.user?.role, isOwner: r.data?.user?.isOwner }); }
{ const bad = owner.cookie.slice(0, -4) + "AAAA"; const r = await req("/api/me", { cookie: bad }); rec("tampered JWT rejected -> 401", r.status === 401, { status: r.status }); }
{ const forged = "siraaje_session=eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJ1c2VySWQiOiJ1X293bmVyIn0."; const r = await req("/api/me", { cookie: forged }); rec("alg=none JWT rejected -> 401", r.status === 401, { status: r.status }); }
const worker = await login("worker@test.local");
const noperm = await login("noperm@test.local");
{ const r = await req("/api/me", { cookie: worker.cookie }); rec("worker /api/me permissions", r.status === 200 && r.data?.user?.permissions?.eggsAdd === true && r.data.user.permissions.expensesAdd === false, { status: r.status, isOwner: r.data?.user?.isOwner }); }

// ---------- authorization ----------
const authz = [
  ["worker GET /api/users -> 403", "/api/users", "GET", worker, 403],
  ["owner GET /api/users -> 200", "/api/users", "GET", owner, 200],
  ["worker GET /api/expenses (expensesView) -> 200", "/api/expenses", "GET", worker, 200],
  ["noperm GET /api/egg-sales -> 403", "/api/egg-sales", "GET", noperm, 403],
  ["noperm GET /api/expenses -> 403", "/api/expenses", "GET", noperm, 403],
  ["worker GET /api/documents -> 403", "/api/documents", "GET", worker, 403],
  ["owner GET /api/documents -> 200", "/api/documents", "GET", owner, 200],
  ["owner GET /api/accounts/monthly -> 200", "/api/accounts/monthly?month=" + today.slice(0, 7), "GET", owner, 200],
  ["noperm GET /api/accounts/monthly -> 403", "/api/accounts/monthly?month=" + today.slice(0, 7), "GET", noperm, 403],
  ["unauth GET /api/feeds -> 401", "/api/feeds", "GET", { cookie: null }, 401],
];
for (const [name, path, method, who, want] of authz) { const r = await req(path, { method, cookie: who.cookie }); rec(name, r.status === want, { status: r.status }); }
{ const r = await req("/api/expenses", { method: "POST", cookie: worker.cookie, json: { name: "x", category: "Feed", date: today, amount: 1 } }); rec("worker POST /api/expenses (no expensesAdd) -> 403", r.status === 403, { status: r.status }); }

// ---------- CRUD ----------
{
  const r = await req("/api/expenses", { method: "POST", cookie: owner.cookie, json: { name: "Regression expense", category: "Feed", date: today, amount: 250, currency: "ETB" } });
  rec("owner POST /api/expenses", r.status >= 200 && r.status < 300, { status: r.status });
  const g = await req("/api/expenses", { cookie: owner.cookie });
  const list = g.data?.expenses || g.data || [];
  const row = Array.isArray(list) ? list.find((e) => e.name === "Regression expense") : null;
  rec("expense persisted with audit user", !!row && row.createdBy?.name === "Test Owner", { status: g.status, found: !!row, createdBy: row?.createdBy?.name });
}
{
  const r = await req("/api/egg-sales", { method: "POST", cookie: worker.cookie, json: { date: today, location: "Farm A", customerType: "Dukaan", companyName: "Test Buyer", quantity: 30, price: 10 } });
  rec("worker POST /api/egg-sales (eggsAdd)", r.status >= 200 && r.status < 300, { status: r.status, error: r.data?.error });
}
{
  const c = await req("/api/feed-production", { method: "POST", cookie: owner.cookie, json: { date: today, location: "Mill 1", items: [{ feedType: "Layer", bagSizeKg: 50, quantity: 4 }] } });
  const id = c.data?.batch?.id || c.data?.id || c.data?.productionBatch?.id;
  rec("feed-production create", c.status >= 200 && c.status < 300 && !!id, { status: c.status, hasId: !!id });
  const u = await req("/api/feed-production", { method: "PUT", cookie: owner.cookie, json: { id, date: today, location: "Mill 2", items: [{ feedType: "Grower", bagSizeKg: 25, quantity: 2 }, { feedType: "Layer", bagSizeKg: 50, quantity: 1 }] } });
  const items = (u.data?.batch || u.data?.productionBatch || u.data)?.items;
  rec("feed-production update ($transaction)", u.status === 200 && Array.isArray(items) && items.length === 2, { status: u.status, items: items?.length, error: u.data?.error });
  const d = await req(`/api/feed-production?id=${encodeURIComponent(id)}`, { method: "DELETE", cookie: owner.cookie, json: { id } });
  rec("feed-production delete", d.status >= 200 && d.status < 300, { status: d.status });
}
{ const r = await req("/api/messages", { cookie: worker.cookie }); rec("worker GET /api/messages", r.status === 200 && JSON.stringify(r.data).includes("hello worker"), { status: r.status }); }
{
  const email = `new.${LABEL}@test.local`;
  const r = await req("/api/users", { method: "POST", cookie: owner.cookie, json: { name: "New Worker", email, password: "N3w-Passw0rd!", role: "WORKER", permissions: { dashboardView: true, eggsView: true } } });
  rec("owner creates user", r.status >= 200 && r.status < 300, { status: r.status, error: r.data?.error });
  const l = await login(email, "N3w-Passw0rd!");
  rec("new user can log in (bcrypt hash written + verified)", l.r.status === 200, { status: l.r.status });
}

// ---------- file storage (mock Vercel Blob) ----------
{
  const fd = new FormData();
  fd.append("title", "Regression file"); fd.append("category", "Test"); fd.append("assignedToId", "u_worker");
  fd.append("file", new Blob(["%PDF-1.4 regression"], { type: "application/pdf" }), "reg.pdf");
  const r = await req("/api/worker-files", { method: "POST", cookie: owner.cookie, form: fd });
  rec("owner uploads worker file (blob put)", r.status >= 200 && r.status < 300, { status: r.status, error: r.data?.error });
  const w = await req("/api/worker-files", { cookie: worker.cookie });
  const files = Array.isArray(w.data) ? w.data : (w.data?.files || w.data?.workerFiles || []);
  const f = Array.isArray(files) ? files.find((x) => x.title === "Regression file") : null;
  rec("assigned worker sees file", w.status === 200 && !!f, { status: w.status, found: !!f });
  if (f) {
    const other = await req("/api/worker-files", { cookie: noperm.cookie });
    const otherFiles = Array.isArray(other.data) ? other.data : (other.data?.files || other.data?.workerFiles || []);
    rec("other worker does not see the file in their list", !(Array.isArray(otherFiles) && otherFiles.some((x) => x.id === f.id)), { status: other.status });
    const o = await req(`/api/worker-files/${encodeURIComponent(f.id)}/file`, { cookie: noperm.cookie });
    rec("other worker downloading the file -> 403", o.status === 403, { status: o.status });
    const anon = await req(`/api/worker-files/${encodeURIComponent(f.id)}/file`);
    rec("anonymous download of worker file -> 401", anon.status === 401, { status: anon.status });
    const mine = await req(`/api/worker-files/${encodeURIComponent(f.id)}/file`, { cookie: worker.cookie });
    rec("assigned worker passes authorization for own file (reaches blob get(); no real store)", mine.status !== 401 && mine.status !== 403, { status: mine.status });
  }
  if (f) { const d = await req(`/api/worker-files?id=${encodeURIComponent(f.id)}`, { method: "DELETE", cookie: owner.cookie, json: { id: f.id } }); rec("owner deletes worker file (blob del)", d.status >= 200 && d.status < 300, { status: d.status, error: d.data?.error }); }
}
{
  const fd = new FormData();
  fd.append("code", `permit-${LABEL}`); fd.append("name", "Permit"); fd.append("category", "Legal");
  fd.append("file", new Blob(["%PDF-1.4 permit"], { type: "application/pdf" }), "permit.pdf");
  const r = await req("/api/documents", { method: "POST", cookie: owner.cookie, form: fd });
  rec("owner uploads company document (blob put)", r.status >= 200 && r.status < 300, { status: r.status, error: r.data?.error });
}
{ const r = await req("/api/documents/license/file", { cookie: worker.cookie }); rec("worker document download -> 403", r.status === 403, { status: r.status }); }
{ const r = await req("/api/documents/license/file", { cookie: owner.cookie }); rec("owner document download reaches blob get() (no real store: status recorded)", true, { status: r.status, error: r.data?.error }); }

// ---------- concurrency (per-request DB client) ----------
{
  const rs = await Promise.all(Array.from({ length: 20 }, () => req("/api/me", { cookie: owner.cookie })));
  rec("20 parallel authenticated DB requests", rs.every((r) => r.status === 200), { statuses: [...new Set(rs.map((r) => r.status))] });
  const seq = [];
  for (let i = 0; i < 25; i++) seq.push((await req(i % 2 ? "/api/expenses" : "/api/egg-sales", { cookie: owner.cookie })).status);
  rec("25 sequential DB requests", seq.every((s) => s === 200), { statuses: [...new Set(seq)] });
}

// ---------- request isolation between different users ----------
{
  const who = [owner, worker, noperm];
  const want = ["owner@test.local", "worker@test.local", "noperm@test.local"];
  const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => req("/api/me", { cookie: who[i % 3].cookie }).then((r) => ({ i, r }))));
  const wrong = rs.filter(({ i, r }) => r.data?.user?.email !== want[i % 3]);
  rec("30 interleaved requests from 3 users each get their own identity", wrong.length === 0, { mismatches: wrong.length });
  const lists = await Promise.all(Array.from({ length: 12 }, (_, i) => req("/api/worker-files", { cookie: (i % 2 ? worker : owner).cookie }).then((r) => ({ i, r }))));
  rec("parallel owner/worker data requests keep their own authorization", lists.every(({ r }) => r.status === 200), { statuses: [...new Set(lists.map(({ r }) => r.status))] });
}

// ---------- no shared/public caching of authenticated or private responses ----------
{
  const probes = [
    ["/api/me", owner.cookie], ["/api/users", owner.cookie], ["/api/expenses", worker.cookie],
    ["/api/worker-files", worker.cookie], ["/api/messages", worker.cookie], ["/api/accounts/monthly?month=" + today.slice(0, 7), owner.cookie],
  ];
  const seen = [];
  for (const [p, c] of probes) {
    const r = await req(p, { cookie: c });
    const cc = r.headers.get("cache-control") || "";
    seen.push({ p, cc: cc || "(none)", age: r.headers.get("age"), cfCache: r.headers.get("cf-cache-status") });
  }
  const bad = seen.filter((s) => /public|s-maxage/i.test(s.cc) || s.age);
  rec("authenticated API responses are not publicly cacheable", bad.length === 0, { headers: seen.map((s) => `${s.p}: ${s.cc}`) });
  const a = await req("/api/me", { cookie: worker.cookie });
  const b = await req("/api/me", { cookie: owner.cookie });
  rec("same URL, different users -> different bodies (no response reuse)", a.data?.user?.email === "worker@test.local" && b.data?.user?.email === "owner@test.local", {});
  const anon = await req("/api/me");
  rec("unauthenticated request after authenticated ones still 401", anon.status === 401, { status: anon.status });
}

// ---------- logout ----------
{ const r = await req("/api/logout", { method: "POST", cookie: owner.cookie }); const sc = r.headers.get("set-cookie") || ""; rec("logout clears cookie", r.status === 200 && /Max-Age=0/i.test(sc), { status: r.status }); }

const pass = results.filter((r) => r.ok).length;
console.log(`\n${LABEL}: ${pass}/${results.length} passed`);
fs.writeFileSync(new URL(`./results-${LABEL}.json`, import.meta.url), JSON.stringify(results, null, 1));
process.exit(pass === results.length ? 0 : 1);
