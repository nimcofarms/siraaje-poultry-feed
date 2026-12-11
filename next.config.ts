import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      // @vercel/blob imports `fetch` from the npm `undici` package, which cannot run on
      // Cloudflare Workers. Use the runtime's built-in fetch instead (see the file below).
      undici: "./lib/undici-native-fetch.js",
    },
  },
};

export default nextConfig;
