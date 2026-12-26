"use client";

import { useCallback, useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export interface LiveCafeStatus {
  canOrder: boolean;
  closedMessage: string | null;
}

export function useCafeOpenStatus(
  initialCanOrder = true,
  initialMessage: string | null = null
): LiveCafeStatus {
  const [canOrder, setCanOrder] = useState(initialCanOrder);
  const [closedMessage, setClosedMessage] = useState<string | null>(
    initialCanOrder ? null : initialMessage || "Cafe is currently not accepting orders."
  );

  const syncFromServer = useCallback(async () => {
    try {
      const res = await fetch("/api/session", { cache: "no-store" });
      const json = await res.json();
      if (json.data?.openStatus) {
        const nextCanOrder = Boolean(json.data.openStatus.canOrder);
        setCanOrder(nextCanOrder);
        setClosedMessage(
          nextCanOrder
            ? null
            : json.data.openStatus.message || "Cafe is currently not accepting orders."
        );
      }
    } catch {
      // Keep current state on transient network error
    }
  }, []);

  useEffect(() => {
    let channel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>["channel"]> | null =
      null;
    let supabase: ReturnType<typeof createSupabaseBrowserClient> | null = null;

    try {
      supabase = createSupabaseBrowserClient();
      channel = supabase
        .channel("customer-cafe-status")
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "cafe_settings" },
          (payload) => {
            const row = payload.new as {
              is_accepting_orders?: boolean;
              is_temporarily_closed?: boolean;
            } | null;
            if (row && typeof row.is_accepting_orders === "boolean") {
              const nextCanOrder =
                row.is_accepting_orders && !Boolean(row.is_temporarily_closed);
              setCanOrder(nextCanOrder);
              setClosedMessage(
                nextCanOrder ? null : "Cafe is currently not accepting orders."
              );
            } else {
              void syncFromServer();
            }
          }
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            void syncFromServer();
          }
        });
    } catch {
      // Fallback to polling if Realtime client cannot initialize
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") void syncFromServer();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", syncFromServer);

    const pollTimer = setInterval(() => {
      void syncFromServer();
    }, 15_000);

    return () => {
      clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", syncFromServer);
      if (supabase && channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [syncFromServer]);

  return { canOrder, closedMessage };
}
