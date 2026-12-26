import { NextResponse } from "next/server";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { jsonOk, jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`menu:${ip}`, {
    limit: 120,
    windowSeconds: 60,
    basePenaltySeconds: 15,
    maxPenaltySeconds: 600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { data: null, error: { message: "Too many requests", code: "RATE_LIMITED" } },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  try {
    const db = createSupabaseAnonClient();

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
