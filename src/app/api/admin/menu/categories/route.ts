import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { categorySchema } from "@/lib/validation/schemas";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("categories")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) return jsonError("Failed to load categories", 500, "DB_ERROR");
  return jsonOk({ categories: data ?? [] });
}

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const body = await request.json().catch(() => null);
  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid category", 400, "VALIDATION_ERROR");
  }

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("categories")
    .insert(parsed.data)
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") return jsonError("Category name already exists", 409, "DUPLICATE");
    return jsonError("Failed to create category", 500, "DB_ERROR");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "CREATE_CATEGORY",
    entityType: "category",
    entityId: data.id,
    details: { name: data.name },
    request,
  });

  return jsonOk({ category: data }, 201);
}

export async function PATCH(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const body = await request.json().catch(() => null);
  const parsed = categorySchema.extend({ id: z.string().uuid() }).safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid category", 400, "VALIDATION_ERROR");
  }

  const { id, ...fields } = parsed.data;
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("categories")
    .update(fields)
    .eq("id", id)
    .select("*")
    .single();

  if (error) return jsonError("Failed to update category", 500, "DB_ERROR");

  await logAdminAction({
    adminId: admin.id,
    action: "UPDATE_CATEGORY",
    entityType: "category",
    entityId: id,
    details: { name: data.name },
    request,
  });

  return jsonOk({ category: data });
}

export async function DELETE(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) {
    return jsonError("Invalid or missing category id", 400, "VALIDATION_ERROR");
  }

  const db = createSupabaseAdminClient();
  const { count } = await db
    .from("menu_items")
    .select("id", { count: "exact", head: true })
    .eq("category_id", id)
    .eq("is_archived", false);

  if ((count ?? 0) > 0) {
    return jsonError(
      "Cannot delete a category that still has active menu items. Delete or move those items first.",
      409,
      "CATEGORY_IN_USE"
    );
  }

  // Remove already-archived menu items in this category so the category can be deleted
  // (historical order_items remain intact via ON DELETE SET NULL + immutable snapshots)
  const { error: cleanupErr } = await db
    .from("menu_items")
    .delete()
    .eq("category_id", id)
    .eq("is_archived", true);

  if (cleanupErr) {
    return jsonError("Failed to clean up archived items in category", 500, "DB_ERROR");
  }

  const { error } = await db.from("categories").delete().eq("id", id);
  if (error) {
    return jsonError(
      "Category is referenced by archived items and cannot be deleted; deactivate it instead.",
      409,
      "CATEGORY_REFERENCED"
    );
  }

  await logAdminAction({
    adminId: admin.id,
    action: "DELETE_CATEGORY",
    entityType: "category",
    entityId: id,
    request,
  });

  return jsonOk({ deleted: true });
}
