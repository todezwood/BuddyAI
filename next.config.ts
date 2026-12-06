import type { NextConfig } from "next";

// Sent with every response in production. No Content-Security-Policy yet: Next's inline scripts
// and the remote images (Google avatars, event covers) need a nonce-based policy to go with it.
// Framing is only blocked in production, because Replit's workspace previews the dev server in
// an iframe. Permissions-Policy keeps the microphone for voice chat on this origin only.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=()" },
  ...(process.env.NODE_ENV === "production"
    ? [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ]
    : []),
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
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
