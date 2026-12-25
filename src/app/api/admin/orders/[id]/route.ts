import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import { jsonOk, jsonError } from "@/lib/http/response";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return jsonError("Invalid order ID", 400, "INVALID_ID");
  }
  const db = createSupabaseAdminClient();

  const { data: order, error: fetchErr } = await db
    .from("orders")
    .select("id, order_number, table_number_snapshot, total_paise")
    .eq("id", id)
    .maybeSingle();

  if (fetchErr || !order) {
    return jsonError("Order not found", 404, "ORDER_NOT_FOUND");
  }

  const { error: delErr } = await db.from("orders").delete().eq("id", id);
  if (delErr) {
    return jsonError("Failed to delete order", 500, "DB_ERROR");
  }

  await db.from("admin_activity_logs").insert({
    admin_id: admin.id,
    action: "DELETE_ORDER",
    entity_type: "order",
    entity_id: id,
    metadata: {
      order_number: order.order_number,
      table_number: order.table_number_snapshot,
      total_paise: order.total_paise,
    },
  });

  return jsonOk({ deleted: true });
}
