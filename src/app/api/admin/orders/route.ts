import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const paymentStatus = searchParams.get("paymentStatus");
  const search = searchParams.get("search")?.trim();
  const rawLimit = Number(searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(rawLimit)
    ? Math.min(200, Math.max(1, Math.floor(rawLimit)))
    : 100;

  try {
    const db = createSupabaseAdminClient();
    let query = db
      .from("orders")
      .select(
        `
        *,
        order_items (*),
        cancellation_requests (*)
      `
      )
      .order("created_at", { ascending: false })
      .limit(limit);

    if (status && status !== "ALL") {
      query = query.eq("status", status);
    }
    if (paymentStatus && paymentStatus !== "ALL") {
      query = query.eq("payment_status", paymentStatus);
    }
    if (search) {
      const safeSearch = search.replace(/[^a-zA-Z0-9\s-]/g, "").trim();
      if (safeSearch) {
        query = query.or(
          `order_number.ilike.%${safeSearch}%,table_number_snapshot.ilike.%${safeSearch}%`
        );
      }
    }

    const { data: orders, error } = await query;
    if (error) {
      return jsonError("Failed to fetch orders", 500, "DB_ERROR");
    }

    // Today's summary in Asia/Kolkata
    const nowKolkata = new Date(
      new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" })
    );
    const startOfDayKolkata = new Date(nowKolkata);
    startOfDayKolkata.setHours(0, 0, 0, 0);
    const offsetMs = Date.now() - nowKolkata.getTime();
    const startUtcIso = new Date(startOfDayKolkata.getTime() + offsetMs).toISOString();

    const { data: todayOrders } = await db
      .from("orders")
      .select("status, payment_status, total_paise")
      .gte("created_at", startUtcIso);

    const summary = {
      totalToday: 0,
      newCount: 0,
      acceptedCount: 0,
      preparingCount: 0,
      readyCount: 0,
      servedCount: 0,
      unpaidCount: 0,
      totalSalesPaise: 0,
    };

    for (const o of todayOrders ?? []) {
      summary.totalToday += 1;
      if (o.status === "NEW") summary.newCount += 1;
      else if (o.status === "ACCEPTED") summary.acceptedCount += 1;
      else if (o.status === "PREPARING") summary.preparingCount += 1;
      else if (o.status === "READY") summary.readyCount += 1;
      else if (o.status === "SERVED") summary.servedCount += 1;

      if (o.payment_status === "UNPAID" && !["REJECTED", "CANCELLED"].includes(o.status)) {
        summary.unpaidCount += 1;
      }
      if (!["REJECTED", "CANCELLED"].includes(o.status)) {
        summary.totalSalesPaise += o.total_paise;
      }
    }

    return jsonOk({ orders: orders ?? [], summary });
  } catch (err) {
    console.error("Admin orders error:", err);
    return jsonError("Failed to fetch orders", 500, "INTERNAL_ERROR");
  }
}
