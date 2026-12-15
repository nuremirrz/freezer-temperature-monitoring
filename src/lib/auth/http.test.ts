import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { clientIp, limited } from "./http";

const req = (headers: Record<string, string>) =>
  new NextRequest("https://app.qimby.ai/api/auth/login", { method: "POST", headers });

describe("clientIp", () => {
  it("prefers the address Cloudflare reports over one the caller wrote", () => {
    const ip = clientIp(req({ "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1" }));
    expect(ip).toBe("203.0.113.9");
  });

  it("falls back to the first forwarded-for entry when no edge saw the request", () => {
    expect(clientIp(req({ "x-forwarded-for": "198.51.100.1, 10.0.0.2" }))).toBe("198.51.100.1");
  });

  it("falls back to x-real-ip, and to nothing at all", () => {
    expect(clientIp(req({ "x-real-ip": "198.51.100.3" }))).toBe("198.51.100.3");
    expect(clientIp(req({}))).toBeNull();
  });
});

describe("limited", () => {
  /**
   * The bug this guards: reading x-forwarded-for first handed out a new bucket per
   * request, so rotating the header walked straight past the limit.
   */
  it("holds one bucket while the caller rotates forwarded-for", () => {
    const bucket = `t:${Math.random()}`;
    const attempt = (n: number) =>
      limited(
        req({ "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": `198.51.100.${n}` }),
        bucket,
        3,
        60_000,
      );
    expect(attempt(1)).toBeNull();
    expect(attempt(2)).toBeNull();
    expect(attempt(3)).toBeNull();
    expect(attempt(4)?.status).toBe(429);
  });

  it("still gives callers the edge reports as different a bucket each", () => {
    const bucket = `t:${Math.random()}`;
    const from = (ip: string) => limited(req({ "cf-connecting-ip": ip }), bucket, 1, 60_000);
    expect(from("203.0.113.1")).toBeNull();
    expect(from("203.0.113.1")?.status).toBe(429);
    expect(from("203.0.113.2")).toBeNull();
  });
});
