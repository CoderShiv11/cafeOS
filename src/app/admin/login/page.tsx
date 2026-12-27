"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  KeyRound,
  Loader2,
  Lock,
  MailCheck,
  ShieldCheck,
  UtensilsCrossed,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type LoginStep = "password" | "otp" | "totp" | "totp-enroll";

interface AuthStatusData {
  authenticated: boolean;
  requires2fa: boolean;
  otpRequired: boolean;
  totpRequired: boolean;
  otpVerified: boolean;
  totpVerified: boolean;
  totpEnabled: boolean;
}

function AdminLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const unauthorizedError =
    searchParams.get("error") === "unauthorized"
      ? "Your account is not authorized as an active cafe admin. Ask the cafe owner to add your user to the admins table."
      : null;

  const [step, setStep] = useState<LoginStep>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [enrollQr, setEnrollQr] = useState<string | null>(null);
  const [enrollSecret, setEnrollSecret] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const startTotpEnrollment = async () => {
    const res = await fetch("/api/admin/auth/totp/setup", { method: "POST" });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to start TOTP setup");
      return;
    }
    setEnrollQr(json.data.qrDataUrl);
    setEnrollSecret(json.data.secret);
    setStep("totp-enroll");
  };

  const sendOtp = async () => {
    const res = await fetch("/api/admin/auth/otp/send", { method: "POST" });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to send login OTP");
      return false;
    }
    setInfoMsg(
      json.data.channel === "console"
        ? "6-digit OTP generated (check server logs in local dev)."
        : "A 6-digit OTP has been sent to your registered admin channel."
    );
    return true;
  };

  const routeByAuthStatus = async () => {
    const res = await fetch("/api/admin/auth/status", { cache: "no-store" });
    if (!res.ok) {
      setErrorMsg(
        "Server authentication check failed. Verify SUPABASE_SERVICE_ROLE_KEY and SESSION_SECRET are configured."
      );
      return;
    }
    const json = await res.json();
    const status = json.data as AuthStatusData | undefined;
    if (!status || !status.authenticated) {
      setStep("password");
      return;
    }
    if (!status.requires2fa) {
      router.replace("/admin");
      router.refresh();
      return;
    }
    if (status.otpRequired && !status.otpVerified) {
      setStep("otp");
      await sendOtp();
      return;
    }
    if (status.totpRequired && !status.totpVerified) {
      if (status.totpEnabled) {
        setStep("totp");
      } else {
        await startTotpEnrollment();
      }
    }
  };

  useEffect(() => {
    if (searchParams.get("step") === "2fa") {
      void routeByAuthStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        const msg = error.message?.toLowerCase() ?? "";
        if (msg.includes("email not confirmed")) {
          setErrorMsg(
            "Email is not confirmed yet. Please confirm the user in Supabase Auth."
          );
        } else {
          setErrorMsg("Invalid email or password");
        }
        setLoading(false);
        return;
      }

      await routeByAuthStatus();
      setLoading(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("NEXT_PUBLIC_SUPABASE")) {
        setErrorMsg(
          "Supabase public environment variables are missing from this build. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY and rebuild."
        );
      } else {
        setErrorMsg("Login failed. Please try again.");
      }
      setLoading(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/admin/auth/otp/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: otpCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error?.message ?? "Invalid OTP code");
        setLoading(false);
        return;
      }
      setOtpCode("");
      await routeByAuthStatus();
      setLoading(false);
    } catch {
      setErrorMsg("OTP verification failed.");
      setLoading(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/admin/auth/totp/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error?.message ?? "Invalid authenticator code");
        setLoading(false);
        return;
      }
      router.replace("/admin");
      router.refresh();
    } catch {
      setErrorMsg("TOTP verification failed.");
      setLoading(false);
    }
  };

  const displayedError = errorMsg ?? unauthorizedError;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-5 py-12">
      <div className="rounded-2xl border border-[#e7e0d6] bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#4a2c1d] text-white shadow-sm">
            <UtensilsCrossed className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#b45309]">
              OTOSolutions
            </p>
            <h1 className="text-lg font-bold text-stone-900">CafeOS Admin</h1>
          </div>
        </div>

        {step === "password" && (
          <form onSubmit={handlePasswordSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-stone-700">
                Admin Email
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700">
                Password
              </label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
              />
            </div>

            {displayedError && (
              <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#4a2c1d] py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#382014] disabled:bg-stone-300"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              <span>{loading ? "Signing in..." : "Sign In"}</span>
            </button>
          </form>
        )}

        {step === "otp" && (
          <form onSubmit={handleOtpSubmit} className="mt-6 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
              <MailCheck className="h-4 w-4 text-[#b45309]" />
              <span>Step 2: Login OTP Verification</span>
            </div>
            {infoMsg && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {infoMsg}
              </p>
            )}
            <div>
              <label className="block text-xs font-semibold text-stone-700">
                6-Digit Login OTP
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                placeholder="123456"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-[#4a2c1d] focus:outline-none"
              />
            </div>

            {displayedError && (
              <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#4a2c1d] py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#382014] disabled:bg-stone-300"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              <span>{loading ? "Verifying..." : "Verify Login OTP"}</span>
            </button>
          </form>
        )}

        {(step === "totp" || step === "totp-enroll") && (
          <form onSubmit={handleTotpSubmit} className="mt-6 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
              <ShieldCheck className="h-4 w-4 text-emerald-700" />
              <span>
                {step === "totp-enroll"
                  ? "Enroll Admin Authenticator (TOTP)"
                  : "Authenticator Code (TOTP)"}
              </span>
            </div>

            {step === "totp-enroll" && enrollQr && (
              <div className="space-y-2 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] p-3 text-center">
                <p className="text-xs text-stone-600">
                  Scan this QR code in Google Authenticator, Authy, or 1Password:
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={enrollQr}
                  alt="Admin TOTP QR Code"
                  className="mx-auto h-40 w-40 rounded-lg bg-white p-1"
                />
                {enrollSecret && (
                  <p className="break-all font-mono text-[11px] text-stone-500">
                    Manual key: {enrollSecret}
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-stone-700">
                6-Digit Authenticator Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-[#4a2c1d] focus:outline-none"
              />
            </div>

            {displayedError && (
              <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#4a2c1d] py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#382014] disabled:bg-stone-300"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              <span>
                {loading ? "Verifying..." : "Verify & Enter Admin Panel"}
              </span>
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

export default function AdminLoginPage() {
  return (
    <Suspense fallback={null}>
      <AdminLoginForm />
    </Suspense>
  );
}
