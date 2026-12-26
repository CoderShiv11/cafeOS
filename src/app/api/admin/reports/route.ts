import { NextResponse } from "next/server";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`admin-reports:${admin.id}:${ip}`, {
    limit: 30,
    windowSeconds: 60,
    basePenaltySeconds: 30,
    maxPenaltySeconds: 600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { data: null, error: { message: "Too many report requests.", code: "RATE_LIMITED" } },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const { searchParams } = new URL(request.url);
  const rawDays = Number(searchParams.get("days") ?? "30");
  const days = Number.isFinite(rawDays)
    ? Math.min(Math.max(Math.floor(rawDays), 1), 365)
    : 30;
  const format = searchParams.get("format");

  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const db = createSupabaseAdminClient();

  const { data: orders, error } = await db
    .from("orders")
    .select(
      `
      id,
      order_number,
      table_number_snapshot,
      status,
      payment_status,
      total_paise,
      created_at,
      order_items (
        item_name_snapshot,
        quantity,
        line_total_paise
      )
    `
    )
    .gte("created_at", since)
    .order("created_at", { ascending: false });

  if (error) return jsonError("Failed to generate report", 500, "DB_ERROR");

  const rows = orders ?? [];

  if (format === "csv") {
    const csvSafe = (val: string) => {
      const neutralized = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };

    const header = [
      "Order Number",
      "Date (IST)",
      "Table",
      "Status",
      "Payment Status",
      "Total (INR)",
      "Items",
    ].join(",");

    const csvLines = rows.map((o) => {
      const istDate = new Date(o.created_at).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      });
      const itemsText = (o.order_items ?? [])
        .map((i: { item_name_snapshot: string; quantity: number }) => `${i.quantity}x ${i.item_name_snapshot}`)
        .join("; ");
      return [
        csvSafe(o.order_number),
        csvSafe(istDate),
        csvSafe(o.table_number_snapshot),
        csvSafe(o.status),
        csvSafe(o.payment_status),
        (o.total_paise / 100).toFixed(2),
        csvSafe(itemsText),
      ].join(",");
    });

    const csv = [header, ...csvLines].join("\n");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cafeos-orders-${days}d.csv"`,
      },
    });
  }

  let totalSalesPaise = 0;
  let paidSalesPaise = 0;
  let unpaidSalesPaise = 0;
  let validOrderCount = 0;
  const byDay = new Map<string, { date: string; orders: number; salesPaise: number }>();
  const byTable = new Map<string, { table: string; orders: number; salesPaise: number }>();
  const byItem = new Map<string, { name: string; quantity: number; revenuePaise: number }>();

  for (const o of rows) {
    if (o.status === "REJECTED" || o.status === "CANCELLED") continue;
    validOrderCount += 1;
    totalSalesPaise += o.total_paise;
    if (o.payment_status === "PAID") paidSalesPaise += o.total_paise;
    else unpaidSalesPaise += o.total_paise;

    const dayKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(o.created_at));

    const dEntry = byDay.get(dayKey) ?? { date: dayKey, orders: 0, salesPaise: 0 };
    dEntry.orders += 1;
    dEntry.salesPaise += o.total_paise;
    byDay.set(dayKey, dEntry);

    const tEntry = byTable.get(o.table_number_snapshot) ?? {
      table: o.table_number_snapshot,
      orders: 0,
      salesPaise: 0,
    };
    tEntry.orders += 1;
    tEntry.salesPaise += o.total_paise;
    byTable.set(o.table_number_snapshot, tEntry);

    for (const item of o.order_items ?? []) {
      const iEntry = byItem.get(item.item_name_snapshot) ?? {
        name: item.item_name_snapshot,
        quantity: 0,
        revenuePaise: 0,
      };
      iEntry.quantity += item.quantity;
      iEntry.revenuePaise += item.line_total_paise;
      byItem.set(item.item_name_snapshot, iEntry);
    }
  }

  return jsonOk({
    days,
    validOrderCount,
    totalSalesPaise,
    paidSalesPaise,
    unpaidSalesPaise,
    dailyBreakdown: Array.from(byDay.values()).sort((a, b) => b.date.localeCompare(a.date)),
    tableBreakdown: Array.from(byTable.values()).sort((a, b) => b.salesPaise - a.salesPaise),
    topItems: Array.from(byItem.values()).sort((a, b) => b.quantity - a.quantity).slice(0, 15),
  });
}
