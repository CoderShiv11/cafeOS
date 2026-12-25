import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createOrderSchema } from "@/lib/validation/schemas";
import { generateSecureToken, sha256Hex } from "@/lib/security/tokens";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { assertSameOrigin } from "@/lib/security/csrf";
import { jsonOk, jsonError, mapRpcError } from "@/lib/http/response";

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit(`order:${ip}`, 15, 60_000);
  if (!rl.allowed) {
    return jsonError("Too many order attempts. Please wait a moment.", 429, "RATE_LIMITED");
  }

  const session = await getVerifiedOrderingSession();
  if (!session) {
    return jsonError(
      "Your table session has expired or is invalid. Please re-scan the table QR code.",
      401,
      "INVALID_SESSION"
    );
  }

  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return jsonError("Missing or invalid Idempotency-Key header", 400, "MISSING_IDEMPOTENCY_KEY");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = createOrderSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid order payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  const requestHash = sha256Hex(JSON.stringify(parsed.data));
  const rawTrackingToken = generateSecureToken(24);
  const trackingTokenHash = sha256Hex(rawTrackingToken);

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("create_order_atomic", {
      p_session_id: session.sessionId,
      p_idempotency_key: idempotencyKey,
      p_request_hash: requestHash,
      p_tracking_token_hash: trackingTokenHash,
      p_items: parsed.data.items,
    });

    if (error) {
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    return jsonOk(
      {
        ...data,
        trackingToken: rawTrackingToken,
      },
      201
    );
  } catch (err) {
    console.error("Create order error:", err);
    return jsonError("Failed to place order. Please try again.", 500, "INTERNAL_ERROR");
  }
}
