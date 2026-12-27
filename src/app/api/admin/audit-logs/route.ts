import { requireOwnerAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonError, jsonOk } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { admin, forbidden } = await requireOwnerAdmin();
  if (forbidden) return jsonError("Owner role required to view audit logs", 403, "FORBIDDEN");
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const url = new URL(request.url);
  const limitParam = Number(url.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(limitParam)
    ? Math.min(200, Math.max(1, Math.floor(limitParam)))
    : 100;

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db
      .from("admin_activity_logs")
      .select(
        `
        id,
        admin_id,
        action,
        entity_type,
        entity_id,
        details,
        created_at,
        admins (
          email,
          full_name,
          role
        )
      `
      )
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      return jsonError("Failed to fetch audit logs", 500, "AUDIT_LOG_ERROR");
    }

    return jsonOk({ logs: data ?? [] });
  } catch (err) {
    console.error("Audit logs fetch error:", err);
    return jsonError("Failed to fetch audit logs", 500, "INTERNAL_ERROR");
  }
}
