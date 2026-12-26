import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getClientIp } from "@/lib/security/rate-limit";

export interface AuditLogInput {
  adminId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  request?: Request;
}

export async function logAdminAction(input: AuditLogInput): Promise<void> {
  try {
    const db = createSupabaseAdminClient();
    const requestMeta: Record<string, unknown> = input.request
      ? {
          ip: getClientIp(input.request),
          userAgent: input.request.headers.get("user-agent") ?? "unknown",
        }
      : {};

    await db.from("admin_activity_logs").insert({
      admin_id: input.adminId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      details: {
        ...requestMeta,
        ...(input.details ?? {}),
      },
    });
  } catch (err) {
    console.error("Failed to write admin_activity_logs:", err);
  }
}
