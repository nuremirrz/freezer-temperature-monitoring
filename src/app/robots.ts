import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { MARKETING_HOST, requestHost } from "@/lib/hosts";

/**
 * robots.txt has to differ by host, because one service answers both: the landing wants
 * to be found, the monitoring app does not. Reading the host is the whole point of
 * generating this rather than shipping a file -- a file baked at build time could only
 * ever be right for one of the two names.
 *
 * Leaving it out was not neutral. With nothing of ours at /robots.txt, Cloudflare answers
 * it, and what it serves is its Content Signals preamble and nothing else: no User-agent,
 * no Disallow, identical on both hosts. A crawler reads that as "help yourself", sign-in
 * page included.
 *
 * This only asks a crawler not to fetch. What keeps a page out of the index even when it
 * is linked from somewhere else is the X-Robots-Tag header, set for the same hosts in
 * next.config.ts; the two belong together.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = requestHost(await headers());
  // The app's routes answer on the marketing host too where the proxy does not claim
  // them -- /api/health is the one that does -- so the landing's own rule still keeps
  // crawlers out of /api. Nothing links there, but "crawl everything" should not be
  // the thing standing between a crawler and the service's innards.
  return MARKETING_HOST.test(host)
    ? { rules: { userAgent: "*", allow: "/", disallow: "/api/" } }
    : { rules: { userAgent: "*", disallow: "/" } };
}
