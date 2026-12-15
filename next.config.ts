import type { NextConfig } from "next";
import { MARKETING_HOST_PATTERN } from "./src/lib/hosts";

// One Render service answers both names, so the host decides what a request gets:
// qimby.ai is the marketing site, app.qimby.ai (and the old onrender address) is
// the monitoring app. Matched as a regex, so the bare name and www both count.
const MARKETING_HOST = { type: "host", value: MARKETING_HOST_PATTERN } as const;

const nextConfig: NextConfig = {
  // The dev overlay badge sits on top of the mobile bottom bar
  devIndicators: false,
  // Native-ish server deps should not be bundled by Turbopack
  serverExternalPackages: ["pg", "@prisma/adapter-pg"],
  // Only the marketing host belongs in a search index; every other name this service
  // answers to is the monitoring app, and a sign-in page in Google helps nobody. This
  // is the half that actually keeps a page out of the index, including one a crawler
  // reached by a link rather than by listing the site; /robots.txt, which only asks a
  // crawler not to fetch, is generated per host in src/app/robots.ts. Header rules are
  // checked before the filesystem, so it lands on whatever answers -- a page, a route,
  // or a file out of public/.
  async headers() {
    return [
      {
        source: "/:path*",
        missing: [MARKETING_HOST],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  // The marketing pages are plain static HTML in public/landing and link to each
  // other relatively (pricing.html, img/…). A rewrite would keep the browser on
  // /landing, where those relative paths resolve against the site root and every
  // image 404s — so send the short URL to the real file instead, and let the
  // relative links resolve against /landing/ as the pages expect. 307, not 308:
  // nothing here is settled enough to be cached in browsers forever.
  async redirects() {
    return [
      { source: "/landing", destination: "/landing/index.html", permanent: false },
    ];
  },
  // On the marketing host the landing folder *is* the site, so its pages' relative
  // links (pricing.html, img/hero.jpg) have to resolve at the root. This runs after
  // the filesystem, so real files still win and /_next assets keep loading; only
  // paths nothing else answers fall through to the landing. The root is not here:
  // src/proxy.ts matches "/" and runs first, so it rewrites that one itself.
  async rewrites() {
    return {
      afterFiles: [
        { source: "/:path*", has: [MARKETING_HOST], destination: "/landing/:path*" },
      ],
    };
  },
};

export default nextConfig;
