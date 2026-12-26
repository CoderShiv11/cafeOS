"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Lock, UtensilsCrossed } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

function AdminLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const unauthorizedError =
    searchParams.get("error") === "unauthorized"
      ? "Your account is not authorized as an active cafe admin. Ask the cafe owner to add your user to the admins table."
      : null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        const msg = error.message?.toLowerCase() ?? "";
        if (msg.includes("email not confirmed")) {
          setErrorMsg("Email is not confirmed yet. Please confirm the user in Supabase Auth.");
        } else {
          setErrorMsg("Invalid email or password");
        }
        setLoading(false);
        return;
      }

      router.replace("/admin");
      router.refresh();
    } catch {
      setErrorMsg("Login failed. Please try again.");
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

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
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
