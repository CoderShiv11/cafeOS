"use client";

import { useEffect, useState } from "react";
import { MapPin, RefreshCw, Save } from "lucide-react";
import {
  evaluateAdminCoordinateCapture,
  type AdminCaptureEvaluation,
} from "@/lib/business/location";
import type { CafeSettings } from "@/types/database";

const WEEKDAYS = [
  { key: "0", label: "Sunday" },
  { key: "1", label: "Monday" },
  { key: "2", label: "Tuesday" },
  { key: "3", label: "Wednesday" },
  { key: "4", label: "Thursday" },
  { key: "5", label: "Friday" },
  { key: "6", label: "Saturday" },
];

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<CafeSettings | null>(null);
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayLabel, setHolidayLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [captureResult, setCaptureResult] = useState<AdminCaptureEvaluation | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const handleCaptureLocation = () => {
    setCaptureError(null);
    if (!navigator.geolocation) {
      setCaptureError("Browser geolocation is unavailable on this device.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const evalResult = evaluateAdminCoordinateCapture(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy
        );
        setCaptureResult(evalResult);
        if (evalResult.accepted && settings) {
          setSettings({
            ...settings,
            cafe_latitude: evalResult.latitude,
            cafe_longitude: evalResult.longitude,
          });
        }
      },
      (geoErr) => {
        switch (geoErr.code) {
          case geoErr.PERMISSION_DENIED:
            setCaptureError(
              "Location permission denied. Allow location access in browser settings and retry."
            );
            break;
          case geoErr.POSITION_UNAVAILABLE:
            setCaptureError(
              "Device location is unavailable. Turn on GPS / Location Services and retry."
            );
            break;
          case geoErr.TIMEOUT:
            setCaptureError(
              "Location request timed out. Move near a window or outdoors and retry."
            );
            break;
          default:
            setCaptureError("Could not read current location. Please retry.");
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    fetch("/api/admin/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (json.data?.settings) setSettings(json.data.settings);
      });
  }, []);

  if (!settings) {
    return <p className="text-sm text-stone-600">Loading settings...</p>;
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);

    if (
      settings.cafe_latitude !== null &&
      (!Number.isFinite(settings.cafe_latitude) ||
        settings.cafe_latitude < -90 ||
        settings.cafe_latitude > 90)
    ) {
      setMessage("Cafe Latitude must be between -90 and 90.");
      return;
    }

    if (
      settings.cafe_longitude !== null &&
      (!Number.isFinite(settings.cafe_longitude) ||
        settings.cafe_longitude < -180 ||
        settings.cafe_longitude > 180)
    ) {
      setMessage("Cafe Longitude must be between -180 and 180.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok) {
        setMessage(json.error?.message ?? "Failed to save settings");
        return;
      }

      // Read back from Supabase to verify persisted coordinates match
      const verifyRes = await fetch("/api/admin/settings", { cache: "no-store" });
      const verifyJson = await verifyRes.json();
      const persisted = verifyJson.data?.settings as CafeSettings | undefined;

      if (persisted) {
        setSettings(persisted);
        const latMatches = persisted.cafe_latitude === (settings.cafe_latitude ?? null);
        const lonMatches = persisted.cafe_longitude === (settings.cafe_longitude ?? null);
        if (!latMatches || !lonMatches) {
          setMessage("Warning: Saved coordinates did not match on read-back. Please retry.");
          return;
        }
        setMessage(
          persisted.cafe_latitude !== null && persisted.cafe_longitude !== null
            ? `Settings saved and verified in database (${persisted.cafe_latitude}, ${persisted.cafe_longitude}).`
            : "Settings saved successfully."
        );
      } else {
        setSettings(json.data.settings);
        setMessage("Settings saved successfully.");
      }
    } finally {
      setSaving(false);
    }
  };

  const addHoliday = () => {
    if (!holidayDate) return;
    setSettings({
      ...settings,
      holidays: [
        ...(settings.holidays ?? []),
        { date: holidayDate, label: holidayLabel.trim() || "Holiday" },
      ],
    });
    setHolidayDate("");
    setHolidayLabel("");
  };

  return (
    <form onSubmit={handleSave} className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-stone-900">
          Cafe Settings &amp; Hours (Asia/Kolkata)
        </h1>
        <button
          type="submit"
          disabled={saving}
          className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#4a2c1d] px-5 py-2 text-xs font-semibold text-white hover:bg-[#382014]"
        >
          <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save Changes"}
        </button>
      </div>

      {message && (
        <div className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-semibold text-stone-800">
          {message}
        </div>
      )}

      {/* Live Controls */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
        <h2 className="text-sm font-bold text-stone-900">Live Order Controls</h2>
        <label className="flex items-center justify-between text-sm">
          <span>Accepting New Orders</span>
          <input
            type="checkbox"
            checked={settings.is_accepting_orders}
            onChange={(e) =>
              setSettings({ ...settings, is_accepting_orders: e.target.checked })
            }
            className="h-4 w-4"
          />
        </label>
        <label className="flex items-center justify-between text-sm">
          <span>Temporarily Close Cafe</span>
          <input
            type="checkbox"
            checked={settings.is_temporarily_closed}
            onChange={(e) =>
              setSettings({ ...settings, is_temporarily_closed: e.target.checked })
            }
            className="h-4 w-4"
          />
        </label>
        {settings.is_temporarily_closed && (
          <input
            type="text"
            placeholder="Closure message shown to customers"
            value={settings.closure_reason ?? ""}
            onChange={(e) =>
              setSettings({ ...settings, closure_reason: e.target.value })
            }
            className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
          />
        )}
      </div>

      {/* Cafe Info */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-bold text-stone-900">Cafe Profile</h2>
        <input
          type="text"
          required
          value={settings.cafe_name}
          onChange={(e) => setSettings({ ...settings, cafe_name: e.target.value })}
          placeholder="Cafe Name"
          className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
        />
        <input
          type="text"
          value={settings.address}
          onChange={(e) => setSettings({ ...settings, address: e.target.value })}
          placeholder="Address"
          className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
        />
        <input
          type="text"
          value={settings.contact_number}
          onChange={(e) =>
            setSettings({ ...settings, contact_number: e.target.value })
          }
          placeholder="Contact Number"
          className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm"
        />
      </div>

      {/* Location Verification Settings */}
      <div className="rounded-2xl border border-[#e7e0d6] bg-white p-5 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-stone-900">
              Customer Location Verification
            </h2>
            <p className="text-xs text-stone-500">
              Require customers to be within range of your cafe before ordering.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCaptureLocation}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#e7e0d6] bg-[#faf7f2] px-3 py-1.5 text-xs font-semibold text-[#4a2c1d] hover:bg-[#f4efe6]"
          >
            <MapPin className="h-3.5 w-3.5" /> Use Current Location
          </button>
        </div>

        {captureError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900">
            {captureError}
          </div>
        )}

        {captureResult && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              captureResult.accepted
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-amber-300 bg-amber-50 text-amber-950"
            }`}
          >
            <p className="font-semibold">{captureResult.message}</p>
            <p className="mt-1">
              Lat: {captureResult.latitude} • Lon: {captureResult.longitude} • Accuracy: ±
              {captureResult.accuracyMeters}m
            </p>
            {!captureResult.accepted && (
              <button
                type="button"
                onClick={handleCaptureLocation}
                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
              >
                <RefreshCw className="h-3 w-3" /> Retry Location Capture
              </button>
            )}
          </div>
        )}

        <label className="flex items-center justify-between text-sm">
          <span>Require Location Verification</span>
          <input
            type="checkbox"
            checked={settings.require_location_verification}
            onChange={(e) =>
              setSettings({
                ...settings,
                require_location_verification: e.target.checked,
              })
            }
            className="h-4 w-4"
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-stone-600">
              Cafe Latitude
            </label>
            <input
              type="number"
              step="0.000001"
              value={settings.cafe_latitude ?? ""}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  cafe_latitude: e.target.value === "" ? null : Number(e.target.value),
                })
              }
              placeholder="e.g. 28.613939"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-600">
              Cafe Longitude
            </label>
            <input
              type="number"
              step="0.000001"
              value={settings.cafe_longitude ?? ""}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  cafe_longitude: e.target.value === "" ? null : Number(e.target.value),
                })
              }
              placeholder="e.g. 77.209021"
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-600">
              Allowed Radius (metres)
            </label>
            <input
              type="number"
              min={20}
              max={5000}
              required
              value={settings.allowed_radius_meters}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  allowed_radius_meters: Number(e.target.value) || 100,
                })
              }
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-600">
              Max GPS Accuracy (metres)
            </label>
            <input
              type="number"
              min={10}
              max={500}
              required
              value={settings.max_location_accuracy_meters}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  max_location_accuracy_meters: Number(e.target.value) || 50,
                })
              }
              className="mt-1 min-h-[40px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      {/* Weekly Schedule */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-bold text-stone-900">Weekly Operating Hours</h2>
        <div className="space-y-2">
          {WEEKDAYS.map((day) => {
            const cfg = settings.weekly_hours[day.key];
            return (
              <div
                key={day.key}
                className="flex flex-col gap-2 border-b border-[#f4efe6] pb-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center justify-between sm:w-48">
                  <span className="font-medium">{day.label}</span>
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={cfg.is_closed}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          weekly_hours: {
                            ...settings.weekly_hours,
                            [day.key]: { ...cfg, is_closed: e.target.checked },
                          },
                        })
                      }
                    />
                    Closed
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    disabled={cfg.is_closed}
                    value={cfg.open_time}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        weekly_hours: {
                          ...settings.weekly_hours,
                          [day.key]: { ...cfg, open_time: e.target.value },
                        },
                      })
                    }
                    className="min-h-[38px] flex-1 rounded-lg border border-[#e7e0d6] px-2 py-1 text-xs sm:flex-none"
                  />
                  <span className="text-xs text-stone-500">to</span>
                  <input
                    type="time"
                    disabled={cfg.is_closed}
                    value={cfg.close_time}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        weekly_hours: {
                          ...settings.weekly_hours,
                          [day.key]: { ...cfg, close_time: e.target.value },
                        },
                      })
                    }
                    className="min-h-[38px] flex-1 rounded-lg border border-[#e7e0d6] px-2 py-1 text-xs sm:flex-none"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Holidays */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-bold text-stone-900">Holidays</h2>
        <div className="flex flex-wrap gap-2">
          <input
            type="date"
            value={holidayDate}
            onChange={(e) => setHolidayDate(e.target.value)}
            className="rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
          />
          <input
            type="text"
            placeholder="Holiday name"
            value={holidayLabel}
            onChange={(e) => setHolidayLabel(e.target.value)}
            className="flex-1 rounded-xl border border-stone-300 px-3 py-1.5 text-sm"
          />
          <button
            type="button"
            onClick={addHoliday}
            className="rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-semibold"
          >
            Add Holiday
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {(settings.holidays ?? []).map((h, idx) => (
            <span
              key={`${h.date}-${idx}`}
              className="inline-flex items-center gap-2 rounded-full bg-stone-100 px-3 py-1 text-xs"
            >
              {h.date} ({h.label})
              <button
                type="button"
                onClick={() =>
                  setSettings({
                    ...settings,
                    holidays: settings.holidays.filter((_, i) => i !== idx),
                  })
                }
                className="text-rose-700 font-bold"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </div>
    </form>
  );
}
