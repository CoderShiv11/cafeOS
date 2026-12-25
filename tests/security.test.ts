import { beforeAll, describe, expect, it } from "vitest";
import {
  generateSecureToken,
  sha256Hex,
  signSessionToken,
  verifySignedSessionToken,
} from "@/lib/security/tokens";
import { assertSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit } from "@/lib/security/rate-limit";

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef_test_secret";
});

describe("QR & session token security", () => {
  it("signs and verifies session tokens", () => {
    const raw = generateSecureToken(32);
    const signed = signSessionToken(raw);
    expect(verifySignedSessionToken(signed)).toBe(raw);
  });

  it("rejects tampered session tokens", () => {
    const raw = generateSecureToken(32);
    const signed = signSessionToken(raw);
    const tampered = "x" + signed.slice(1);
    expect(verifySignedSessionToken(tampered)).toBeNull();
  });

  it("produces deterministic SHA-256 hashes for QR tokens", () => {
    const token = generateSecureToken(32);
    expect(sha256Hex(token)).toHaveLength(64);
    expect(sha256Hex(token)).toBe(sha256Hex(token));
  });

  it("enforces same-origin on browser requests", () => {
    const good = new Request("https://order.otosolutions.in/api/orders", {
      method: "POST",
      headers: {
        origin: "https://order.otosolutions.in",
        host: "order.otosolutions.in",
      },
    });
    const evil = new Request("https://order.otosolutions.in/api/orders", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        host: "order.otosolutions.in",
      },
    });
    expect(assertSameOrigin(good)).toBe(true);
    expect(assertSameOrigin(evil)).toBe(false);
  });

  it("rate limits excessive requests", () => {
    const key = `test-${Date.now()}`;
    expect(checkRateLimit(key, 2, 60_000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 60_000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 60_000).allowed).toBe(false);
  });
});
