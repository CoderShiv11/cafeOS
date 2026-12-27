"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Power,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatPaise } from "@/lib/business/money";
import { ORDER_STATUS_META } from "@/lib/business/order-state";
import type { ManualOverrideMode, Order, OrderStatus } from "@/types/database";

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

interface CafeOpenStatusDto {
  isOpen: boolean;
  canOrder: boolean;
  mode: ManualOverrideMode;
  reason: string;
  message: string;
  nextOpeningText: string | null;
}

interface ActiveAlert {
  entityId: string;
  kind: "permission" | "order" | "cancel";
  message: string;
}

const NOTIFIED_PERM_STORAGE_KEY = "cafeos_notified_perm_ids_v1";
const NOTIFIED_ORDER_STORAGE_KEY = "cafeos_notified_order_ids_v1";
const MAX_PERSISTED_IDS = 250;

function loadPersistedIds(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"));
    }
  } catch {
    // Ignore storage errors
  }
  return new Set();
}

function savePersistedIds(key: string, set: Set<string>): void {
  try {
    const arr = Array.from(set).slice(-MAX_PERSISTED_IDS);
    window.localStorage.setItem(key, JSON.stringify(arr));
  } catch {
    // Ignore storage errors
  }
}

function formatSessionTag(sessionId: string | undefined): string {
  if (!sessionId) return "Session #UNKNOWN";
  return `Session #${sessionId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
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

function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-label="Loading order panel">
      <div className="h-20 rounded-2xl border border-stone-200 bg-stone-100" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div
            key={idx}
            className="h-16 rounded-xl border border-stone-200 bg-stone-100"
          />
        ))}
      </div>
      <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
        <div className="h-5 w-48 rounded bg-stone-200" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="h-24 rounded-xl bg-stone-100" />
          <div className="h-24 rounded-xl bg-stone-100" />
        </div>
      </div>
      <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
        <div className="h-5 w-44 rounded bg-stone-200" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="h-56 rounded-2xl bg-stone-100" />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState<SummaryStats | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [paymentFilter, setPaymentFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [muted, setMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [realtimeOk, setRealtimeOk] = useState(true);
  const [activeAlert, setActiveAlert] = useState<ActiveAlert | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [cafeStatus, setCafeStatus] = useState<CafeOpenStatusDto | null>(null);
  const [cafeTimezone, setCafeTimezone] = useState<string>("Asia/Kolkata");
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
  const refreshInFlightRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Hydrate persisted notified IDs so page refreshes never replay old notifications
  useEffect(() => {
    knownPermIdsRef.current = loadPersistedIds(NOTIFIED_PERM_STORAGE_KEY);
    knownIdsRef.current = loadPersistedIds(NOTIFIED_ORDER_STORAGE_KEY);
  }, []);

  const ensureAudioUnlocked = useCallback(async (): Promise<AudioContext | null> => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === "suspended") {
        await audioCtxRef.current.resume();
      }
      const unlocked = audioCtxRef.current.state === "running";
      setAudioUnlocked(unlocked);
      return unlocked ? audioCtxRef.current : null;
    } catch {
      return null;
    }
  }, []);

  const triggerChime = useCallback(() => {
    if (mutedRef.current) return;
    void ensureAudioUnlocked().then((ctx) => {
      if (ctx) playTwoToneChime(ctx);
    });
  }, [ensureAudioUnlocked]);

  const triggerPermissionSound = useCallback(() => {
    if (mutedRef.current) return;
    void ensureAudioUnlocked().then((ctx) => {
      if (ctx) playPermissionAlertSound(ctx);
    });
  }, [ensureAudioUnlocked]);

  useEffect(() => {
    const unlock = () => {
      void ensureAudioUnlocked();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [ensureAudioUnlocked]);

  const fetchOrders = useCallback(
    async (opts?: { throwOnError?: boolean }): Promise<boolean> => {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (paymentFilter !== "ALL") params.set("paymentStatus", paymentFilter);
      if (search.trim()) params.set("search", search.trim());

      try {
        const res = await fetch(`/api/admin/orders?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok || json.error || !json.data) {
          const msg = json.error?.message ?? "Failed to fetch latest orders.";
          if (opts?.throwOnError) throw new Error(msg);
          setActionError(msg);
          return false;
        }

        const list: Order[] = json.data.orders ?? [];
        const deduped = Array.from(new Map(list.map((o) => [o.id, o])).values());
        setOrders(deduped);
        setSummary(json.data.summary);

        let newlyArrived: Order | null = null;
        let idsChanged = false;
        for (const o of deduped) {
          if (!knownIdsRef.current.has(o.id)) {
            knownIdsRef.current.add(o.id);
            idsChanged = true;
            if (initialLoadedRef.current && o.status === "NEW" && !newlyArrived) {
              newlyArrived = o;
            }
          }
        }
        if (idsChanged) {
          savePersistedIds(NOTIFIED_ORDER_STORAGE_KEY, knownIdsRef.current);
        }
        initialLoadedRef.current = true;

        if (newlyArrived) {
          setActiveAlert({
            entityId: newlyArrived.id,
            kind: "order",
            message: `New order ${newlyArrived.order_number} from Table #${newlyArrived.table_number_snapshot}`,
          });
          triggerChime();
        }
        return true;
      } catch (err) {
        if (opts?.throwOnError) throw err;
        setActionError(
          err instanceof Error
            ? err.message
            : "Network error while fetching latest orders."
        );
        return false;
      }
    },
    [statusFilter, paymentFilter, search, triggerChime]
  );

  const fetchCafeToggleStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/settings", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.data?.openStatus) {
        setCafeStatus(json.data.openStatus as CafeOpenStatusDto);
      }
      if (res.ok && json.data?.settings?.timezone) {
        setCafeTimezone(String(json.data.settings.timezone));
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
        let newlyArrived: PendingPermissionRequest | null = null;
        let idsChanged = false;
        for (const r of list) {
          if (!knownPermIdsRef.current.has(r.id)) {
            knownPermIdsRef.current.add(r.id);
            idsChanged = true;
            if (initialPermLoadedRef.current && r.status === "pending" && !newlyArrived) {
              newlyArrived = r;
            }
          }
        }
        if (idsChanged) {
          savePersistedIds(NOTIFIED_PERM_STORAGE_KEY, knownPermIdsRef.current);
        }
        initialPermLoadedRef.current = true;

        if (newlyArrived) {
          setActiveAlert({
            entityId: newlyArrived.id,
            kind: "permission",
            message: `New order request from Table #${newlyArrived.cafe_tables?.table_number ?? "?"} (${formatSessionTag(newlyArrived.session_id)})`,
          });
          triggerPermissionSound();
        }
        setPermissionRequests(list);
      }
    } catch {
      // Keep existing state on transient error
    }
  }, [triggerPermissionSound]);

  const handleRefresh = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setRefreshing(true);
    setActionError(null);
    try {
      const ok = await fetchOrders();
      await Promise.all([fetchPermissionRequests(), fetchCafeToggleStatus()]);
      if (ok) {
        setLoadError(null);
      }
    } finally {
      refreshInFlightRef.current = false;
      setRefreshing(false);
    }
  }, [fetchOrders, fetchPermissionRequests, fetchCafeToggleStatus]);

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      setLoadError(null);
      void fetchCafeToggleStatus();
      void fetchPermissionRequests();
      try {
        await fetchOrders({ throwOnError: true });
      } catch (err) {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Unable to load orders. Please check your connection and retry."
          );
        }
      } finally {
        if (active) setInitialLoading(false);
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [fetchOrders, fetchCafeToggleStatus, fetchPermissionRequests]);

  useEffect(() => {
    const scheduleRefreshTimer = setInterval(() => {
      void fetchCafeToggleStatus();
    }, 30_000);
    return () => clearInterval(scheduleRefreshTimer);
  }, [fetchCafeToggleStatus]);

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

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    const channel = supabase
      .channel("admin-live-orders")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const newRow = payload.new as {
              id?: string;
              status?: string;
              order_number?: string;
              table_number_snapshot?: string;
            };
            if (
              newRow.id &&
              newRow.status === "NEW" &&
              !knownIdsRef.current.has(newRow.id)
            ) {
              knownIdsRef.current.add(newRow.id);
              savePersistedIds(NOTIFIED_ORDER_STORAGE_KEY, knownIdsRef.current);
              setActiveAlert({
                entityId: newRow.id,
                kind: "order",
                message: `New order ${newRow.order_number ?? ""} from Table #${newRow.table_number_snapshot ?? ""}`,
              });
              triggerChime();
            }
          }
          void fetchOrders();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cancellation_requests" },
        (payload) => {
          if (payload.eventType === "INSERT") {
            const row = payload.new as { id?: string } | null;
            setActiveAlert({
              entityId: row?.id ?? "cancel",
              kind: "cancel",
              message: "A customer requested order cancellation!",
            });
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
            const row = payload.new as {
              id?: string;
              status?: string;
              session_id?: string;
            } | null;
            if (
              row?.id &&
              row.status === "pending" &&
              !knownPermIdsRef.current.has(row.id)
            ) {
              knownPermIdsRef.current.add(row.id);
              savePersistedIds(NOTIFIED_PERM_STORAGE_KEY, knownPermIdsRef.current);
              setActiveAlert({
                entityId: row.id,
                kind: "permission",
                message: `New order request (${formatSessionTag(row.session_id)})`,
              });
              triggerPermissionSound();
            }
          } else if (payload.eventType === "UPDATE") {
            const row = payload.new as { id?: string; status?: string } | null;
            if (row?.id && row.status && row.status !== "pending") {
              setActiveAlert((prev) =>
                prev?.kind === "permission" && prev.entityId === row.id
                  ? null
                  : prev
              );
            }
          }
          void fetchPermissionRequests();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "cafe_settings" },
        () => {
          void fetchCafeToggleStatus();
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setRealtimeOk(true);
          void fetchOrders();
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setRealtimeOk(false);
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchOrders();
        void fetchPermissionRequests();
      }
    };
    const handleOnline = () => {
      void fetchOrders();
      void fetchPermissionRequests();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);

    const fallback = setInterval(() => {
      void fetchOrders();
    }, 10_000);

    return () => {
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      void supabase.removeChannel(channel);
    };
  }, [
    fetchOrders,
    fetchPermissionRequests,
    fetchCafeToggleStatus,
    triggerChime,
    triggerPermissionSound,
  ]);

  const handleStatusChange = async (
    order: Order,
    newStatus: OrderStatus,
    requireReason = false
  ) => {
    let reason: string | undefined;
    if (requireReason) {
      const input = window.prompt(
        `Enter reason to mark ${order.order_number} as ${newStatus}:`
      );
      if (!input || !input.trim()) return;
      reason = input.trim();
    }

    setBusyId(order.id);
    setActionError(null);
    setActionSuccess(null);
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
      } else {
        setActionSuccess(`Order ${order.order_number} updated to ${newStatus}.`);
        setActiveAlert((prev) =>
          prev?.kind === "order" && prev.entityId === order.id ? null : prev
        );
      }
      await fetchOrders();
    } catch {
      setActionError("Network error while updating order status.");
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkPaid = async (order: Order) => {
    if (order.payment_status === "PAID") return;
    if (["REJECTED", "CANCELLED"].includes(order.status)) {
      setActionError("Cannot mark a rejected or cancelled order as paid.");
      return;
    }
    if (
      !window.confirm(
        `Confirm counter payment received for ${order.order_number} (${formatPaise(order.total_paise)})?`
      )
    ) {
      return;
    }
    setBusyId(order.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/payment`, {
        method: "PATCH",
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(
          json.error?.message ?? "Failed to mark order as paid. Please try again."
        );
      } else {
        setOrders((prev) =>
          prev.map((o) =>
            o.id === order.id ? { ...o, payment_status: "PAID" } : o
          )
        );
        setActionSuccess(
          `Payment confirmed for ${order.order_number} (${formatPaise(order.total_paise)}).`
        );
      }
      await fetchOrders();
    } catch {
      setActionError("Network error while confirming payment. Please try again.");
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
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/admin/orders/${order.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(json.error?.message ?? "Failed to delete order");
      } else {
        setActionSuccess(`Order ${order.order_number} deleted.`);
      }
      await fetchOrders();
    } catch {
      setActionError("Network error while deleting order.");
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
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/admin/cancellations/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(json.error?.message ?? "Failed to review cancellation");
      } else {
        setActionSuccess(`Cancellation request ${decision.toLowerCase()}.`);
      }
      await fetchOrders();
    } catch {
      setActionError("Network error while reviewing cancellation.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSetAvailabilityMode = async (mode: ManualOverrideMode) => {
    if (togglingCafe) return;
    setTogglingCafe(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch("/api/admin/settings/toggle", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setActionError(
          json.error?.message ?? "Failed to update cafe availability"
        );
        return;
      }
      if (json.data?.openStatus) {
        setCafeStatus(json.data.openStatus as CafeOpenStatusDto);
      }
      setActionSuccess(
        mode === "AUTO"
          ? "Returned to automatic operating schedule."
          : mode === "FORCE_OPEN"
            ? "Cafe manually opened for ordering."
            : "Cafe manually closed. New requests and orders are blocked."
      );
    } catch {
      setActionError("Network error while updating cafe availability.");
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
    setActionSuccess(null);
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
      } else {
        // Remove immediately from pending list and clear matching alert
        setPermissionRequests((prev) => prev.filter((r) => r.id !== requestId));
        setActiveAlert((prev) =>
          prev?.kind === "permission" && prev.entityId === requestId ? null : prev
        );
        setActionSuccess(
          decision === "approved"
            ? "Customer request accepted. They can now place orders."
            : "Customer request rejected."
        );
      }
      await fetchPermissionRequests();
    } catch {
      setActionError("Network error while processing request.");
    } finally {
      setBusyId(null);
    }
  };

  if (initialLoading) {
    return <DashboardSkeleton />;
  }

  if (loadError && orders.length === 0 && !summary) {
    return (
      <div className="rounded-2xl border border-rose-300 bg-rose-50 p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-rose-700" />
        <h2 className="mt-3 text-base font-bold text-rose-950">
          Failed to Load Order Panel
        </h2>
        <p className="mt-1 text-xs text-rose-800">{loadError}</p>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          <span>{refreshing ? "Retrying..." : "Retry"}</span>
        </button>
      </div>
    );
  }

  const isCafeOpen = cafeStatus?.canOrder ?? false;
  const currentMode = cafeStatus?.mode ?? "AUTO";

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">Admin Order Panel</h1>
          <div className="mt-0.5 flex items-center gap-2 text-xs">
            {realtimeOk ? (
              <span className="flex items-center gap-1 font-medium text-emerald-700">
                <Wifi className="h-3.5 w-3.5" /> Live connected
              </span>
            ) : (
              <span className="flex items-center gap-1 font-medium text-amber-700">
                <WifiOff className="h-3.5 w-3.5" /> Reconnecting (auto-sync active)
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!audioUnlocked && !muted && (
            <button
              type="button"
              onClick={() => {
                void ensureAudioUnlocked().then((ctx) => {
                  if (ctx) playPermissionAlertSound(ctx);
                });
              }}
              className="flex items-center gap-1.5 rounded-xl border border-amber-400 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200"
            >
              <Volume2 className="h-4 w-4" />
              <span>Enable Sound</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void ensureAudioUnlocked().then((ctx) => {
                if (ctx) playTwoToneChime(ctx);
              });
            }}
            className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            Test Sound
          </button>
          <button
            type="button"
            onClick={() => {
              void ensureAudioUnlocked();
              setMuted((m) => !m);
            }}
            className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            <span>{muted ? "Sound Muted" : "Sound On"}</span>
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* Cafe Availability Management Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 shadow-sm ${
          isCafeOpen
            ? "border-emerald-300 bg-emerald-50"
            : "border-rose-300 bg-rose-50"
        }`}
      >
        <div className="flex items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${
              isCafeOpen ? "bg-emerald-700" : "bg-rose-700"
            }`}
          >
            <Power className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-stone-600">
                Cafe Availability ({cafeTimezone})
              </p>
              <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-stone-700">
                {currentMode === "AUTO"
                  ? "Auto Schedule"
                  : currentMode === "FORCE_OPEN"
                    ? "Manual Open"
                    : "Manual Closed"}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-bold text-stone-900">
              {cafeStatus === null
                ? "Loading status..."
                : isCafeOpen
                  ? "Cafe is OPEN — Accepting Requests & Orders"
                  : `Cafe is CLOSED — ${cafeStatus.message}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={togglingCafe || currentMode === "FORCE_OPEN"}
            onClick={() => void handleSetAvailabilityMode("FORCE_OPEN")}
            className={`min-h-[38px] rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
              currentMode === "FORCE_OPEN"
                ? "bg-emerald-700 text-white shadow-sm"
                : "border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100"
            }`}
          >
            Open Cafe
          </button>
          <button
            type="button"
            disabled={togglingCafe || currentMode === "FORCE_CLOSED"}
            onClick={() => void handleSetAvailabilityMode("FORCE_CLOSED")}
            className={`min-h-[38px] rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
              currentMode === "FORCE_CLOSED"
                ? "bg-rose-700 text-white shadow-sm"
                : "border border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
            }`}
          >
            Close Cafe
          </button>
          <button
            type="button"
            disabled={togglingCafe || currentMode === "AUTO"}
            onClick={() => void handleSetAvailabilityMode("AUTO")}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
              currentMode === "AUTO"
                ? "bg-[#4a2c1d] text-white shadow-sm"
                : "border border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            <span>Auto Schedule</span>
          </button>
        </div>
      </div>

      {/* Live New Request / Order Alert Banner */}
      {activeAlert && (
        <div className="flex items-center justify-between rounded-xl border border-amber-400 bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-950">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 shrink-0" />
            <span>{activeAlert.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveAlert(null)}
            className="text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div className="flex items-center justify-between rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
          <span>{actionSuccess}</span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="underline"
          >
            Dismiss
          </button>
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

      {/* SECTION A: ORDER REQUESTS */}
      <section
        aria-labelledby="section-order-requests"
        className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/70 p-4 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-amber-900" />
            <h2
              id="section-order-requests"
              className="text-sm font-bold uppercase tracking-wide text-amber-950"
            >
              Section A · Order Requests
            </h2>
            <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-bold text-amber-950">
              {permissionRequests.length}
            </span>
          </div>
          <p className="text-xs text-amber-900">
            Individual customer sessions awaiting approval before ordering
          </p>
        </div>

        {permissionRequests.length === 0 ? (
          <div className="rounded-xl border border-dashed border-amber-300 bg-white/80 p-6 text-center text-xs text-stone-500">
            No pending customer order requests right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {permissionRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-stone-900">
                      Table #{req.cafe_tables?.table_number ?? "?"}
                      {req.cafe_tables?.display_name
                        ? ` (${req.cafe_tables.display_name})`
                        : ""}
                    </span>
                    <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-700">
                      {formatSessionTag(req.session_id)}
                    </span>
                  </div>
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
                  <p className="inline-flex items-center gap-1 font-semibold text-amber-800">
                    <Clock className="h-3.5 w-3.5" />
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
        )}
      </section>

      {/* SECTION B: ACCEPTED ORDERS */}
      <section
        aria-labelledby="section-accepted-orders"
        className="space-y-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="section-accepted-orders"
              className="text-sm font-bold uppercase tracking-wide text-stone-900"
            >
              Section B · Accepted Orders
            </h2>
            <span className="rounded-full bg-stone-200 px-2.5 py-0.5 text-xs font-bold text-stone-800">
              {orders.length}
            </span>
          </div>
          <p className="text-xs text-stone-500">
            Submitted customer food orders, kitchen status &amp; counter payments
          </p>
        </div>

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
                  Cancellation Request — {order.order_number} (Table #
                  {order.table_number_snapshot})
                </p>
                <p className="mt-0.5 text-rose-900">
                  Reason: &ldquo;{req.reason}&rdquo;
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyId === req.id}
                  onClick={() => void handleReviewCancel(req.id, "APPROVED")}
                  className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
                >
                  Approve Cancel
                </button>
                <button
                  type="button"
                  disabled={busyId === req.id}
                  onClick={() => void handleReviewCancel(req.id, "REJECTED")}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                >
                  Reject Request
                </button>
              </div>
            </div>
          ))}

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[200px] flex-1">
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
          <div className="rounded-2xl border border-dashed border-stone-200 bg-stone-50 p-10 text-center text-sm text-stone-500">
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
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="font-semibold text-amber-900">
                            Table #{order.table_number_snapshot}
                          </span>
                          <span className="text-stone-400">•</span>
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-stone-700">
                            {formatSessionTag(order.session_id)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-stone-500">
                          {new Date(order.created_at).toLocaleTimeString("en-IN", {
                            timeZone: cafeTimezone || "Asia/Kolkata",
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
                        <p className="mt-0.5 text-amber-900">
                          &ldquo;{pendingCancel.reason}&rdquo;
                        </p>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            disabled={busyId === pendingCancel.id}
                            onClick={() =>
                              void handleReviewCancel(pendingCancel.id, "APPROVED")
                            }
                            className="rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            Approve Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyId === pendingCancel.id}
                            onClick={() =>
                              void handleReviewCancel(pendingCancel.id, "REJECTED")
                            }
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
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleStatusChange(order, "ACCEPTED")}
                            className="min-h-[40px] flex-1 rounded-xl bg-[#4a2c1d] px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#382014] disabled:opacity-50"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleStatusChange(order, "REJECTED", true)
                            }
                            className="min-h-[40px] rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {["ACCEPTED", "PREPARING", "READY"].includes(order.status) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleStatusChange(order, "SERVED")}
                          className="min-h-[40px] flex-1 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-600 disabled:opacity-50"
                        >
                          Done
                        </button>
                      )}
                      {["ACCEPTED", "PREPARING"].includes(order.status) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleStatusChange(order, "CANCELLED", true)
                          }
                          className="min-h-[40px] rounded-xl border border-[#e7e0d6] px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-[#f4efe6] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        title="Delete Order"
                        aria-label={`Delete order ${order.order_number}`}
                        onClick={() => void handleDeleteOrder(order)}
                        className="ml-auto inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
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
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleMarkPaid(order)}
                            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                          >
                            {isBusy ? "Processing..." : "Mark Paid"}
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
      </section>
    </div>
  );
}
