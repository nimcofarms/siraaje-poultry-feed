import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/* =========================================================
   PRISMA DATABASE CLIENT (Cloudflare Workers compatible)

   On Cloudflare Workers a database connection cannot be
   shared between requests, so each request gets its own
   client. The client is stored against the request's
   Cloudflare context object, which is unique per request.
   See https://opennext.js.org/cloudflare/howtos/db

   Outside Workers (next dev / next start / Vercel), one
   shared client with the default pool is used, exactly as
   before the migration.

   DATABASE_URL is read when the database is first used,
   not when the file is loaded, so the build does not need
   the production database URL.
========================================================= */

const isCloudflareWorkers =
  typeof navigator !== "undefined" &&
  navigator.userAgent === "Cloudflare-Workers";

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL lama helin.");
  }

  const adapter = isCloudflareWorkers
    ? new PrismaPg({
        connectionString,
        // Workers allow 6 simultaneous outgoing connections per request.
        max: 5,
        // Close each connection after one use, so nothing outlives the request.
        maxUses: 1,
      })
    : new PrismaPg({
        connectionString,
      });

  return new PrismaClient({
    adapter,
  });
}

const requestClients = new WeakMap<object, PrismaClient>();
let sharedClient: PrismaClient | undefined;

function cloudflareRequestContext(): object | undefined {
  try {
    return getCloudflareContext();
  } catch {
    return undefined;
  }
}

export function getDb(): PrismaClient {
  const context = cloudflareRequestContext();

  if (context) {
    let client = requestClients.get(context);

    if (!client) {
      client = createClient();
      requestClients.set(context, client);
    }

    return client;
  }

  if (isCloudflareWorkers) {
    // No request context available (should not happen in route handlers).
    // Never share a client between requests on Workers: use a fresh one.
    return createClient();
  }

  sharedClient ??= createClient();
  return sharedClient;
}

// Existing code keeps using `prisma.<model>`; every access goes to the
// current request's client.
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const db = getDb();
    const value = Reflect.get(db, property, db);

    return typeof value === "function" ? value.bind(db) : value;
  },
});
