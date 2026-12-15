import { NextRequest, NextResponse } from "next/server";

const SESSION_COOKIE = "qimby_session";
/** Reachable without a session */
const AUTH_PAGES = new Set(["/login", "/forgot-password", "/reset-password"]);
/** Pointless while signed in */
const GUEST_ONLY = new Set(["/login"]);
/** The marketing site; the app answers on app.qimby.ai and on the old onrender address */
const MARKETING_HOST = /^(www\.)?qimby\.ai$/i;

/**
 * Fast cookie-presence gate. The real check (session exists, not expired) happens in the
 * (app) layout and in every protected API route — this only saves an unauthenticated
 * visitor a round-trip.
 */
export function proxy(req: NextRequest) {
  const hasCookie = Boolean(req.cookies.get(SESSION_COOKIE)?.value);
  const { pathname } = req.nextUrl;

  // On the marketing host there is no app to sign in to: every path this proxy
  // matches belongs to the landing instead. The root is the landing's own page;
  // the app's paths (/team, /login, …) resolve to files that do not exist there
  // and 404, which is what we want — the app lives on app.qimby.ai. Sign-in is
  // untouched on every other host, this returns before the gate below.
  if (MARKETING_HOST.test(req.headers.get("host")?.split(":")[0] ?? "")) {
    const file = pathname === "/" ? "/landing/index.html" : `/landing${pathname}`;
    return NextResponse.rewrite(new URL(file, req.url));
  }

  if (!hasCookie && !AUTH_PAGES.has(pathname)) {
    const login = new URL("/login", req.url);
    if (pathname !== "/") login.searchParams.set("next", pathname);
    return NextResponse.redirect(login);
  }
  if (hasCookie && GUEST_ONLY.has(pathname)) {
    return NextResponse.redirect(new URL("/locations", req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/locations/:path*",
    "/team",
    "/organization",
    "/login",
    "/forgot-password",
    "/reset-password",
  ],
};
