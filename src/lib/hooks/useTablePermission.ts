"use client";

import { useCallback, useEffect, useState } from "react";

export type PermissionStatus =
  | "loading"
  | "none"
  | "pending"
  | "approved"
  | "rejected"
  | "expired";

export interface TablePermissionState {
  status: PermissionStatus;
  expiresAt: string | null;
  attemptsRemaining: number;
  secondsRemaining: number;
  requesting: boolean;
  requestError: string | null;
  requestPermission: () => Promise<void>;
}

export function useTablePermission(enabled = true): TablePermissionState {
  const [status, setStatus] = useState<PermissionStatus>(
    enabled ? "loading" : "none"
  );
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number>(3);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(0);
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);

  const fetchCurrent = useCallback(async () => {
    if (!enabled) return;
    try {
      const res = await fetch("/api/permission-requests/current", {
        cache: "no-store",
      });
      if (!res.ok) {
        if (res.status === 401) {
          setStatus("none");
        }
        return;
      }
      const json = await res.json();
      if (json.data) {
        setStatus(json.data.status as PermissionStatus);
        setExpiresAt(json.data.expiresAt ?? null);
        setAttemptsRemaining(Number(json.data.attemptsRemaining ?? 0));
      }
    } catch {
      // Keep current state on transient network error
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void fetchCurrent();
  }, [enabled, fetchCurrent]);

  // Poll every 3 seconds while not approved
  useEffect(() => {
    if (!enabled || status === "approved") return;
    const interval = setInterval(() => {
      void fetchCurrent();
    }, 3000);
    return () => clearInterval(interval);
  }, [enabled, status, fetchCurrent]);

  // Live 1-second countdown while pending
  useEffect(() => {
    if (status !== "pending" || !expiresAt) {
      setSecondsRemaining(0);
      return;
    }
    const updateCountdown = () => {
      const diff = Math.max(
        0,
        Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsRemaining(diff);
      if (diff === 0) {
        void fetchCurrent();
      }
    };
    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [status, expiresAt, fetchCurrent]);

  const requestPermission = useCallback(async () => {
    if (requesting) return;
    setRequesting(true);
    setRequestError(null);
    try {
      const res = await fetch("/api/permission-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        setRequestError(
          json.error?.message ?? "Could not request permission. Please ask staff."
        );
        await fetchCurrent();
        return;
      }
      setStatus(json.data.status as PermissionStatus);
      setExpiresAt(json.data.expiresAt ?? null);
      setAttemptsRemaining(Number(json.data.attemptsRemaining ?? 0));
    } catch {
      setRequestError("Network error while requesting permission. Please try again.");
    } finally {
      setRequesting(false);
    }
  }, [requesting, fetchCurrent]);

  return {
    status,
    expiresAt,
    attemptsRemaining,
    secondsRemaining,
    requesting,
    requestError,
    requestPermission,
  };
}
