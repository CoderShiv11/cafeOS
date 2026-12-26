import { NextResponse } from "next/server";
import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { jsonError, jsonOk } from "@/lib/http/response";

export const dynamic = "force-dynamic";

const MAX_REQUESTS_PER_SESSION = 3;

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`perm-current:${ip}`, {
    limit: 60,
    windowSeconds: 60,
    basePenaltySeconds: 15,
    maxPenaltySeconds: 600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { data: null, error: { message: "Too many requests", code: "RATE_LIMITED" } },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const proxied = await forwardToInternalBackendIfStorefront(
    request,
    "/api/permission-requests/current"
  );
  if (proxied) return proxied;

  const session = await getVerifiedOrderingSession();
  if (!session) {
    return jsonError("Valid table session required", 401, "INVALID_SESSION");
  }

  try {
    const db = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    const { data: sessionRow } = await db
      .from("ordering_sessions")
      .select("approved_session, approved_at, is_active, expires_at")
      .eq("id", session.sessionId)
      .maybeSingle();

    if (
      !sessionRow ||
      !sessionRow.is_active ||
      new Date(sessionRow.expires_at).getTime() <= Date.now()
    ) {
      return jsonError("Valid table session required", 401, "INVALID_SESSION");
    }

    if (sessionRow.approved_session && sessionRow.approved_at) {
      return jsonOk({
        status: "approved",
        expiresAt: null,
        attemptsRemaining: 0,
      });
    }

    await db
      .from("table_permission_requests")
      .update({ status: "expired" })
      .eq("session_id", session.sessionId)
      .eq("status", "pending")
      .lte("expires_at", nowIso);

    const { data: rows, error } = await db
      .from("table_permission_requests")
      .select("status, expires_at, created_at")
      .eq("session_id", session.sessionId)
      .order("created_at", { ascending: false });

    if (error) {
      return jsonError("Failed to fetch permission status", 500, "DB_ERROR");
    }

    const list = rows ?? [];
    const latest = list[0] ?? null;

    return jsonOk({
      status: latest ? latest.status : "none",
      expiresAt: latest?.status === "pending" ? latest.expires_at : null,
      attemptsRemaining: Math.max(0, MAX_REQUESTS_PER_SESSION - list.length),
    });
  } catch (err) {
    console.error("Permission status error:", err);
    return jsonError("Failed to fetch permission status", 500, "INTERNAL_ERROR");
  }
}
