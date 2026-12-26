import { NextResponse } from "next/server";
import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { jsonOk, jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`session:${ip}`, {
    limit: 120,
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
    "/api/session"
  );
  if (proxied) return proxied;

  try {
    const session = await getVerifiedOrderingSession();
    const db = createSupabaseAdminClient();
    const { data: settings } = await db
      .from("cafe_settings")
      .select("*")
      .eq("id", true)
      .single();

    const openStatus = settings
      ? evaluateCafeOpenStatus(settings as CafeSettings)
      : null;

    return jsonOk({
      session: session
        ? {
            tableNumber: session.tableNumber,
            tableDisplayName: session.tableDisplayName,
            expiresAt: session.expiresAt,
          }
        : null,
      cafe: settings
        ? {
            cafeName: settings.cafe_name,
            logoUrl: settings.logo_url,
            address: settings.address,
            contactNumber: settings.contact_number,
          }
        : null,
      openStatus,
    });
  } catch (err) {
    console.error("Session check error:", err);
    return jsonError("Unable to load session", 500, "INTERNAL_ERROR");
  }
}
