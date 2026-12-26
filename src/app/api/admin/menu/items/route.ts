import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { menuItemSchema } from "@/lib/validation/schemas";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("menu_items")
    .select("*")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) return jsonError("Failed to load menu items", 500, "DB_ERROR");
  return jsonOk({ items: data ?? [] });
}

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const body = await request.json().catch(() => null);
  const parsed = menuItemSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid menu item", 400, "VALIDATION_ERROR");
  }

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("menu_items")
    .insert({
      ...parsed.data,
      image_url: parsed.data.image_url ?? null,
    })
    .select("*")
    .single();

  if (error) {
    console.error("Create menu item error:", error);
    if (error.code === "23503") {
      return jsonError("Selected category no longer exists. Please select a valid category.", 400, "INVALID_CATEGORY");
    }
    return jsonError("Failed to create menu item", 500, "DB_ERROR");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "CREATE_MENU_ITEM",
    entityType: "menu_item",
    entityId: data.id,
    details: { name: data.name, price_paise: data.price_paise },
    request,
  });

  return jsonOk({ item: data }, 201);
}

export async function PATCH(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const body = await request.json().catch(() => null);
  const parsed = menuItemSchema.partial().extend({ id: z.string().uuid() }).safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid menu item update", 400, "VALIDATION_ERROR");
  }

  const { id, ...fields } = parsed.data;
  const db = createSupabaseAdminClient();

  // Check if image_url is being replaced so we can safely remove the old unreferenced file
  let oldImageUrl: string | null = null;
  if (fields.image_url !== undefined) {
    const { data: existing } = await db
      .from("menu_items")
      .select("image_url")
      .eq("id", id)
      .maybeSingle();
    if (existing?.image_url && existing.image_url !== fields.image_url) {
      oldImageUrl = existing.image_url;
    }
  }

  const { data, error } = await db
    .from("menu_items")
    .update(fields)
    .eq("id", id)
    .select("*")
    .single();

  if (error) return jsonError("Failed to update menu item", 500, "DB_ERROR");

  if (oldImageUrl && oldImageUrl.includes("/menu-images/")) {
    const { count } = await db
      .from("menu_items")
      .select("id", { count: "exact", head: true })
      .eq("image_url", oldImageUrl);
    if ((count ?? 0) === 0) {
      const fileName = oldImageUrl.split("/menu-images/")[1]?.split("?")[0];
      if (fileName && /^[a-zA-Z0-9._-]+$/.test(fileName)) {
        await db.storage.from("menu-images").remove([fileName]);
      }
    }
  }

  await logAdminAction({
    adminId: admin.id,
    action: "UPDATE_MENU_ITEM",
    entityType: "menu_item",
    entityId: id,
    details: fields,
    request,
  });

  return jsonOk({ item: data });
}

export async function DELETE(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) {
    return jsonError("Invalid or missing item id", 400, "VALIDATION_ERROR");
  }

  // Always archive instead of hard delete to preserve historical order references cleanly
  const db = createSupabaseAdminClient();
  const { error } = await db
    .from("menu_items")
    .update({ is_archived: true, is_available: false })
    .eq("id", id);

  if (error) return jsonError("Failed to archive menu item", 500, "DB_ERROR");

  await logAdminAction({
    adminId: admin.id,
    action: "ARCHIVE_MENU_ITEM",
    entityType: "menu_item",
    entityId: id,
    request,
  });

  return jsonOk({ archived: true });
}
