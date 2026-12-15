/**
 * One Render service answers both names, so several places have to tell them apart:
 * src/proxy.ts decides what a request gets, src/app/robots.ts decides who may crawl it,
 * and next.config.ts routes and sets headers by it. The pattern lives here so those
 * cannot drift apart. The config needs the string: a host match is written as data
 * there, not as a regular expression.
 */
export const MARKETING_HOST_PATTERN = "(www\\.)?qimby\\.ai";

/** The marketing site; every other name this service answers to is the monitoring app. */
export const MARKETING_HOST = new RegExp(`^${MARKETING_HOST_PATTERN}$`, "i");

/** The host of a request, without the port a dev server adds. */
export function requestHost(headers: { get(name: string): string | null }): string {
  return headers.get("host")?.split(":")[0] ?? "";
}
