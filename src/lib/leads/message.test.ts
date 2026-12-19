import { describe, it, expect } from "vitest";
import { leadMessage } from "./message";
import { leadSchema } from "./validation";

describe("leadMessage", () => {
  it("reads as a sentence when almost nothing was filled in", () => {
    const text = leadMessage({ kind: "presentation", name: "Pat Lee", email: "pat@example.com" });
    expect(text).toBe("📩 Сайт: запрос презентации\nPat Lee\npat@example.com");
  });

  it("puts the facts that exist on one line and the person's own words last", () => {
    const text = leadMessage({
      kind: "pilot",
      name: "Pat Lee",
      email: "pat@example.com",
      company: "Acme Foods",
      phone: "+1 555 0100",
      role: "CEO / Owner",
      state: "CA",
      message: "Three walk-ins and four ACs.",
      page: "/pricing.html",
    });
    expect(text).toBe(
      [
        "📩 Сайт: заявка на пилот",
        "Pat Lee — Acme Foods",
        "pat@example.com · +1 555 0100",
        "роль: CEO / Owner · штат: CA",
        "страница: /pricing.html",
        "",
        "Three walk-ins and four ACs.",
      ].join("\n"),
    );
  });

  it("leaves out fields that are empty rather than printing blanks", () => {
    const text = leadMessage({
      kind: "pilot",
      name: "Pat Lee",
      email: "pat@example.com",
      company: "   ",
      phone: null,
      locations: "12",
    });
    expect(text).toBe("📩 Сайт: заявка на пилот\nPat Lee\npat@example.com\nточек: 12");
    expect(text).not.toContain("—");
  });
});

describe("leadSchema", () => {
  const base = { kind: "pilot", name: "Pat Lee", email: "pat@example.com" };

  it("needs only a name and an e-mail", () => {
    const r = leadSchema.safeParse(base);
    expect(r.success).toBe(true);
  });

  it("turns blank optional fields into nothing at all, so they are not stored as empty strings", () => {
    const r = leadSchema.safeParse({ ...base, company: "  ", message: "" });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.company).toBeUndefined();
      expect(r.data.message).toBeUndefined();
    }
  });

  it("refuses a bad e-mail and an unknown kind", () => {
    expect(leadSchema.safeParse({ ...base, email: "not-an-address" }).success).toBe(false);
    expect(leadSchema.safeParse({ ...base, kind: "something-else" }).success).toBe(false);
  });

  it("keeps the honeypot, because what to do about it is the route's decision", () => {
    const r = leadSchema.safeParse({ ...base, qb_nonce: "http://spam.example" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.qb_nonce).toBe("http://spam.example");
  });

  /**
   * The honeypot used to be called "website", which browsers and password managers fill on
   * their own. This holds the name away from anything autofill has a word for — the risk is
   * not a bot getting through, it is a person being marked as one.
   */
  it("does not name the honeypot after a field autofill recognises", () => {
    const named = Object.keys(leadSchema.shape);
    for (const tempting of ["website", "url", "homepage", "address", "fax", "organization"]) {
      expect(named).not.toContain(tempting);
    }
    expect(named).toContain("qb_nonce");
  });
});
