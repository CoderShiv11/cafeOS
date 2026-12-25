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

    if (typeof window !== "undefined" && !window.isSecureContext) {
      setErrorMsg(
        "Location access requires a secure HTTPS connection. Please open the cafe link over HTTPS."
      );
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErrorMsg(
        "Location services are not supported by your browser. Please use a modern mobile browser."
      );
      return;
    }

    setChecking(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          !Number.isFinite(accuracy) ||
          latitude < -90 ||
          latitude > 90 ||
          longitude < -180 ||
          longitude > 180 ||
          accuracy < 0
        ) {
          setErrorMsg("Received invalid GPS coordinates from your device. Please retry.");
          setChecking(false);
          return;
        }

        try {
          const res = await fetch("/api/location/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ latitude, longitude, accuracy }),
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
              "Location access is blocked. Enable location permission in your browser settings."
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
          <p className="font-bold">Location verified. You can now order.</p>
          <p className="text-emerald-800">
            Valid for 5 minutes for this table session.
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
            Verify your location to start ordering.
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-stone-600">
            To prevent remote orders, we verify that you are near the cafe. Your exact
            coordinates are never saved.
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
            <span>Retry Location</span>
          </>
        ) : (
          <>
            <MapPin className="h-4 w-4" />
            <span>Verify My Location</span>
          </>
        )}
      </button>
    </div>
  );
}
