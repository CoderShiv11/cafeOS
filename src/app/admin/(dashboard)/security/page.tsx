"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, ShieldCheck, ShieldAlert } from "lucide-react";

interface AuditLogRow {
  id: string;
  admin_id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
  admins?: {
    email?: string;
    full_name?: string;
    role?: string;
  } | null;
}

export default function AdminSecurityPage() {
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, logsRes] = await Promise.all([
        fetch("/api/admin/auth/status", { cache: "no-store" }),
        fetch("/api/admin/audit-logs?limit=100", { cache: "no-store" }),
      ]);
      const statusJson = await statusRes.json();
      const logsJson = await logsRes.json();
      if (statusRes.ok && statusJson.data) {
        setTotpEnabled(Boolean(statusJson.data.totpEnabled));
      }
      if (logsRes.ok && logsJson.data) {
        setLogs(logsJson.data.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleStartSetup = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/auth/totp/setup", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error?.message ?? "Could not start TOTP setup");
        return;
      }
      setQrDataUrl(json.data.qrDataUrl);
      setSecret(json.data.secret);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/auth/totp/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: verifyCode.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error?.message ?? "Verification failed");
        return;
      }
      setMessage("TOTP Authenticator enabled and verified.");
      setQrDataUrl(null);
      setSecret(null);
      setVerifyCode("");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-stone-900">
            Admin Security & Audit Logs
          </h1>
          <p className="text-xs text-stone-500">
            Manage TOTP two-factor authentication and review every admin action.
          </p>
        </div>
        <button
          onClick={() => void loadData()}
          disabled={loading}
          className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#e7e0d6] bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-[#f4efe6]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* TOTP Authenticator Card */}
      <section className="rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {totpEnabled ? (
              <ShieldCheck className="h-5 w-5 text-emerald-700" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-amber-600" />
            )}
            <div>
              <h2 className="text-sm font-bold text-stone-900">
                Authenticator App (TOTP)
              </h2>
              <p className="text-xs text-stone-500">
                {totpEnabled
                  ? "TOTP is active. Required on every admin login."
                  : "Not enrolled yet. Enroll an authenticator app for strict admin protection."}
              </p>
            </div>
          </div>

          <button
            onClick={handleStartSetup}
            disabled={busy}
            className="min-h-[44px] rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014] disabled:bg-stone-300"
          >
            {totpEnabled ? "Rotate TOTP Secret" : "Enroll TOTP"}
          </button>
        </div>

        {message && (
          <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {message}
          </p>
        )}
        {error && (
          <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
            {error}
          </p>
        )}

        {qrDataUrl && (
          <form
            onSubmit={handleVerifySetup}
            className="mt-4 flex flex-col gap-4 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] p-4 sm:flex-row sm:items-center"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qrDataUrl}
              alt="TOTP QR"
              className="h-36 w-36 rounded-lg bg-white p-1.5"
            />
            <div className="flex-1 space-y-2">
              <p className="text-xs font-semibold text-stone-800">
                1. Scan with Google Authenticator / Authy / 1Password
              </p>
              {secret && (
                <p className="break-all font-mono text-[11px] text-stone-600">
                  Manual secret: {secret}
                </p>
              )}
              <p className="text-xs font-semibold text-stone-800">
                2. Enter the 6-digit code to activate:
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={verifyCode}
                  onChange={(e) =>
                    setVerifyCode(e.target.value.replace(/\D/g, ""))
                  }
                  placeholder="000000"
                  className="w-32 rounded-xl border border-[#e7e0d6] bg-white px-3 py-2 text-center font-mono text-sm tracking-widest"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="flex items-center gap-1.5 rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014]"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Verify & Enable</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Audit Log Table */}
      <section className="rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-stone-900">
          Admin Activity Audit Log (Latest 100)
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e7e0d6] text-stone-500">
                <th className="py-2 pr-3 font-semibold">Timestamp</th>
                <th className="py-2 pr-3 font-semibold">Admin</th>
                <th className="py-2 pr-3 font-semibold">Action</th>
                <th className="py-2 pr-3 font-semibold">Entity</th>
                <th className="py-2 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2ece3]">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-stone-400">
                    {loading ? "Loading audit logs..." : "No audit logs yet."}
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="align-top">
                    <td className="whitespace-nowrap py-2.5 pr-3 text-stone-600">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-stone-900">
                      {log.admins?.full_name ?? log.admins?.email ?? log.admin_id}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-md bg-[#f4efe6] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#4a2c1d]">
                        {log.action}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-stone-700">
                      {log.entity_type}
                      {log.entity_id ? ` (${log.entity_id.slice(0, 8)}…)` : ""}
                    </td>
                    <td className="max-w-xs break-all py-2.5 font-mono text-[11px] text-stone-500">
                      {log.details ? JSON.stringify(log.details) : "-"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
