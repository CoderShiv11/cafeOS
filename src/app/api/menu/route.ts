import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { jsonOk, jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = createSupabaseAdminClient();

    const [{ data: categories, error: catErr }, { data: items, error: itemErr }, { data: settings }] =
      await Promise.all([
        db
          .from("categories")
          .select("id, name, description, sort_order")
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("name", { ascending: true }),
        db
          .from("menu_items")
          .select("id, category_id, name, description, price_paise, image_url, is_available, sort_order")
          .eq("is_archived", false)
          .order("sort_order", { ascending: true })
          .order("name", { ascending: true }),
        db.from("cafe_settings").select("*").eq("id", true).single(),
      ]);

    if (catErr || itemErr) {
      return jsonError("Failed to load menu", 500, "MENU_LOAD_ERROR");
    }

    const openStatus = settings
      ? evaluateCafeOpenStatus(settings as CafeSettings)
      : null;

    return jsonOk({
      categories: categories ?? [],
      items: items ?? [],
      cafe: settings
        ? {
            cafeName: settings.cafe_name,
            logoUrl: settings.logo_url,
            address: settings.address,
            contactNumber: settings.contact_number,
          }
        : null,
      openStatus,
    });
  } catch (err) {
    console.error("Menu fetch error:", err);
    return jsonError("Failed to load menu", 500, "INTERNAL_ERROR");
  }
}
