import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // PGlite loads its WASM and data files from disk at runtime, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Spotify and Luma moved into Profile → Connected apps. Old links (and their ?spotify= /
  // ?luma= notices, since redirects keep the query string) land there.
  async redirects() {
    return [
      { source: "/music", destination: "/profile", permanent: false },
      { source: "/luma", destination: "/profile", permanent: false },
    ];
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
