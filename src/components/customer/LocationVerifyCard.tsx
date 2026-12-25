"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, MapPin, RefreshCw } from "lucide-react";

interface LocationVerifyCardProps {
  verified: boolean;
  onVerified: (expiresAt: string) => void;
  compact?: boolean;
}

export function LocationVerifyCard({
  verified,
  onVerified,
  compact = false,
}: LocationVerifyCardProps) {
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleVerifyLocation = () => {
    if (checking) return;
    setErrorMsg(null);

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErrorMsg(
        "Location services are not supported by your browser. Please use a modern mobile browser."
      );
      return;
    }

    setChecking(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch("/api/location/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
            }),
          });
          const json = await res.json();
          if (!res.ok || json.error) {
            setErrorMsg(
              json.error?.message ?? "Unable to verify your location. Please try again."
            );
            setChecking(false);
            return;
          }
          onVerified(json.data.expiresAt);
          setChecking(false);
        } catch {
          setErrorMsg("Network error while verifying location. Please try again.");
          setChecking(false);
        }
      },
      (geoErr) => {
        setChecking(false);
        switch (geoErr.code) {
          case geoErr.PERMISSION_DENIED:
            setErrorMsg(
              "Location permission was denied. Please allow location access in your browser settings and try again."
            );
            break;
          case geoErr.POSITION_UNAVAILABLE:
            setErrorMsg(
              "Your current location is unavailable. Please turn on GPS / Location Services and try again."
            );
            break;
          case geoErr.TIMEOUT:
            setErrorMsg(
              "Location check timed out. Please move near a window or open area and try again."
            );
            break;
          default:
            setErrorMsg("Could not read your location. Please try again.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      }
    );
  };

  if (verified) {
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
        <div className="text-xs sm:text-sm">
          <p className="font-bold">Location Verified</p>
          <p className="text-emerald-800">
            You are within the cafe ordering area (valid for 5 minutes).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-[#e7e0d6] bg-white shadow-sm ${
        compact ? "p-4" : "p-5"
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#f4efe6] text-[#4a2c1d]">
          <MapPin className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold text-stone-900">
            Confirm You Are at the Cafe
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-stone-600">
            To protect against remote orders, we check that you are near the cafe before
            ordering. Your exact coordinates are not stored.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <button
        type="button"
        disabled={checking}
        onClick={handleVerifyLocation}
        className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#4a2c1d] px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#382014] active:scale-[0.99] disabled:bg-stone-400"
      >
        {checking ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Checking your location...</span>
          </>
        ) : errorMsg ? (
          <>
            <RefreshCw className="h-4 w-4" />
            <span>Try Again — Use My Current Location</span>
          </>
        ) : (
          <>
            <MapPin className="h-4 w-4" />
            <span>Use My Current Location</span>
          </>
        )}
      </button>
    </div>
  );
}
