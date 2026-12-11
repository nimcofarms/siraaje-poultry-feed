// OpenNext configuration for Cloudflare Workers.
// The site has no ISR/revalidation (all pages are static, all API routes are dynamic),
// so the read-only Static Assets incremental cache is enough: no R2, queue or tag cache needed.
// See https://opennext.js.org/cloudflare/caching
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
