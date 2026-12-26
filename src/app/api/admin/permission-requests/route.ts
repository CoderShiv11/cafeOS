import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonError, jsonOk } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  try {
    const db = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    // Mark expired pending requests so they disappear cleanly
    await db
      .from("table_permission_requests")
      .update({ status: "expired" })
      .eq("status", "pending")
      .lte("expires_at", nowIso);

    const { data, error } = await db
      .from("table_permission_requests")
      .select(
        `
        id,
        table_id,
        session_id,
        status,
        created_at,
        expires_at,
        cafe_tables (
          table_number,
          display_name
        ),
        ordering_sessions (
          created_at
        )
      `
      )
      .eq("status", "pending")
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: true });

    if (error) {
      return jsonError("Failed to fetch permission requests", 500, "DB_ERROR");
    }

    return jsonOk({ requests: data ?? [] });
  } catch (err) {
    console.error("List permission requests error:", err);
    return jsonError("Failed to fetch permission requests", 500, "INTERNAL_ERROR");
  }
}
