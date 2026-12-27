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
      const pgCode = (error as { code?: string }).code;
      const errMsg = error.message ?? "";
      if (pgCode === "42703" || errMsg.includes("admin_activity_logs")) {
        // Try transactional RPC fallback first if deployed
        const txRes = (await db.rpc("mark_order_paid_tx", {
          p_order_id: id,
          p_admin_id: admin.id,
        })) as { data?: unknown; error?: { code?: string; message?: string } | null } | undefined;
        const txData = txRes?.data;
        const txErr = txRes?.error;

        if (txRes && !txErr && txData) {
          await logAdminAction({
            adminId: admin.id,
            action: "ORDER_MARKED_PAID",
            entityType: "orders",
            entityId: id,
            request,
          });
          return jsonOk({ order: txData });
        }

        if (
          txErr &&
          txErr.code !== "42883" &&
          txErr.code !== "PGRST202" &&
          txErr.code !== "42703"
        ) {
          const mappedTx = mapRpcError(txErr);
          return jsonError(mappedTx.message, mappedTx.status, mappedTx.code);
        }

        // Fallback when transactional RPC is not yet deployed
        const { data: existing, error: fetchErr } = await db
          .from("orders")
          .select("*")
          .eq("id", id)
          .maybeSingle();

        if (fetchErr) {
          return jsonError("Failed to look up order", 500, "DB_ERROR");
        }
        if (!existing) {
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

        if (updErr) {
          return jsonError("Failed to update order payment status", 500, "DB_ERROR");
        }
        if (!updated) {
          return jsonError(
            "Order payment status was already updated. Please refresh.",
            409,
            "ALREADY_PAID"
          );
        }

        const { error: payErr } = await db.from("payments").upsert(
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

        if (payErr) {
          // Compensate order update so order is not left PAID without payment record
          await db
            .from("orders")
            .update({
              payment_status: "UNPAID",
              version: existing.version ?? 1,
            })
            .eq("id", id)
            .eq("payment_status", "PAID");
          return jsonError("Failed to record payment", 500, "DB_ERROR");
        }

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
