import crypto from "node:crypto";

function getOtpSecret(): string {
  const secret =
    process.env.ADMIN_OTP_SECRET?.trim() || process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "ADMIN_OTP_SECRET or SESSION_SECRET (min 32 chars) must be set"
    );
  }
  return secret;
}

export function generateNumericOtp(digits = 6): string {
  const max = Math.pow(10, digits);
  const num = crypto.randomInt(0, max);
  return String(num).padStart(digits, "0");
}

export function hashOtpCode(adminId: string, code: string): string {
  return crypto
    .createHmac("sha256", getOtpSecret())
    .update(`${adminId}:${code.trim()}`)
    .digest("hex");
}

export function verifyOtpCodeHash(
  adminId: string,
  code: string,
  storedHash: string
): boolean {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) return false;
  const computed = hashOtpCode(adminId, normalized);
  const a = Buffer.from(computed, "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Delivers an admin login OTP.
 * If OTP_WEBHOOK_URL is set, posts JSON { email, code, expiresInMinutes } to it.
 * Otherwise logs to server console in non-production for local testing.
 */
export async function deliverAdminLoginOtp(
  email: string,
  code: string
): Promise<{ delivered: boolean; channel: "webhook" | "console" }> {
  const webhookUrl = process.env.OTP_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, code, expiresInMinutes: 5 }),
    });
    if (!res.ok) {
      throw new Error(`OTP webhook delivery failed with status ${res.status}`);
    }
    return { delivered: true, channel: "webhook" };
  }

  if (process.env.NODE_ENV !== "production") {
    console.info(`[CafeOS Admin Login OTP] ${email} -> ${code} (expires in 5m)`);
  }
  return { delivered: true, channel: "console" };
}
