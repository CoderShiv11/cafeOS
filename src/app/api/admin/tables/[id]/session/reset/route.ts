import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  }

  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id: tableId } = await context.params;
  if (!z.string().uuid().safeParse(tableId).success) {
    return jsonError("Invalid table ID", 400, "INVALID_ID");
  }

  const db = createSupabaseAdminClient();
  const { data: table, error: tableErr } = await db
    .from("cafe_tables")
    .select("id, table_number")
    .eq("id", tableId)
    .maybeSingle();

  if (tableErr || !table) {
    return jsonError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  const { data: closedRows, error: updateErr } = await db
    .from("ordering_sessions")
    .update({ is_active: false, approved_session: false, approved_at: null })
    .eq("table_id", tableId)
    .eq("is_active", true)
    .select("id");

  if (updateErr) {
    return jsonError("Failed to reset table session", 500, "DB_ERROR");
  }

  const permTable = db.from("table_permission_requests");
  if (permTable && typeof permTable.update === "function") {
    await permTable
      .update({ status: "expired" })
      .eq("table_id", tableId)
      .eq("status", "pending");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "RESET_TABLE_SESSION",
    entityType: "cafe_table",
    entityId: tableId,
    details: {
      table_number: table.table_number,
      closed_sessions: closedRows?.length ?? 0,
    },
    request,
  });

  return jsonOk({
    reset: true,
    closedCount: closedRows?.length ?? 0,
  });
}
