import type { NextConfig } from "next";
import { SECURITY_HEADERS } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  // PGlite ships a WASM build of Postgres that must be loaded from node_modules at runtime.
  serverExternalPackages: ["@electric-sql/pglite"],
  // The SQL migrations are read from disk at runtime; make sure hosts (Vercel, Netlify)
  // copy them into every server function.
  outputFileTracingIncludes: {
    "/**": ["./supabase/**/*.sql"],
  },
  // Every response, API routes included, gets these. Pages also get a Content Security Policy
  // with a fresh nonce from src/proxy.ts.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({ key, value })),
      },
    ];
  },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
