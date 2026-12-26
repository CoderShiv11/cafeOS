import { beforeAll, describe, expect, it } from "vitest";
import { checkCompoundingRateLimitInMemory } from "@/lib/security/rate-limit";
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from "@/lib/security/totp";
import {
  generateNumericOtp,
  hashOtpCode,
  verifyOtpCodeHash,
} from "@/lib/security/otp";
import {
  signAdmin2faState,
  verifyAdmin2faState,
} from "@/lib/security/admin-auth";
import { isValidInternalProxyRequest } from "@/lib/security/internal-proxy";

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef_test_secret";
  process.env.INTERNAL_PROXY_SECRET =
    "abcdef0123456789abcdef0123456789_proxy_secret";
});

describe("Strict compounding rate limiting", () => {
  it("doubles penalty duration on repeated violations and decays after cooldown", () => {
    const key = `comp-${Date.now()}`;
    const opts = {
      limit: 2,
      windowSeconds: 60,
      basePenaltySeconds: 30,
      maxPenaltySeconds: 600,
      strikeDecaySeconds: 3600,
    };

    const t0 = 1_700_000_000_000;
    expect(checkCompoundingRateLimitInMemory(key, opts, t0).allowed).toBe(true);
    expect(checkCompoundingRateLimitInMemory(key, opts, t0 + 1000).allowed).toBe(
      true
    );

    // 3rd request exceeds limit -> Strike 1 (30s)
    const s1 = checkCompoundingRateLimitInMemory(key, opts, t0 + 2000);
    expect(s1.allowed).toBe(false);
    expect(s1.strikes).toBe(1);
    expect(s1.retryAfterSeconds).toBe(30);

    // Hitting again while blocked -> Strike 2 (60s)
    const s2 = checkCompoundingRateLimitInMemory(key, opts, t0 + 5000);
    expect(s2.allowed).toBe(false);
    expect(s2.strikes).toBe(2);
    expect(s2.retryAfterSeconds).toBe(60);

    // Hitting again while blocked -> Strike 3 (120s)
    const s3 = checkCompoundingRateLimitInMemory(key, opts, t0 + 10000);
    expect(s3.allowed).toBe(false);
    expect(s3.strikes).toBe(3);
    expect(s3.retryAfterSeconds).toBe(120);

    // After strikeDecaySeconds (3600s) past lastViolationAt, strikes reset
    const afterDecay = checkCompoundingRateLimitInMemory(
      key,
      opts,
      t0 + 10_000 + 3_700_000
    );
    expect(afterDecay.allowed).toBe(true);
    expect(afterDecay.strikes).toBe(0);
  });
});

describe("Admin TOTP (RFC 6238)", () => {
  it("generates, verifies, and blocks replay of TOTP codes", () => {
    const secret = generateTotpSecret();
    const uri = buildOtpAuthUri("owner@cafe.test", secret);
    expect(uri).toContain("otpauth://totp/");
    expect(uri).toContain(`secret=${secret}`);

    const nowMs = 1_700_000_000_000;
    const code = generateTotpCode(secret, nowMs);
    expect(code).toMatch(/^\d{6}$/);

    const first = verifyTotpCode(secret, code, null, nowMs);
    expect(first.valid).toBe(true);
    expect(first.step).not.toBeNull();

    // Replay in same step must be rejected
    const replay = verifyTotpCode(secret, code, first.step, nowMs);
    expect(replay.valid).toBe(false);
  });

  it("encrypts and decrypts TOTP secret with AES-256-GCM", () => {
    const secret = generateTotpSecret();
    const enc = encryptTotpSecret(secret);
    expect(enc).not.toContain(secret);
    expect(decryptTotpSecret(enc)).toBe(secret);
    expect(decryptTotpSecret("invalid.cipher.text")).toBeNull();
  });
});

describe("Admin Login OTP & 2FA Cookie", () => {
  it("hashes and verifies 6-digit OTP bound to adminId", () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);
    const hash = hashOtpCode("admin-1", otp);
    expect(verifyOtpCodeHash("admin-1", otp, hash)).toBe(true);
    expect(verifyOtpCodeHash("admin-2", otp, hash)).toBe(false);
    expect(verifyOtpCodeHash("admin-1", "000000", hash)).toBe(
      otp === "000000"
    );
  });

  it("signs and verifies admin 2FA state cookie", () => {
    const signed = signAdmin2faState({
      adminId: "admin-1",
      otpVerified: true,
      totpVerified: true,
      exp: Date.now() + 60_000,
    });
    expect(verifyAdmin2faState(signed, "admin-1")?.totpVerified).toBe(true);
    expect(verifyAdmin2faState(signed, "admin-2")).toBeNull();
    expect(verifyAdmin2faState("x" + signed.slice(1), "admin-1")).toBeNull();
  });

  it("validates internal proxy secret header", () => {
    const good = new Request("http://admin:3001/api/orders", {
      headers: {
        "x-internal-proxy-secret":
          "abcdef0123456789abcdef0123456789_proxy_secret",
      },
    });
    const bad = new Request("http://admin:3001/api/orders", {
      headers: { "x-internal-proxy-secret": "wrong" },
    });
    expect(isValidInternalProxyRequest(good)).toBe(true);
    expect(isValidInternalProxyRequest(bad)).toBe(false);
  });
});
