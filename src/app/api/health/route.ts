import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = createSupabaseAdminClient();
    const { error } = await db.from("cafe_settings").select("id").limit(1).single();
    if (error) {
      return jsonError("Database unavailable", 503, "DB_UNAVAILABLE");
    }
    return jsonOk({ status: "ok", timestamp: new Date().toISOString() });
  } catch {
    return jsonError("Service unavailable", 503, "SERVICE_UNAVAILABLE");
  }
}
