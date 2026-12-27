"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  const requestSeqRef = useRef(0);

  const syncFromServer = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    try {
      const res = await fetch("/api/session", { cache: "no-store" });
      const json = await res.json();
      if (seq !== requestSeqRef.current) return;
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
          () => {
            // Re-evaluate full schedule + timezone + manual override on the server
            void syncFromServer();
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
