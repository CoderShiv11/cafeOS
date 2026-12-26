import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonError, jsonOk, mapRpcError } from "@/lib/http/response";

const decisionSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
});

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
    return jsonError("Invalid permission request ID", 400, "INVALID_ID");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = decisionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      "Decision must be 'approved' or 'rejected'",
      400,
      "VALIDATION_ERROR"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("decide_permission_request", {
      p_request_id: id,
      p_decision: parsed.data.decision,
      p_admin_id: admin.id,
    });

    if (error) {
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    const decided = data as {
      id?: string;
      tableId?: string;
      sessionId?: string;
      status?: string;
    } | null;

    await logAdminAction({
      adminId: admin.id,
      action: "PERMISSION_REQUEST_DECIDED",
      entityType: "table_permission_requests",
      entityId: id,
      details: {
        adminId: admin.id,
        tableId: decided?.tableId ?? null,
        requestId: id,
        decision: parsed.data.decision,
      },
      request,
    });

    return jsonOk({ request: data });
  } catch (err) {
    console.error("Decide permission request error:", err);
    return jsonError("Failed to decide permission request", 500, "INTERNAL_ERROR");
  }
}
