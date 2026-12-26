import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { tableSchema } from "@/lib/validation/schemas";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("cafe_tables")
    .select(
      `
      *,
      table_qr_tokens (
        id,
        is_active,
        created_at,
        revoked_at
      ),
      ordering_sessions (
        id,
        is_active,
        created_at,
        expires_at,
        last_seen_at
      )
    `
    )
    .order("table_number", { ascending: true });

  if (error) return jsonError("Failed to load tables", 500, "DB_ERROR");
  return jsonOk({ tables: data ?? [] });
}

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const body = await request.json().catch(() => null);
  const parsed = tableSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid table", 400, "VALIDATION_ERROR");
  }

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("cafe_tables")
    .insert(parsed.data)
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") return jsonError("Table number already exists", 409, "DUPLICATE");
    return jsonError("Failed to create table", 500, "DB_ERROR");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "CREATE_TABLE",
    entityType: "cafe_table",
    entityId: data.id,
    details: { table_number: data.table_number },
    request,
  });

  return jsonOk({ table: data }, 201);
}

export async function PATCH(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const body = await request.json().catch(() => null);
  const parsed = tableSchema.partial().extend({ id: z.string().uuid() }).safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid table update", 400, "VALIDATION_ERROR");
  }

  const { id, ...fields } = parsed.data;
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("cafe_tables")
    .update(fields)
    .eq("id", id)
    .select("*")
    .single();

  if (error) return jsonError("Failed to update table", 500, "DB_ERROR");

  // If table was deactivated, invalidate its active ordering sessions
  if (fields.is_active === false) {
    await db
      .from("ordering_sessions")
      .update({ is_active: false })
      .eq("table_id", id)
      .eq("is_active", true);
  }

  await logAdminAction({
    adminId: admin.id,
    action: "UPDATE_TABLE",
    entityType: "cafe_table",
    entityId: id,
    details: fields,
    request,
  });

  return jsonOk({ table: data });
}

export async function DELETE(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) {
    return jsonError("Invalid or missing table id", 400, "VALIDATION_ERROR");
  }

  const db = createSupabaseAdminClient();
  const { count } = await db
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("table_id", id);

  if ((count ?? 0) > 0) {
    return jsonError(
      "This table has existing orders and cannot be deleted; deactivate it instead.",
      409,
      "TABLE_HAS_ORDERS"
    );
  }

  const { error } = await db.from("cafe_tables").delete().eq("id", id);
  if (error) {
    return jsonError("Failed to delete table", 500, "DB_ERROR");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "DELETE_TABLE",
    entityType: "cafe_table",
    entityId: id,
    request,
  });

  return jsonOk({ deleted: true });
}
