import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { reviewCancellationSchema } from "@/lib/validation/schemas";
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
    return jsonError("Invalid cancellation request ID", 400, "INVALID_ID");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = reviewCancellationSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid cancellation review payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("review_cancellation_request", {
      p_request_id: id,
      p_decision: parsed.data.decision,
      p_admin_id: admin.id,
      p_note: parsed.data.note ?? null,
    });

    if (error) {
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    await logAdminAction({
      adminId: admin.id,
      action: "CANCELLATION_REVIEWED",
      entityType: "cancellation_requests",
      entityId: id,
      details: {
        decision: parsed.data.decision,
        note: parsed.data.note ?? null,
      },
      request,
    });

    return jsonOk({ cancellationRequest: data });
  } catch (err) {
    console.error("Review cancellation error:", err);
    return jsonError("Failed to review cancellation request", 500, "INTERNAL_ERROR");
  }
}
