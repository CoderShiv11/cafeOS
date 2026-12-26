"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCircle2,
  Power,
  RefreshCw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatPaise } from "@/lib/business/money";
import { ORDER_STATUS_META } from "@/lib/business/order-state";
import type { Order, OrderStatus } from "@/types/database";

interface SummaryStats {
  totalToday: number;
  newCount: number;
  acceptedCount: number;
  preparingCount: number;
  readyCount: number;
  servedCount: number;
  unpaidCount: number;
  totalSalesPaise: number;
}

interface PendingPermissionRequest {
  id: string;
  table_id: string;
  session_id: string;
  status: string;
  created_at: string;
  expires_at: string;
  cafe_tables?: {
    table_number?: string;
    display_name?: string;
  } | null;
  ordering_sessions?: {
    created_at?: string;
  } | null;
}

function formatRemainingTime(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.max(
    0,
    Math.ceil((new Date(expiresAtIso).getTime() - nowMs) / 1000)
  );
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

function formatElapsedAgo(iso: string, nowMs: number): string {
  const diffSec = Math.max(
    0,
    Math.floor((nowMs - new Date(iso).getTime()) / 1000)
  );
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

function playTwoToneChime(ctx: AudioContext) {
  try {
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: 0, dur: 0.16 },
      { freq: 1174.66, start: 0.16, dur: 0.28 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.25, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Ignore audio errors
  }
}

function playPermissionAlertSound(ctx: AudioContext) {
  try {
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const notes = [
      { freq: 587.33, start: 0, dur: 0.14 },
      { freq: 783.99, start: 0.15, dur: 0.14 },
      { freq: 987.77, start: 0.3, dur: 0.24 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.28, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Ignore audio errors
  }
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState<SummaryStats | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [paymentFilter, setPaymentFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [muted, setMuted] = useState(false);
  const [realtimeOk, setRealtimeOk] = useState(true);
  const [newOrderAlert, setNewOrderAlert] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isAcceptingOrders, setIsAcceptingOrders] = useState<boolean | null>(null);
  const [togglingCafe, setTogglingCafe] = useState(false);
  const [permissionRequests, setPermissionRequests] = useState<
    PendingPermissionRequest[]
  >([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const knownIdsRef = useRef<Set<string>>(new Set());
  const knownPermIdsRef = useRef<Set<string>>(new Set());
  const initialLoadedRef = useRef(false);
  const initialPermLoadedRef = useRef(false);
  const permSoundUntilRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const ensureAudioUnlocked = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === "suspended") {
        void audioCtxRef.current.resume();
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const triggerChime = useCallback(() => {
    if (mutedRef.current) return;
    const ctx = ensureAudioUnlocked();
    if (ctx) playTwoToneChime(ctx);
  }, [ensureAudioUnlocked]);

  const triggerPermissionSound = useCallback(() => {
    if (mutedRef.current) return;
    const ctx = ensureAudioUnlocked();
    if (ctx) playPermissionAlertSound(ctx);
  }, [ensureAudioUnlocked]);

  useEffect(() => {
    const unlock = () => {
      ensureAudioUnlocked();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [ensureAudioUnlocked]);

  const fetchOrders = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "ALL") params.set("status", statusFilter);
    if (paymentFilter !== "ALL") params.set("paymentStatus", paymentFilter);
    if (search.trim()) params.set("search", search.trim());

    try {
      const res = await fetch(`/api/admin/orders?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.data) {
        const list: Order[] = json.data.orders ?? [];
        // Deduplicate by order.id
        const deduped = Array.from(new Map(list.map((o) => [o.id, o])).values());
        setOrders(deduped);
        setSummary(json.data.summary);

        let newlyArrived: Order | null = null;
        for (const o of deduped) {
          if (!knownIdsRef.current.has(o.id)) {
            knownIdsRef.current.add(o.id);
            if (initialLoadedRef.current && o.status === "NEW" && !newlyArrived) {
              newlyArrived = o;
            }
          }
        }
        initialLoadedRef.current = true;

        if (newlyArrived) {
          setNewOrderAlert(
            `New order ${newlyArrived.order_number} from Table #${newlyArrived.table_number_snapshot}`
          );
          triggerChime();
        }
      }
    } catch {
      // Keep existing state on transient error
    }
  }, [statusFilter, paymentFilter, search, triggerChime]);

  const fetchCafeToggleStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/settings", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.data?.settings) {
        setIsAcceptingOrders(Boolean(json.data.settings.is_accepting_orders));
      }
    } catch {
      // Keep existing state on transient network error
    }
  }, []);

  const fetchPermissionRequests = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/permission-requests", {
        cache: "no-store",
      });
      const json = await res.json();
      if (res.ok && json.data?.requests) {
        const list = json.data.requests as PendingPermissionRequest[];
        let hasNewPerm = false;
        for (const r of list) {
          if (!knownPermIdsRef.current.has(r.id)) {
            knownPermIdsRef.current.add(r.id);
            if (initialPermLoadedRef.current) {
              hasNewPerm = true;
            }
          }
        }
        initialPermLoadedRef.current = true;
        if (hasNewPerm) {
          permSoundUntilRef.current = Date.now() + 20_000;
          triggerPermissionSound();
        }
        setPermissionRequests(list);
      }
    } catch {
      // Keep existing state on transient error
    }
  }, [triggerPermissionSound]);

  useEffect(() => {
    fetchOrders();
    void fetchCafeToggleStatus();
    void fetchPermissionRequests();
  }, [fetchOrders, fetchCafeToggleStatus, fetchPermissionRequests]);

  useEffect(() => {
    const ticker = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      setPermissionRequests((prev) =>
        prev.filter((r) => new Date(r.expires_at).getTime() > current)
      );
    }, 1000);
    return () => clearInterval(ticker);
  }, []);

  useEffect(() => {
    const pollTimer = setInterval(() => {
      void fetchPermissionRequests();
    }, 3000);
    return () => clearInterval(pollTimer);
  }, [fetchPermissionRequests]);

  // Keep chiming every 2.5s while any NEW (unaccepted) order exists, until accepted or muted
  const hasNewOrders =
    (summary?.newCount ?? 0) > 0 || orders.some((o) => o.status === "NEW");

  useEffect(() => {
    if (!hasNewOrders || muted) return;
    const interval = setInterval(() => {
      triggerChime();
    }, 2500);
    return () => clearInterval(interval);
  }, [hasNewOrders, muted, triggerChime]);

  // Play distinct permission-request alert for 20s while pending requests exist
  const hasPendingPermissions = permissionRequests.length > 0;
  useEffect(() => {
    if (!hasPendingPermissions || muted) return;
    const interval = setInterval(() => {
      if (Date.now() < permSoundUntilRef.current) {
        triggerPermissionSound();
      }
    }, 2500);
    return () => clearInterval(interval);
  }, [hasPendingPermissions, muted, triggerPermissionSound]);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    const channel = supabase
      .channel("admin-live-orders")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const newRow = payload.new as { id?: string; order_number?: string; table_number_snapshot?: string };
            if (newRow.id && !knownIdsRef.current.has(newRow.id)) {
              knownIdsRef.current.add(newRow.id);
              setNewOrderAlert(
                `New order ${newRow.order_number ?? ""} from Table #${newRow.table_number_snapshot ?? ""}`
              );
              triggerChime();
            }
          }
          // Always re-fetch from PostgreSQL (source of truth) for full order_items & summary
          void fetchOrders();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cancellation_requests" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            setNewOrderAlert("A customer requested order cancellation!");
            triggerChime();
          }
          void fetchOrders();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "table_permission_requests" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as { id?: string } | null;
            if (row?.id) knownPermIdsRef.current.add(row.id);
            permSoundUntilRef.current = Date.now() + 20_000;
            setNewOrderAlert("A table is requesting permission to order!");
            triggerPermissionSound();
          }
          void fetchPermissionRequests();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "cafe_settings" },
        (payload) => {
          const row = payload.new as { is_accepting_orders?: boolean } | null;
          if (typeof row?.is_accepting_orders === "boolean") {
            setIsAcceptingOrders(row.is_accepting_orders);
          }
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeOk(true);
          void fetchOrders(); // Catch up any missed orders upon (re)connect
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setRealtimeOk(false);
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === "visible") void fetchOrders();
    };
    const handleOnline = () => void fetchOrders();

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);

    // Safety fallback poll every 10s if Realtime drops
    const fallback = setInterval(() => {
      void fetchOrders();
    }, 10_000);

    return () => {
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      void supabase.removeChannel(channel);
    };
  }, [fetchOrders, fetchPermissionRequests, triggerChime, triggerPermissionSound]);

  const handleStatusChange = async (
    order: Order,
    newStatus: OrderStatus,
    requireReason = false
  ) => {
    let reason: string | undefined;
    if (requireReason) {
      const input = window.prompt(`Enter reason to mark ${order.order_number} as ${newStatus}:`);
      if (!input || !input.trim()) return;
      reason = input.trim();
    }

    setBusyId(order.id);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: newStatus,
          expectedVersion: order.version,
          reason,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(json.error?.message ?? "Failed to update status");
      }
      await fetchOrders();
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkPaid = async (order: Order) => {
    if (!window.confirm(`Confirm counter payment received for ${order.order_number} (${formatPaise(order.total_paise)})?`)) {
      return;
    }
    setBusyId(order.id);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/payment`, {
        method: "PATCH",
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(json.error?.message ?? "Failed to mark paid");
      }
      await fetchOrders();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteOrder = async (order: Order) => {
    if (
      !window.confirm(
        `Delete order ${order.order_number} (Table #${order.table_number_snapshot})? This permanently removes it from orders and reports.`
      )
    ) {
      return;
    }
    setBusyId(order.id);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(json.error?.message ?? "Failed to delete order");
      }
      await fetchOrders();
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewCancel = async (
    requestId: string,
    decision: "APPROVED" | "REJECTED"
  ) => {
    setBusyId(requestId);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/cancellations/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(json.error?.message ?? "Failed to review cancellation");
      }
      await fetchOrders();
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleCafeOrders = async () => {
    if (togglingCafe || isAcceptingOrders === null) return;
    const nextValue = !isAcceptingOrders;
    setTogglingCafe(true);
    setActionError(null);
    try {
      const res = await fetch("/api/admin/settings/toggle", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_accepting_orders: nextValue }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(
          json.error?.message ?? "Failed to update Cafe ON/OFF status"
        );
        return;
      }
      setIsAcceptingOrders(Boolean(json.data?.is_accepting_orders));
    } catch {
      setActionError("Network error while updating Cafe ON/OFF status.");
    } finally {
      setTogglingCafe(false);
    }
  };

  const handleDecidePermission = async (
    requestId: string,
    decision: "approved" | "rejected"
  ) => {
    setBusyId(requestId);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/permission-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(
          json.error?.message ?? "Failed to process permission request"
        );
      }
      await fetchPermissionRequests();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pending Table Permission Requests */}
      {permissionRequests.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-amber-950">
              Pending Table Permission Requests ({permissionRequests.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {permissionRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-white p-3.5 shadow-sm sm:flex-row sm:items-center"
              >
                <div className="space-y-0.5 text-xs">
                  <p className="text-sm font-bold text-stone-900">
                    Table #{req.cafe_tables?.table_number ?? "?"}{" "}
                    {req.cafe_tables?.display_name
                      ? `(${req.cafe_tables.display_name})`
                      : ""}
                  </p>
                  <p className="text-stone-600">
                    Requested:{" "}
                    {new Date(req.created_at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}{" "}
                    • Session started:{" "}
                    {req.ordering_sessions?.created_at
                      ? formatElapsedAgo(req.ordering_sessions.created_at, nowMs)
                      : "recently"}
                  </p>
                  <p className="font-semibold text-amber-800">
                    Expires in: {formatRemainingTime(req.expires_at, nowMs)}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === req.id}
                    onClick={() => void handleDecidePermission(req.id, "approved")}
                    className="min-h-[40px] rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busyId === req.id}
                    onClick={() => void handleDecidePermission(req.id, "rejected")}
                    className="min-h-[40px] rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Manual Cafe ON/OFF Control */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 shadow-sm ${
          isAcceptingOrders
            ? "border-emerald-300 bg-emerald-50"
            : "border-rose-300 bg-rose-50"
        }`}
      >
        <div className="flex items-center gap-3">
          <span
            className={`flex h-10 w-10 items-center justify-center rounded-xl text-white ${
              isAcceptingOrders ? "bg-emerald-700" : "bg-rose-700"
            }`}
          >
            <Power className="h-5 w-5" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-stone-600">
              Manual Cafe Ordering Control
            </p>
            <p className="text-sm font-bold text-stone-900">
              {isAcceptingOrders === null
                ? "Loading status..."
                : isAcceptingOrders
                  ? "Cafe is ON — Accepting New Orders"
                  : "Cafe is OFF — Not Accepting New Orders"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggleCafeOrders}
          disabled={togglingCafe || isAcceptingOrders === null}
          className={`min-h-[44px] rounded-xl px-5 py-2.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-60 ${
            isAcceptingOrders
              ? "bg-rose-700 hover:bg-rose-800"
              : "bg-emerald-700 hover:bg-emerald-800"
          }`}
        >
          {togglingCafe
            ? "Updating..."
            : isAcceptingOrders
              ? "Turn Cafe OFF"
              : "Turn Cafe ON"}
        </button>
      </div>

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">Live Order Dashboard</h1>
          <div className="mt-0.5 flex items-center gap-2 text-xs">
            {realtimeOk ? (
              <span className="flex items-center gap-1 text-emerald-700 font-medium">
                <Wifi className="h-3.5 w-3.5" /> Live connected
              </span>
            ) : (
              <span className="flex items-center gap-1 text-amber-700 font-medium">
                <WifiOff className="h-3.5 w-3.5" /> Reconnecting (auto-sync active)
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              const ctx = ensureAudioUnlocked();
              if (ctx) playTwoToneChime(ctx);
            }}
            className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            Test Sound
          </button>
          <button
            onClick={() => {
              ensureAudioUnlocked();
              setMuted((m) => !m);
            }}
            className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span>{muted ? "Sound Muted" : "Sound On"}</span>
          </button>
          <button
            onClick={fetchOrders}
            className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* New Order Alert Banner */}
      {newOrderAlert && (
        <div className="flex items-center justify-between rounded-xl border border-amber-400 bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-950">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 animate-bounce" />
            <span>{newOrderAlert}</span>
          </div>
          <button
            onClick={() => setNewOrderAlert(null)}
            className="text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Prominent Pending Cancellation Requests Banner */}
      {orders
        .flatMap((o) =>
          (o.cancellation_requests ?? [])
            .filter((c) => c.status === "PENDING")
            .map((c) => ({ order: o, req: c }))
        )
        .map(({ order, req }) => (
          <div
            key={req.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-950"
          >
            <div>
              <p className="font-bold">
                Cancellation Request — {order.order_number} (Table #{order.table_number_snapshot})
              </p>
              <p className="mt-0.5 text-rose-900">Reason: &ldquo;{req.reason}&rdquo;</p>
            </div>
            <div className="flex gap-2">
              <button
                disabled={busyId === req.id}
                onClick={() => handleReviewCancel(req.id, "APPROVED")}
                className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-600"
              >
                Approve Cancel
              </button>
              <button
                disabled={busyId === req.id}
                onClick={() => handleReviewCancel(req.id, "REJECTED")}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-semibold text-stone-700 hover:bg-stone-50"
              >
                Reject Request
              </button>
            </div>
          </div>
        ))}

      {actionError && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900">
          {actionError}
        </div>
      )}

      {/* Overview Stats */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {[
            { label: "Today", val: summary.totalToday },
            { label: "New", val: summary.newCount, highlight: summary.newCount > 0 },
            { label: "Accepted", val: summary.acceptedCount },
            { label: "Preparing", val: summary.preparingCount },
            { label: "Ready", val: summary.readyCount },
            { label: "Served", val: summary.servedCount },
            { label: "Unpaid", val: summary.unpaidCount },
            { label: "Sales Today", val: formatPaise(summary.totalSalesPaise) },
          ].map((stat) => (
            <div
              key={stat.label}
              className={`rounded-xl border p-3 ${
                stat.highlight
                  ? "border-amber-400 bg-amber-50"
                  : "border-stone-200 bg-white"
              }`}
            >
              <p className="text-[11px] font-medium text-stone-500">{stat.label}</p>
              <p className="mt-1 text-lg font-bold text-stone-900">{stat.val}</p>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order # or table #..."
            className="w-full rounded-xl border border-stone-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-amber-800 focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">All Statuses</option>
          <option value="NEW">New</option>
          <option value="ACCEPTED">Accepted</option>
          <option value="PREPARING">Preparing</option>
          <option value="READY">Ready</option>
          <option value="SERVED">Served</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
        </select>

        <select
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value)}
          className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">All Payments</option>
          <option value="UNPAID">Unpaid</option>
          <option value="PAID">Paid</option>
        </select>
      </div>

      {/* Order Cards */}
      {orders.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
          No orders match the current filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {orders.map((order) => {
            const meta = ORDER_STATUS_META[order.status];
            const pendingCancel = order.cancellation_requests?.find(
              (c) => c.status === "PENDING"
            );
            const isBusy = busyId === order.id;

            return (
              <div
                key={order.id}
                className={`flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-sm ${
                  order.status === "NEW"
                    ? "border-amber-400 ring-1 ring-amber-300"
                    : "border-stone-200"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-stone-900">
                        {order.order_number}
                      </p>
                      <p className="text-xs font-semibold text-amber-900">
                        Table #{order.table_number_snapshot} •{" "}
                        {new Date(order.created_at).toLocaleTimeString("en-IN", {
                          timeZone: "Asia/Kolkata",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  {/* Items */}
                  <ul className="mt-3 divide-y divide-stone-100 border-y border-stone-100 py-1 text-xs">
                    {(order.order_items ?? []).map((item) => (
                      <li key={item.id} className="py-1.5">
                        <div className="flex justify-between font-medium text-stone-900">
                          <span>
                            {item.quantity} × {item.item_name_snapshot}
                          </span>
                          <span>{formatPaise(item.line_total_paise)}</span>
                        </div>
                        {item.special_instructions && (
                          <p className="text-[11px] italic text-amber-900">
                            Note: {item.special_instructions}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>

                  <div className="mt-2.5 flex items-center justify-between text-sm font-bold text-stone-900">
                    <span>Total</span>
                    <span>{formatPaise(order.total_paise)}</span>
                  </div>

                  {/* Pending Customer Cancellation Request */}
                  {pendingCancel && (
                    <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs">
                      <p className="font-semibold text-amber-950">
                        Customer Cancellation Request:
                      </p>
                      <p className="mt-0.5 text-amber-900">&ldquo;{pendingCancel.reason}&rdquo;</p>
                      <div className="mt-2 flex gap-2">
                        <button
                          disabled={busyId === pendingCancel.id}
                          onClick={() => handleReviewCancel(pendingCancel.id, "APPROVED")}
                          className="rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Approve Cancel
                        </button>
                        <button
                          disabled={busyId === pendingCancel.id}
                          onClick={() => handleReviewCancel(pendingCancel.id, "REJECTED")}
                          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-700"
                        >
                          Reject Request
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="mt-4 space-y-2 border-t border-stone-100 pt-3">
                  <div className="flex flex-wrap gap-1.5">
                    {order.status === "NEW" && (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => handleStatusChange(order, "ACCEPTED")}
                          className="min-h-[40px] flex-1 rounded-xl bg-[#4a2c1d] px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#382014]"
                        >
                          Accept
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => handleStatusChange(order, "REJECTED", true)}
                          className="min-h-[40px] rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {["ACCEPTED", "PREPARING", "READY"].includes(order.status) && (
                      <button
                        disabled={isBusy}
                        onClick={() => handleStatusChange(order, "SERVED")}
                        className="min-h-[40px] flex-1 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-600"
                      >
                        Done
                      </button>
                    )}
                    {["ACCEPTED", "PREPARING"].includes(order.status) && (
                      <button
                        disabled={isBusy}
                        onClick={() => handleStatusChange(order, "CANCELLED", true)}
                        className="min-h-[40px] rounded-xl border border-[#e7e0d6] px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-[#f4efe6]"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      disabled={isBusy}
                      title="Delete Order"
                      aria-label={`Delete order ${order.order_number}`}
                      onClick={() => handleDeleteOrder(order)}
                      className="ml-auto inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>

                  {/* Counter Payment */}
                  {!["REJECTED", "CANCELLED"].includes(order.status) && (
                    <div className="flex items-center justify-between pt-1">
                      <span
                        className={`text-xs font-bold ${
                          order.payment_status === "PAID"
                            ? "text-emerald-700"
                            : "text-amber-800"
                        }`}
                      >
                        {order.payment_status === "PAID" ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5" /> PAID
                          </span>
                        ) : (
                          "UNPAID"
                        )}
                      </span>
                      {order.payment_status === "UNPAID" && (
                        <button
                          disabled={isBusy}
                          onClick={() => handleMarkPaid(order)}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600"
                        >
                          Mark Paid
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
