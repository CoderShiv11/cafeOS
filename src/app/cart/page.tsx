"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  Trash2,
} from "lucide-react";
import { useCart } from "@/components/customer/CartContext";
import { FoodImage } from "@/components/ui/FoodImage";
import { formatPaise } from "@/lib/business/money";
import { useCafeOpenStatus } from "@/lib/hooks/useCafeOpenStatus";
import { useTablePermission } from "@/lib/hooks/useTablePermission";

export default function CartPage() {
  const router = useRouter();
  const { items, totalPaise, updateQuantity, removeItem, clearCart } = useCart();
  const [tableLabel, setTableLabel] = useState<string | null>(null);
  const { canOrder, closedMessage: closedMsg } = useCafeOpenStatus(true, null);
  const permission = useTablePermission(Boolean(tableLabel));
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  useEffect(() => {
    fetch("/api/session", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (json.data?.session) {
          setTableLabel(
            `${json.data.session.tableDisplayName} (#${json.data.session.tableNumber})`
          );
        } else {
          setTableLabel(null);
        }
      })
      .catch(() => {});
  }, []);

  const handlePlaceOrder = async () => {
    if (submitting || items.length === 0) return;
    if (permission.status !== "approved") {
      setErrorMsg("Staff approval is required before placing an order.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          items: items.map((i) => ({
            menuItemId: i.menuItemId,
            quantity: i.quantity,
            specialInstructions: i.specialInstructions,
          })),
        }),
      });

      const json = await res.json();
      if (!res.ok || json.error) {
        setErrorMsg(json.error?.message ?? "Could not place order. Please try again.");
        if (res.status >= 400 && res.status < 500) {
          idempotencyKeyRef.current = crypto.randomUUID();
        }
        setSubmitting(false);
        return;
      }

      clearCart();
      router.replace(`/order/${json.data.trackingToken}`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Network error while placing your order. Your cart is safe — tap Place Order again to retry safely."
      );
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto min-h-screen max-w-2xl px-4 py-6">
      <div className="flex items-center gap-3">
        <Link
          href="/menu"
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#e7e0d6] bg-white text-stone-700 hover:bg-[#f4efe6]"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <h1 className="text-xl font-bold text-stone-900">Your Order</h1>
      </div>

      {/* Table Confirmation */}
      <div className="mt-5 rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm">
        {tableLabel ? (
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                Ordering For
              </p>
              <p className="text-base font-bold text-stone-900">{tableLabel}</p>
            </div>
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm font-medium text-rose-700">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <span>No active table session. Please scan your table QR code again.</span>
          </div>
        )}
      </div>

      {closedMsg && (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs font-medium text-amber-950">
          {closedMsg}
        </div>
      )}

      {/* Staff Table Approval Banner */}
      {tableLabel && permission.status !== "approved" && (
        <div className="mt-4 space-y-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          {permission.status === "pending" ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <Loader2 className="h-4 w-4 animate-spin text-amber-700" />
                <span>
                  Waiting for staff approval ({Math.floor(permission.secondsRemaining / 60)}m{" "}
                  {String(permission.secondsRemaining % 60).padStart(2, "0")}s)
                </span>
              </div>
            </div>
          ) : permission.status === "rejected" ? (
            <p className="font-semibold text-rose-900">
              Staff did not approve this request. Please ask a staff member.
            </p>
          ) : permission.status === "expired" ? (
            <p className="font-semibold text-amber-950">
              Request timed out. Please ask a staff member or try again.
            </p>
          ) : (
            <p className="font-semibold text-amber-950">
              Staff approval is required for your table before placing an order.
            </p>
          )}

          {permission.requestError && (
            <p className="font-medium text-rose-800">{permission.requestError}</p>
          )}

          {permission.status !== "pending" &&
            permission.status !== "loading" &&
            permission.attemptsRemaining > 0 && (
              <button
                type="button"
                disabled={permission.requesting}
                onClick={() => void permission.requestPermission()}
                className="min-h-[42px] rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014] disabled:opacity-50"
              >
                {permission.requesting
                  ? "Requesting..."
                  : `Request permission (${permission.attemptsRemaining} left)`}
              </button>
            )}
        </div>
      )}

      {errorMsg && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-xs font-medium text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {items.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-[#e7e0d6] bg-white p-10 text-center shadow-sm">
          <p className="text-sm font-semibold text-stone-800">Your cart is empty</p>
          <Link
            href="/menu"
            className="mt-4 inline-flex min-h-[42px] items-center rounded-xl bg-[#4a2c1d] px-5 py-2.5 text-sm font-semibold text-white"
          >
            Browse Menu
          </Link>
        </div>
      ) : (
        <>
          <div className="mt-5 space-y-3">
            {items.map((item) => (
              <div
                key={`${item.menuItemId}-${item.specialInstructions}`}
                className="flex flex-col gap-3 rounded-2xl border border-[#e7e0d6] bg-white p-3.5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <FoodImage
                    src={item.imageUrl}
                    alt={item.name}
                    aspect="square"
                    className="h-14 w-14 shrink-0 rounded-xl"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-stone-900">{item.name}</p>
                    <p className="text-xs text-stone-500">
                      {formatPaise(item.pricePaise)} each
                    </p>
                    {item.specialInstructions && (
                      <p className="mt-0.5 text-xs italic text-[#b45309]">
                        Note: {item.specialInstructions}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[#f4efe6] pt-2.5 sm:border-t-0 sm:pt-0">
                  <div className="flex items-center gap-1.5 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] px-2 py-1">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      onClick={() =>
                        updateQuantity(item.menuItemId, item.specialInstructions, -1)
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-stone-700 hover:bg-white"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[1.25rem] text-center text-xs font-bold">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      onClick={() =>
                        updateQuantity(item.menuItemId, item.specialInstructions, 1)
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-stone-700 hover:bg-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <p className="min-w-[4.5rem] text-right text-sm font-bold text-stone-900">
                    {formatPaise(item.pricePaise * item.quantity)}
                  </p>

                  <button
                    type="button"
                    aria-label="Remove item"
                    onClick={() =>
                      removeItem(item.menuItemId, item.specialInstructions)
                    }
                    className="rounded-lg p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 rounded-2xl border border-[#e7e0d6] bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-base font-bold text-stone-900">
              <span>Grand Total</span>
              <span className="text-lg text-[#4a2c1d]">{formatPaise(totalPaise)}</span>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              Payment is collected at the cafe counter. Final total is verified by the server.
            </p>
          </div>

          {tableLabel &&
            permission.status !== "approved" &&
            permission.status !== "pending" &&
            permission.attemptsRemaining > 0 && (
              <button
                type="button"
                disabled={permission.requesting}
                onClick={() => void permission.requestPermission()}
                className="mt-5 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-amber-700 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-amber-800 active:scale-[0.99] disabled:opacity-50"
              >
                {permission.requesting
                  ? "Requesting Permission..."
                  : `Request Permission (${permission.attemptsRemaining} left)`}
              </button>
            )}

          <button
            type="button"
            disabled={
              submitting ||
              !tableLabel ||
              !canOrder ||
              permission.status !== "approved"
            }
            onClick={handlePlaceOrder}
            className="mt-5 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#4a2c1d] py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-[#382014] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-stone-300"
          >
            {submitting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Placing Order...</span>
              </>
            ) : (
              <span>Place Order • {formatPaise(totalPaise)}</span>
            )}
          </button>
        </>
      )}
    </div>
  );
}
