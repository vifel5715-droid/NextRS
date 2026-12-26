import type { NextConfig } from "next";
import legacyRoutes from "./src/constants/legacy-routes.json";
import { SYSTEM_TIME_ZONE } from "./src/lib/utils/timezone";

// Pages get a per-request nonce Content-Security-Policy from proxy.ts. API
// routes only ever return JSON, PDFs, or an event stream — nothing that
// should execute — so they get a deny-everything policy instead.
const apiContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";

// Official system time zone: Philippine Standard Time. Pins the Node
// process zone so any Date logic on the server agrees with PHT; all
// user-facing dates also go through src/lib/utils/timezone.ts explicitly.
process.env.TZ = SYSTEM_TIME_ZONE;

const nextConfig: NextConfig = {
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  agentRules: false,
  // Dev only: lets the HMR WebSocket (and other /_next dev endpoints) accept
  // requests whose Origin is this machine's LAN address. Without it Next.js
  // rejects the upgrade with a bare "Unauthorized" instead of HTTP 101.
  allowedDevOrigins: ["192.168.0.224"],
  experimental: {
    serverActions: {
      bodySizeLimit: "12mb",
    },
    // App route segments render nothing (the (dashboard)/(auth) layouts' client shell
    // draws every screen and fetches its own data through authorized Server
    // Actions), so a visited route's payload is safe to reuse: going back to
    // a page within 5 minutes needs no server round trip at all.
    staleTimes: {
      dynamic: 300,
    },
  },
  // URLs from before the App Router restructure keep working (bookmarks,
  // links in old emails). Temporary (307) until the new paths are settled.
  async redirects() {
    return Object.entries(legacyRoutes).map(([source, destination]) => ({
      source,
      destination,
      permanent: false,
    }));
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ]
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "Content-Security-Policy", value: apiContentSecurityPolicy },
        ]
      },
      {
        // The deny-all policy would stop Chrome's built-in PDF viewer from
        // rendering an attachment opened inline. Next.js applies the last
        // matching rule for a header, so attachment responses get a
        // locked-down policy that still allows the viewer.
        source: "/api/:type(item-request|reimbursement-request)/:id/attachment",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'" },
        ]
      }
    ];
  }
};

export default nextConfig;
