import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite ships a WASM build of Postgres that must be loaded from node_modules at runtime.
  serverExternalPackages: ["@electric-sql/pglite"],
  // The SQL migrations are read from disk at runtime; make sure hosts (Vercel, Netlify)
  // copy them into every server function.
  outputFileTracingIncludes: {
    "/**": ["./supabase/**/*.sql"],
  },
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
