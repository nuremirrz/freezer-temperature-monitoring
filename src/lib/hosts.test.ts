import { describe, it, expect } from "vitest";
import { MARKETING_HOST, requestHost } from "./hosts";

const headers = (host?: string) => new Headers(host ? { host } : {});

describe("MARKETING_HOST", () => {
  it("matches the landing's two names, in any casing", () => {
    for (const host of ["qimby.ai", "www.qimby.ai", "QIMBY.AI", "WWW.Qimby.ai"]) {
      expect(MARKETING_HOST.test(host)).toBe(true);
    }
  });

  it("does not match the app, or a name that merely contains the landing's", () => {
    for (const host of [
      "app.qimby.ai",
      "qimby.onrender.com",
      "localhost",
      "notqimby.ai",
      "qimby.ai.example.com",
    ]) {
      expect(MARKETING_HOST.test(host)).toBe(false);
    }
  });
});

describe("requestHost", () => {
  it("drops the port a dev server adds", () => {
    expect(requestHost(headers("localhost:3200"))).toBe("localhost");
    expect(requestHost(headers("qimby.ai"))).toBe("qimby.ai");
  });

  it("is empty when the request carries no host", () => {
    expect(requestHost(headers())).toBe("");
    expect(MARKETING_HOST.test(requestHost(headers()))).toBe(false);
  });
});
