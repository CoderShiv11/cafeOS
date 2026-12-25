"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { formatPaise } from "@/lib/business/money";

interface ReportData {
  days: number;
  validOrderCount: number;
  totalSalesPaise: number;
  paidSalesPaise: number;
  unpaidSalesPaise: number;
  dailyBreakdown: { date: string; orders: number; salesPaise: number }[];
  tableBreakdown: { table: string; orders: number; salesPaise: number }[];
  topItems: { name: string; quantity: number; revenuePaise: number }[];
}

export default function AdminReportsPage() {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<ReportData | null>(null);

  useEffect(() => {
    fetch(`/api/admin/reports?days=${days}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (json.data) setReport(json.data);
      });
  }, [days]);

  const maxItemQty = Math.max(
    1,
    ...(report?.topItems.map((i) => i.quantity) ?? [1])
  );
  const maxTableSales = Math.max(
    1,
    ...(report?.tableBreakdown.map((t) => t.salesPaise) ?? [1])
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-stone-900">Sales &amp; Order Reports</h1>
        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[40px] rounded-xl border border-[#e7e0d6] bg-white px-3 py-2 text-xs font-semibold"
          >
            <option value={1}>Today / Last 24h</option>
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
          </select>
          <a
            href={`/api/admin/reports?days=${days}&format=csv`}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014]"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
        </div>
      </div>

      {!report ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-2xl border border-[#e7e0d6] bg-white"
            />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
            <div className="rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-stone-500">Valid Orders</p>
              <p className="mt-1 text-2xl font-bold text-stone-900">
                {report.validOrderCount}
              </p>
            </div>
            <div className="rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-stone-500">Total Sales</p>
              <p className="mt-1 text-2xl font-bold text-[#4a2c1d]">
                {formatPaise(report.totalSalesPaise)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-stone-500">Paid at Counter</p>
              <p className="mt-1 text-2xl font-bold text-emerald-700">
                {formatPaise(report.paidSalesPaise)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-stone-500">Unpaid</p>
              <p className="mt-1 text-2xl font-bold text-[#b45309]">
                {formatPaise(report.unpaidSalesPaise)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-stone-900">Best-Selling Items</h2>
              {report.topItems.length === 0 ? (
                <p className="mt-3 text-xs text-stone-500">No item sales yet.</p>
              ) : (
                <div className="mt-4 space-y-3 text-sm">
                  {report.topItems.map((i) => (
                    <div key={i.name} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span className="truncate text-stone-800">
                          {i.name} ({i.quantity} sold)
                        </span>
                        <span className="shrink-0 text-[#4a2c1d]">
                          {formatPaise(i.revenuePaise)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#f4efe6]">
                        <div
                          className="h-full rounded-full bg-[#4a2c1d]"
                          style={{
                            width: `${Math.max(6, Math.round((i.quantity / maxItemQty) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-stone-900">Orders by Table</h2>
              {report.tableBreakdown.length === 0 ? (
                <p className="mt-3 text-xs text-stone-500">No table orders yet.</p>
              ) : (
                <div className="mt-4 space-y-3 text-sm">
                  {report.tableBreakdown.map((t) => (
                    <div key={t.table} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span className="text-stone-800">
                          Table #{t.table} ({t.orders} orders)
                        </span>
                        <span className="text-[#4a2c1d]">
                          {formatPaise(t.salesPaise)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#f4efe6]">
                        <div
                          className="h-full rounded-full bg-[#b45309]"
                          style={{
                            width: `${Math.max(6, Math.round((t.salesPaise / maxTableSales) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
