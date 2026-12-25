"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  UtensilsCrossed,
} from "lucide-react";

interface VerifyResult {
  tableNumber: string;
  tableDisplayName: string;
  cafeName: string;
  openStatus: {
    isOpen: boolean;
    canOrder: boolean;
    message: string;
    nextOpeningText: string | null;
  } | null;
}

export default function QrLandingPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const [status, setStatus] = useState<
    "loading" | "valid" | "in_use" | "invalid"
  >("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [info, setInfo] = useState<VerifyResult | null>(null);

  useEffect(() => {
    let active = true;
    async function verify() {
      try {
        const res = await fetch("/api/qr/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: params.token }),
        });
        const json = await res.json();
        if (!active) return;

        if (!res.ok || json.error) {
          if (json.error?.code === "TABLE_ALREADY_IN_USE") {
            setStatus("in_use");
            setErrorMsg(json.error.message);
            return;
          }
          setStatus("invalid");
          setErrorMsg(
            json.error?.message ?? "This QR code is invalid or deactivated."
          );
          return;
        }

        setInfo(json.data);
        setStatus("valid");
      } catch {
        if (!active) return;
        setStatus("invalid");
        setErrorMsg("Network error while verifying table QR. Please try again.");
      }
    }
    if (params.token) verify();
    return () => {
      active = false;
    };
  }, [params.token]);

  if (status === "loading") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <Loader2 className="h-10 w-10 animate-spin text-[#4a2c1d]" />
        <p className="mt-4 text-sm font-medium text-stone-700">
          Verifying your table QR code...
        </p>
      </main>
    );
  }

  if (status === "in_use") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <div className="rounded-2xl border border-[#e7e0d6] bg-white p-6 shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-900">
            <Lock className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-stone-900">
            Table Already In Use
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-stone-700">
            Someone has already started ordering from this table. Only one customer can
            place orders at a time.
          </p>
          <p className="mt-4 rounded-xl bg-[#faf7f2] px-4 py-3 text-xs font-medium text-stone-600">
            Please contact cafe staff if you need assistance.
          </p>
        </div>
      </main>
    );
  }

  if (status === "invalid" || !info) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-100 text-rose-700">
          <AlertTriangle className="h-7 w-7" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-stone-900">Invalid Table QR</h1>
        <p className="mt-2 text-sm text-stone-600">{errorMsg}</p>
        <p className="mt-4 text-xs text-stone-500">
          Please scan the active QR code on your table or ask cafe staff for help.
        </p>
      </main>
    );
  }

  const canOrder = info.openStatus?.canOrder ?? false;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-between px-5 py-10">
      <div className="animate-fade-up space-y-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#4a2c1d] text-amber-50 shadow-sm">
            <UtensilsCrossed className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-[#b45309]">
              OTOSolutions
            </p>
            <h1 className="text-xl font-bold text-stone-900">{info.cafeName}</h1>
          </div>
        </div>

        <div className="rounded-2xl border border-[#e7e0d6] bg-white p-6 shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Table Verified • Exclusive Ordering Session</span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-stone-900">
            {info.tableDisplayName}
          </p>
          <p className="mt-1 text-xs text-stone-500">
            Table #{info.tableNumber} • Session bound to your device
          </p>
        </div>

        {info.openStatus && !canOrder && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
            <div className="flex items-start gap-2.5">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
              <div>
                <p className="text-sm font-semibold">{info.openStatus.message}</p>
                {info.openStatus.nextOpeningText && (
                  <p className="mt-1 text-xs text-amber-900">
                    Next opening: {info.openStatus.nextOpeningText}
                  </p>
                )}
                <p className="mt-1 text-xs text-amber-800">
                  You can still browse our menu below.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-3 pt-8">
        <button
          onClick={() => router.push("/menu")}
          className="min-h-[48px] w-full rounded-xl bg-[#4a2c1d] px-5 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-[#382014] active:scale-[0.99]"
        >
          View Digital Menu
        </button>
        <p className="text-center text-xs text-stone-500">
          No login required • Pay at counter after ordering
        </p>
      </div>
    </main>
  );
}
