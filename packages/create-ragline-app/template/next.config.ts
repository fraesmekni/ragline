import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Ragline loads its optional drivers (pg, mongodb, unpdf) only when used:
  // let Node load these packages as they are instead of bundling them.
  serverExternalPackages: ["@faresmekni/ragline", "unpdf", "pg", "mongodb"],
  poweredByHeader: false,
  // Lets the dev server work at http://127.0.0.1:3000 too, not only localhost.
  allowedDevOrigins: ["127.0.0.1"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // HTTPS only, once a browser has seen the site over HTTPS (ignored on localhost).
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
