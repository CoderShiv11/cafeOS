"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Receipt,
} from "lucide-react";
import { formatPaise } from "@/lib/business/money";
import { ORDER_STATUS_META } from "@/lib/business/order-state";
import type { Order } from "@/types/database";

export default function OrderConfirmationPage() {
  const params = useParams<{ token: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null);

  const fetchOrder = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/orders/track?token=${encodeURIComponent(params.token)}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (!res.ok || json.error) {
        setErrorMsg(json.error?.message ?? "Order not found");
        return;
      }
      setOrder(json.data.order);
      setErrorMsg(null);
    } catch {
      setErrorMsg("Unable to load order status");
    } finally {
      setLoading(false);
    }
  }, [params.token]);

  useEffect(() => {
    fetchOrder();
  }, [fetchOrder]);

  const isTerminal =
    order?.status === "SERVED" ||
    order?.status === "REJECTED" ||
    order?.status === "CANCELLED";

  useEffect(() => {
    if (isTerminal) return;
    const interval = setInterval(() => {
      void fetchOrder();
    }, 4000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchOrder();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchOrder, isTerminal]);

  const handleCancelRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelReason.trim() || cancelling) return;
    setCancelling(true);
    setCancelFeedback(null);

    try {
      const res = await fetch("/api/orders/cancel-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trackingToken: params.token,
          reason: cancelReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setCancelFeedback(json.error?.message ?? "Could not submit cancellation request");
      } else {
        setCancelReason("");
        setCancelFeedback("Cancellation request sent to the cafe.");
        await fetchOrder();
      }
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6">
        <Loader2 className="h-8 w-8 animate-spin text-[#4a2c1d]" />
        <p className="mt-3 text-sm text-stone-600">Loading your order...</p>
      </main>
    );
  }

  if (errorMsg || !order) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <AlertCircle className="h-10 w-10 text-rose-600" />
        <h1 className="mt-3 text-lg font-bold text-stone-900">Order Unavailable</h1>
        <p className="mt-1 text-sm text-stone-600">{errorMsg}</p>
        <Link
          href="/menu"
          className="mt-5 rounded-xl bg-[#4a2c1d] px-5 py-2.5 text-sm font-semibold text-white"
        >
          Back to Menu
        </Link>
      </main>
    );
  }

  const meta = ORDER_STATUS_META[order.status];
  const isRejectedOrCancelled =
    order.status === "REJECTED" || order.status === "CANCELLED";
  const pendingCancel = order.cancellation_requests?.find((c) => c.status === "PENDING");

  return (
    <div className="mx-auto min-h-screen max-w-xl px-4 py-6">
      <div className="animate-fade-up">
        <p className="text-xs font-bold uppercase tracking-wider text-[#b45309]">
          Order Confirmation
        </p>
        <h1 className="text-2xl font-bold text-stone-900">{order.order_number}</h1>
      </div>

      {/* Confirmation Card */}
      <div className="mt-4 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isRejectedOrCancelled ? (
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${meta.badgeClass}`}
            >
              {meta.label}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Order Confirmed
            </span>
          )}
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${
              order.payment_status === "PAID"
                ? "bg-emerald-100 text-emerald-800"
                : "bg-[#f4efe6] text-stone-700"
            }`}
          >
            {order.payment_status === "PAID" ? "PAID AT COUNTER" : "UNPAID (PAY AT COUNTER)"}
          </span>
        </div>

        {isRejectedOrCancelled ? (
          <p className="mt-3 text-sm font-medium text-stone-800">{meta.description}</p>
        ) : order.status === "SERVED" ? (
          <p className="mt-3 text-base font-semibold text-stone-900">
            Your order has been served. Enjoy!
          </p>
        ) : (
          <div className="mt-3.5 flex items-center gap-3 rounded-xl bg-[#f4efe6] p-3.5 text-[#4a2c1d]">
            <Clock className="h-5 w-5 shrink-0 text-[#b45309]" />
            <p className="text-sm font-bold">
              Your order will be done in 10–15 minutes.
            </p>
          </div>
        )}

        <p className="mt-3 text-xs font-medium text-stone-500">
          Table #{order.table_number_snapshot}
        </p>

        {order.rejection_reason && (
          <p className="mt-3 rounded-xl bg-rose-50 p-3 text-xs font-medium text-rose-900">
            Reason: {order.rejection_reason}
          </p>
        )}
        {order.cancellation_reason && (
          <p className="mt-3 rounded-xl bg-rose-50 p-3 text-xs font-medium text-rose-900">
            Cancellation Reason: {order.cancellation_reason}
          </p>
        )}
      </div>

      {/* Items */}
      <div className="mt-4 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
          <Receipt className="h-4 w-4 text-[#4a2c1d]" />
          <span>Ordered Items</span>
        </div>
        <div className="mt-3 divide-y divide-[#f4efe6]">
          {(order.order_items ?? []).map((item) => (
            <div key={item.id} className="flex items-start justify-between py-2.5 text-sm">
              <div>
                <p className="font-medium text-stone-900">
                  {item.quantity} × {item.item_name_snapshot}
                </p>
                {item.special_instructions && (
                  <p className="text-xs italic text-stone-500">
                    {item.special_instructions}
                  </p>
                )}
              </div>
              <p className="font-semibold text-stone-900">
                {formatPaise(item.line_total_paise)}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-[#e7e0d6] pt-3 text-base font-bold text-stone-900">
          <span>Total</span>
          <span className="text-[#4a2c1d]">{formatPaise(order.total_paise)}</span>
        </div>
      </div>

      {/* Cancellation Request (only while NEW) */}
      {order.status === "NEW" && (
        <div className="mt-4 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
          {pendingCancel ? (
            <div className="flex items-center gap-2 text-xs font-medium text-amber-900">
              <Clock className="h-4 w-4 shrink-0" />
              <span>
                Cancellation request pending review: &ldquo;{pendingCancel.reason}&rdquo;
              </span>
            </div>
          ) : (
            <form onSubmit={handleCancelRequest} className="space-y-3">
              <p className="text-xs font-semibold text-stone-700">
                Need to cancel? (Available before the cafe accepts your order)
              </p>
              <input
                type="text"
                required
                maxLength={300}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancellation..."
                className="min-h-[42px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
              />
              {cancelFeedback && (
                <p className="text-xs font-medium text-[#b45309]">{cancelFeedback}</p>
              )}
              <button
                type="submit"
                disabled={cancelling}
                className="min-h-[40px] rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100"
              >
                {cancelling ? "Submitting..." : "Request Cancellation"}
              </button>
            </form>
          )}
        </div>
      )}

      <div className="mt-6 flex items-center justify-end text-xs">
        <Link href="/menu" className="font-semibold text-[#4a2c1d] underline">
          Order More Items
        </Link>
      </div>
    </div>
  );
}
