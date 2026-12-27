import { NextResponse } from "next/server";
import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { sha256Hex } from "@/lib/security/tokens";
import { checkOrderRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import { assertSameOrigin } from "@/lib/security/csrf";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { jsonError, jsonOk } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

const MAX_REQUESTS_PER_SESSION = 3;
const REQUEST_TTL_MS = 2 * 60 * 1000;

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const ipHash = sha256Hex(ip);
  const ipRl = await checkOrderRateLimit(`perm_ip:${ipHash}`, 30, 3600);
  if (!ipRl.allowed) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: "Too many permission requests from this network. Please wait.",
          code: "RATE_LIMITED",
        },
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.max(1, ipRl.retryAfterSeconds)),
        },
      }
    );
  }

  const proxied = await forwardToInternalBackendIfStorefront(
    request,
    "/api/permission-requests"
  );
  if (proxied) return proxied;

  const session = await getVerifiedOrderingSession();
  if (!session) {
    return jsonError(
      "Your table session has expired or is invalid. Please re-scan the table QR code.",
      401,
      "INVALID_SESSION"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    const [{ data: sessionRow, error: sessErr }, { data: settings }] =
      await Promise.all([
        db
          .from("ordering_sessions")
          .select("id, is_active, expires_at, approved_session, approved_at")
          .eq("id", session.sessionId)
          .maybeSingle(),
        db
          .from("cafe_settings")
          .select("*")
          .eq("id", true)
          .maybeSingle(),
      ]);

    if (!settings) {
      return jsonError(
        "Cafe is currently not accepting orders.",
        403,
        "ORDERS_PAUSED"
      );
    }

    const openStatus = evaluateCafeOpenStatus(settings as CafeSettings);
    if (!openStatus.canOrder) {
      return jsonError(openStatus.message, 403, openStatus.reason);
    }

    if (
      sessErr ||
      !sessionRow ||
      !sessionRow.is_active ||
      new Date(sessionRow.expires_at).getTime() <= Date.now()
    ) {
      return jsonError(
        "Your table session has expired or is invalid. Please re-scan the table QR code.",
        401,
        "INVALID_SESSION"
      );
    }

    if (sessionRow.approved_session && sessionRow.approved_at) {
      return jsonError(
        "This table session is already approved.",
        409,
        "ALREADY_APPROVED"
      );
    }

    // Expire any stale pending requests for this session
    await db
      .from("table_permission_requests")
      .update({ status: "expired" })
      .eq("session_id", session.sessionId)
      .eq("status", "pending")
      .lte("expires_at", nowIso);

    const { data: existingRows, error: listErr } = await db
      .from("table_permission_requests")
      .select("id, status, expires_at, created_at")
      .eq("session_id", session.sessionId)
      .order("created_at", { ascending: false });

    if (listErr) {
      return jsonError("Failed to check permission requests", 500, "DB_ERROR");
    }

    const rows = existingRows ?? [];
    const activePending = rows.find(
      (r) =>
        r.status === "pending" && new Date(r.expires_at).getTime() > Date.now()
    );
    if (activePending) {
      return jsonOk({
        status: "pending",
        expiresAt: activePending.expires_at,
        attemptsRemaining: Math.max(0, MAX_REQUESTS_PER_SESSION - rows.length),
      });
    }

    if (rows.length >= MAX_REQUESTS_PER_SESSION) {
      return jsonError(
        "Maximum 3 permission requests reached for this table session. Please ask a staff member.",
        403,
        "REQUEST_LIMIT_REACHED"
      );
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const expiresAt = new Date(Date.now() + REQUEST_TTL_MS).toISOString();
      const { data: created, error: insertErr } = await db
        .from("table_permission_requests")
        .insert({
          table_id: session.tableId,
          session_id: session.sessionId,
          status: "pending",
          expires_at: expiresAt,
          client_ip_hash: ipHash,
        })
        .select("status, expires_at")
        .single();

      if (!insertErr && created) {
        const { count: totalAfter } = await db
          .from("table_permission_requests")
          .select("id", { count: "exact", head: true })
          .eq("session_id", session.sessionId);
        const used = typeof totalAfter === "number" ? totalAfter : rows.length + 1;
        return jsonOk(
          {
            status: created.status,
            expiresAt: created.expires_at,
            attemptsRemaining: Math.max(0, MAX_REQUESTS_PER_SESSION - used),
          },
          201
        );
      }

      // Handle unique partial index race on (session_id) WHERE status = 'pending'
      if (insertErr?.code === "23505") {
        const { data: raced } = await db
          .from("table_permission_requests")
          .select("id, status, expires_at")
          .eq("session_id", session.sessionId)
          .eq("status", "pending")
          .maybeSingle();

        if (raced) {
          if (new Date(raced.expires_at).getTime() <= Date.now()) {
            await db
              .from("table_permission_requests")
              .update({ status: "expired" })
              .eq("id", raced.id)
              .eq("status", "pending");

            const { count: refreshedCount } = await db
              .from("table_permission_requests")
              .select("id", { count: "exact", head: true })
              .eq("session_id", session.sessionId);
            if ((refreshedCount ?? rows.length) >= MAX_REQUESTS_PER_SESSION) {
              return jsonError(
                "Maximum 3 permission requests reached for this table session. Please ask a staff member.",
                403,
                "REQUEST_LIMIT_REACHED"
              );
            }
            continue;
          }

          const { count: refreshedCount } = await db
            .from("table_permission_requests")
            .select("id", { count: "exact", head: true })
            .eq("session_id", session.sessionId);
          const used =
            typeof refreshedCount === "number" ? refreshedCount : rows.length + 1;
          return jsonOk({
            status: "pending",
            expiresAt: raced.expires_at,
            attemptsRemaining: Math.max(0, MAX_REQUESTS_PER_SESSION - used),
          });
        }
      }

      return jsonError("Failed to submit permission request", 500, "DB_ERROR");
    }

    return jsonError("Failed to submit permission request", 500, "DB_ERROR");
  } catch (err) {
    console.error("Create permission request error:", err);
    return jsonError("Failed to submit permission request", 500, "INTERNAL_ERROR");
  }
}
