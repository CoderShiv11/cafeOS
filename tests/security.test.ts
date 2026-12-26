import { beforeAll, describe, expect, it } from "vitest";
import {
  decryptQrToken,
  encryptQrToken,
  generateSecureToken,
  sha256Hex,
  signSessionToken,
  verifySignedSessionToken,
} from "@/lib/security/tokens";
import { assertSameOrigin } from "@/lib/security/csrf";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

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

  it("encrypts and decrypts permanent QR tokens with AES-256-GCM", () => {
    const raw = generateSecureToken(32);
    const enc = encryptQrToken(raw);
    expect(enc).not.toContain(raw);
    expect(decryptQrToken(enc)).toBe(raw);
    expect(decryptQrToken("tampered.token.value")).toBeNull();
  });

  it("prefers trusted Cloudflare IP over Netlify/X-Forwarded-For", () => {
    const req = new Request("https://order.otosolutions.in/api/orders", {
      headers: {
        "x-forwarded-for": "1.2.3.4, 5.6.7.8",
        "x-nf-client-connection-ip": "9.9.9.9",
        "cf-connecting-ip": "8.8.8.8",
      },
    });
    expect(getClientIp(req)).toBe("8.8.8.8");
  });

  it("allows same-origin via x-forwarded-host only when TRUST_PROXY_HOPS=true", () => {
    const prev = process.env.TRUST_PROXY_HOPS;
    try {
      process.env.TRUST_PROXY_HOPS = "false";
      const req = new Request("http://localhost:8888/api/admin/tables", {
        method: "POST",
        headers: {
          origin: "https://cafeosv1.netlify.app",
          host: "localhost:8888",
          "x-forwarded-host": "cafeosv1.netlify.app",
        },
      });
      expect(assertSameOrigin(req)).toBe(false);

      process.env.TRUST_PROXY_HOPS = "true";
      expect(assertSameOrigin(req)).toBe(true);
    } finally {
      process.env.TRUST_PROXY_HOPS = prev;
    }
  });
});
