"use client";

import { useCallback, useEffect, useState } from "react";
import { Ban, Download, Eye, Plus, Printer, QrCode, RefreshCw, RotateCcw, Trash2 } from "lucide-react";

interface TableWithQr {
  id: string;
  table_number: string;
  display_name: string;
  is_active: boolean;
  table_qr_tokens: {
    id: string;
    is_active: boolean;
    created_at: string;
  }[];
  ordering_sessions?: {
    id: string;
    is_active: boolean;
    created_at: string;
    expires_at: string;
    last_seen_at: string;
  }[];
}

interface GeneratedQr {
  tableNumber: string;
  tableDisplayName: string;
  scanUrl: string;
  qrDataUrl: string;
}

export default function AdminTablesPage() {
  const [tables, setTables] = useState<TableWithQr[]>([]);
  const [tableNumber, setTableNumber] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [generatedQr, setGeneratedQr] = useState<GeneratedQr | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTables = useCallback(async () => {
    const res = await fetch("/api/admin/tables", { cache: "no-store" });
    const json = await res.json();
    setTables(json.data?.tables ?? []);
  }, []);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const res = await fetch("/api/admin/tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        table_number: tableNumber.trim(),
        display_name: displayName.trim(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to create table");
      return;
    }
    setTableNumber("");
    setDisplayName("");
    await loadTables();
  };

  const toggleTableActive = async (table: TableWithQr) => {
    setErrorMsg(null);
    const res = await fetch("/api/admin/tables", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: table.id, is_active: !table.is_active }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to update table status");
      return;
    }
    await loadTables();
  };

  const handleViewQr = async (table: TableWithQr) => {
    setErrorMsg(null);
    const res = await fetch(`/api/admin/tables/${table.id}/qr`, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok || !json.data) {
      setErrorMsg(json.error?.message ?? "Failed to load QR");
      return;
    }
    setGeneratedQr(json.data);
  };

  const handleDeleteTable = async (table: TableWithQr) => {
    if (!window.confirm(`Delete "${table.display_name}" (Table #${table.table_number})?`)) {
      return;
    }
    setErrorMsg(null);
    const res = await fetch(`/api/admin/tables?id=${table.id}`, {
      method: "DELETE",
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to delete table");
      return;
    }
    if (generatedQr?.tableNumber === table.table_number) {
      setGeneratedQr(null);
    }
    await loadTables();
  };

  const handleResetSession = async (table: TableWithQr) => {
    if (
      !window.confirm(
        `Close active ordering session for "${table.display_name}"? The current customer will no longer be able to place orders, and the next scan will claim the table.`
      )
    ) {
      return;
    }
    setErrorMsg(null);
    const res = await fetch(`/api/admin/tables/${table.id}/session/reset`, {
      method: "POST",
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to reset table session");
      return;
    }
    await loadTables();
  };

  const handleDeactivateQr = async (table: TableWithQr) => {
    if (
      !window.confirm(
        `Deactivate the QR code for "${table.display_name}"? Customers will no longer be able to scan the printed QR until you generate a new one.`
      )
    ) {
      return;
    }
    setErrorMsg(null);
    const res = await fetch(`/api/admin/tables/${table.id}/qr`, { method: "PATCH" });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error?.message ?? "Failed to deactivate QR");
      return;
    }
    if (generatedQr?.tableNumber === table.table_number) {
      setGeneratedQr(null);
    }
    await loadTables();
  };

  const handleGenerateQr = async (table: TableWithQr, hasActive: boolean) => {
    if (
      hasActive &&
      !window.confirm(
        `Regenerating QR for Table ${table.table_number} will immediately deactivate its previous printed QR code and open sessions. Continue?`
      )
    ) {
      return;
    }
    setErrorMsg(null);
    const res = await fetch(`/api/admin/tables/${table.id}/qr`, { method: "POST" });
    const json = await res.json();
    if (!res.ok || !json.data) {
      setErrorMsg(json.error?.message ?? "Failed to generate QR");
      return;
    }
    setGeneratedQr(json.data);
    await loadTables();
  };

  return (
    <div className="space-y-6">
      <h1 className="no-print text-xl font-bold text-stone-900">
        Table &amp; QR Management
      </h1>

      {errorMsg && (
        <div className="no-print rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-900">
          {errorMsg}
        </div>
      )}

      <form
        onSubmit={handleAddTable}
        className="no-print flex flex-col gap-3 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm sm:flex-row"
      >
        <input
          type="text"
          required
          placeholder="Table Number (e.g. 01)"
          value={tableNumber}
          onChange={(e) => setTableNumber(e.target.value)}
          className="min-h-[42px] rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none sm:w-44"
        />
        <input
          type="text"
          required
          placeholder="Display Name (e.g. Table 01 - Window)"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          className="min-h-[42px] flex-1 rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm focus:border-[#4a2c1d] focus:outline-none"
        />
        <button
          type="submit"
          className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#4a2c1d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#382014]"
        >
          <Plus className="h-4 w-4" /> Add Table
        </button>
      </form>

      <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => {
          const activeQr = t.table_qr_tokens?.find((q) => q.is_active);
          const nowMs = Date.now();
          const activeSession = t.ordering_sessions?.find(
            (s) => s.is_active && new Date(s.expires_at).getTime() > nowMs
          );
          return (
            <div
              key={t.id}
              className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-base font-bold text-stone-900">{t.display_name}</p>
                  <p className="text-xs text-stone-500">Table #{t.table_number}</p>
                </div>
                <button
                  onClick={() => toggleTableActive(t)}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    t.is_active
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-stone-200 text-stone-700"
                  }`}
                >
                  {t.is_active ? "Active" : "Inactive"}
                </button>
              </div>

              <div className="space-y-1 text-xs text-stone-600">
                <div>
                  QR Status:{" "}
                  {activeQr ? (
                    <span className="font-semibold text-emerald-700">Active (Permanent)</span>
                  ) : t.table_qr_tokens && t.table_qr_tokens.length > 0 ? (
                    <span className="font-semibold text-rose-700">Inactive (Deactivated)</span>
                  ) : (
                    <span className="font-semibold text-amber-800">Not Generated</span>
                  )}
                </div>
                <div>
                  Table Session:{" "}
                  {activeSession ? (
                    <span className="font-semibold text-amber-800">
                      Occupied (since{" "}
                      {new Date(activeSession.created_at).toLocaleTimeString("en-IN", {
                        timeZone: "Asia/Kolkata",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      )
                    </span>
                  ) : (
                    <span className="font-semibold text-emerald-700">Available</span>
                  )}
                </div>
              </div>

              {activeSession && (
                <button
                  onClick={() => handleResetSession(t)}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Close / Reset Session
                </button>
              )}

              <div className="flex flex-wrap gap-2">
                {activeQr && (
                  <button
                    onClick={() => handleViewQr(t)}
                    className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#4a2c1d] px-3 py-2 text-xs font-semibold text-white hover:bg-[#382014]"
                  >
                    <Eye className="h-3.5 w-3.5" /> View / Download QR
                  </button>
                )}
                <button
                  onClick={() => handleGenerateQr(t, Boolean(activeQr))}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-stone-300 px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                >
                  {activeQr ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                    </>
                  ) : (
                    <>
                      <QrCode className="h-3.5 w-3.5" /> Generate QR
                    </>
                  )}
                </button>
                {activeQr && (
                  <button
                    title="Deactivate QR"
                    aria-label={`Deactivate QR for ${t.display_name}`}
                    onClick={() => handleDeactivateQr(t)}
                    className="flex items-center justify-center rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    <Ban className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  title="Delete Table"
                  aria-label={`Delete ${t.display_name}`}
                  onClick={() => handleDeleteTable(t)}
                  className="flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Printable QR Card */}
      {generatedQr && (
        <div className="rounded-2xl border-2 border-stone-900 bg-white p-6 text-center max-w-sm mx-auto">
          <p className="text-xs font-bold uppercase tracking-widest text-amber-900">
            OTOSolutions Cafe
          </p>
          <h2 className="mt-1 text-2xl font-bold text-stone-900">
            {generatedQr.tableDisplayName}
          </h2>
          <p className="text-xs text-stone-500">Scan to Order • Table #{generatedQr.tableNumber}</p>
          <img
            src={generatedQr.qrDataUrl}
            alt={`QR for ${generatedQr.tableDisplayName}`}
            className="mx-auto mt-4 h-60 w-60"
          />
          <p className="no-print mt-2 break-all text-[11px] text-stone-500">
            {generatedQr.scanUrl}
          </p>

          <div className="no-print mt-4 flex justify-center gap-2">
            <a
              href={generatedQr.qrDataUrl}
              download={`table-${generatedQr.tableNumber}-qr.png`}
              className="flex items-center gap-1.5 rounded-xl bg-amber-900 px-4 py-2 text-xs font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" /> Download PNG
            </a>
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-800"
            >
              <Printer className="h-3.5 w-3.5" /> Print
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
