import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getVerifiedOrderingSession } from "@/lib/security/session";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { MenuClient } from "@/components/customer/MenuClient";
import type { CafeSettings } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function MenuPage() {
  const db = createSupabaseAdminClient();

  const [session, { data: categories }, { data: items }, { data: settings }] =
    await Promise.all([
      getVerifiedOrderingSession(),
      db
        .from("categories")
        .select("id, name, description")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      db
        .from("menu_items")
        .select("id, category_id, name, description, price_paise, image_url, is_available")
        .eq("is_archived", false)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      db.from("cafe_settings").select("*").eq("id", true).single(),
    ]);

  const openStatus = settings
    ? evaluateCafeOpenStatus(settings as CafeSettings)
    : null;

  const requireLocation = Boolean(settings?.require_location_verification ?? true);
  const locationVerified = session
    ? !requireLocation || session.locationVerified
    : false;

  return (
    <MenuClient
      categories={categories ?? []}
      items={items ?? []}
      session={
        session
          ? {
              tableNumber: session.tableNumber,
              tableDisplayName: session.tableDisplayName,
            }
          : null
      }
      locationVerification={{
        required: requireLocation,
        verified: locationVerified,
        expiresAt: session?.locationVerifiedUntil ?? null,
      }}
      cafe={
        settings
          ? {
              cafeName: settings.cafe_name,
              logoUrl: settings.logo_url,
            }
          : null
      }
      openStatus={openStatus}
    />
  );
}
