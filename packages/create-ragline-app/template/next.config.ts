import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Ragline loads its optional drivers (pg, mongodb, unpdf) only when used:
  // let Node load these packages as they are instead of bundling them.
  serverExternalPackages: ["@faresmekni/ragline", "unpdf", "pg", "mongodb"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default nextConfig;
