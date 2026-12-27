import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError, mapRpcError } from "@/lib/http/response";

export async function PATCH(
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

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("mark_order_paid", {
      p_order_id: id,
      p_admin_id: admin.id,
    });

    if (error) {
      // If the RPC failed due to a schema mismatch (e.g., admin_activity_logs.metadata missing
      // before migration 20261227000100 is applied), perform an atomic conditional update fallback.
      const pgCode = (error as { code?: string }).code;
      const errMsg = error.message ?? "";
      if (pgCode === "42703" || errMsg.includes("admin_activity_logs")) {
        const { data: existing, error: fetchErr } = await db
          .from("orders")
          .select("*")
          .eq("id", id)
          .maybeSingle();

        if (fetchErr || !existing) {
          return jsonError("Order does not exist", 404, "ORDER_NOT_FOUND");
        }
        if (["REJECTED", "CANCELLED"].includes(existing.status)) {
          return jsonError(
            "Cannot mark a rejected or cancelled order as paid",
            422,
            "INVALID_PAYMENT_STATE"
          );
        }
        if (existing.payment_status === "PAID") {
          return jsonError("Order is already marked as paid", 409, "ALREADY_PAID");
        }

        const { data: updated, error: updErr } = await db
          .from("orders")
          .update({
            payment_status: "PAID",
            version: (existing.version ?? 1) + 1,
          })
          .eq("id", id)
          .eq("payment_status", "UNPAID")
          .select("*")
          .maybeSingle();

        if (updErr || !updated) {
          return jsonError(
            "Order payment status was already updated. Please refresh.",
            409,
            "ALREADY_PAID"
          );
        }

        await db.from("payments").upsert(
          {
            order_id: id,
            amount_paise: existing.total_paise,
            method: "COUNTER",
            status: "PAID",
            confirmed_by: admin.id,
            paid_at: new Date().toISOString(),
          },
          { onConflict: "order_id" }
        );

        await logAdminAction({
          adminId: admin.id,
          action: "ORDER_MARKED_PAID",
          entityType: "orders",
          entityId: id,
          details: { amount_paise: existing.total_paise },
          request,
        });

        return jsonOk({ order: updated });
      }

      console.error("mark_order_paid RPC error:", error);
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    await logAdminAction({
      adminId: admin.id,
      action: "ORDER_MARKED_PAID",
      entityType: "orders",
      entityId: id,
      request,
    });

    return jsonOk({ order: data });
  } catch (err) {
    console.error("Mark order paid error:", err);
    return jsonError("Failed to mark order as paid", 500, "INTERNAL_ERROR");
  }
}
