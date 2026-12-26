import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { transitionOrderSchema } from "@/lib/validation/schemas";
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
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = transitionOrderSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid status transition payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("transition_order_status", {
      p_order_id: id,
      p_new_status: parsed.data.status,
      p_expected_version: parsed.data.expectedVersion,
      p_admin_id: admin.id,
      p_reason: parsed.data.reason ?? null,
    });

    if (error) {
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    await logAdminAction({
      adminId: admin.id,
      action: "ORDER_STATUS_TRANSITIONED",
      entityType: "orders",
      entityId: id,
      details: {
        newStatus: parsed.data.status,
        expectedVersion: parsed.data.expectedVersion,
        reason: parsed.data.reason ?? null,
      },
      request,
    });

    return jsonOk({ order: data });
  } catch (err) {
    console.error("Transition order status error:", err);
    return jsonError("Failed to update order status", 500, "INTERNAL_ERROR");
  }
}
