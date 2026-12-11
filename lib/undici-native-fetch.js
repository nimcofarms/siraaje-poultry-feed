// Cloudflare Workers cannot run the npm `undici` HTTP client: it compiles WebAssembly at
// runtime, which Workers forbid ("Wasm code generation disallowed by embedder").
// @vercel/blob only imports `fetch` from undici, so we give it the runtime's built-in fetch,
// the same approach as the package's own shim (node_modules/@vercel/blob/dist/undici-browser.js).
// Node.js 18+ (next start / Vercel) and Workers both provide a global fetch.
// Wired up through `turbopack.resolveAlias` in next.config.ts.
export const fetch = (...args) => globalThis.fetch(...args);
