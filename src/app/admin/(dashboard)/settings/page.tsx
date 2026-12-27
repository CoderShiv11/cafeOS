"use client";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import type { CafeSettings } from "@/types/database";

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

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
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok) {
        setMessage(json.error?.message ?? "Failed to save settings");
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
          Cafe Settings &amp; Availability ({settings.timezone || "Asia/Kolkata"})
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
        <div className="rounded-xl border border-[#e7e0d6] bg-white px-4 py-2.5 text-xs font-semibold text-stone-800">
          {message}
        </div>
      )}

      {/* Live Controls & Availability Mode */}
      <div className="space-y-4 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-stone-900">
          Cafe Availability &amp; Schedule Mode
        </h2>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <p className="font-medium text-stone-900">Availability Control Mode</p>
            <p className="text-xs text-stone-500">
              Automatic uses Weekly Operating Hours &amp; Holidays in the cafe timezone. Manual overrides take priority.
            </p>
          </div>
          <select
            value={settings.manual_override ?? "AUTO"}
            onChange={(e) => {
              const mode = e.target.value as "AUTO" | "FORCE_OPEN" | "FORCE_CLOSED";
              setSettings({
                ...settings,
                manual_override: mode,
                is_accepting_orders: mode !== "FORCE_CLOSED",
                ...(mode === "FORCE_OPEN" ? { is_temporarily_closed: false } : {}),
              });
            }}
            className="min-h-[40px] rounded-xl border border-[#e7e0d6] bg-white px-3 py-2 text-sm font-medium"
          >
            <option value="AUTO">Automatic Schedule</option>
            <option value="FORCE_OPEN">Manual Open (Override)</option>
            <option value="FORCE_CLOSED">Manual Closed (Override)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#f4efe6] pt-3 text-sm">
          <div>
            <p className="font-medium text-stone-900">Cafe Timezone</p>
            <p className="text-xs text-stone-500">
              All automatic opening/closing hours are evaluated in this timezone.
            </p>
          </div>
          <select
            value={settings.timezone || "Asia/Kolkata"}
            onChange={(e) =>
              setSettings({ ...settings, timezone: e.target.value })
            }
            className="min-h-[40px] rounded-xl border border-[#e7e0d6] bg-white px-3 py-2 text-sm"
          >
            {(settings.timezone && !COMMON_TIMEZONES.includes(settings.timezone)
              ? [settings.timezone, ...COMMON_TIMEZONES]
              : COMMON_TIMEZONES
            ).map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center justify-between border-t border-[#f4efe6] pt-3 text-sm">
          <span>Temporarily Close Cafe (Emergency Override)</span>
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
            className="w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f4efe6] pt-3 text-sm">
          <div>
            <p className="font-medium text-stone-900">Table Session Expiry (minutes)</p>
            <p className="text-xs text-stone-500">
              How long the first customer&apos;s exclusive table session stays active (30–720 min).
            </p>
          </div>
          <input
            type="number"
            min={30}
            max={720}
            required
            value={settings.session_ttl_minutes ?? 240}
            onChange={(e) =>
              setSettings({
                ...settings,
                session_ttl_minutes: Number(e.target.value) || 240,
              })
            }
            className="min-h-[40px] w-28 rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
          />
        </div>
      </div>

      {/* Order Rate Limiting */}
      <div className="space-y-4 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-stone-900">
            Order Rate Limiting
          </h2>
          <p className="text-xs text-stone-500">
            Limit how many orders an approved table session can place per 60 minutes.
          </p>
        </div>

        <div className="max-w-xs">
          <label className="block text-xs font-semibold text-stone-700">
            Max Orders Per Session (per 60 min, 1–100)
          </label>
          <input
            type="number"
            min={1}
            max={100}
            required
            value={settings.order_rate_limit_per_session ?? 5}
            onChange={(e) =>
              setSettings({
                ...settings,
                order_rate_limit_per_session: Number(e.target.value) || 5,
              })
            }
            className="mt-1 min-h-[40px] w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
          />
        </div>
      </div>

      {/* Cafe Info */}
      <div className="space-y-3 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-stone-900">Cafe Profile</h2>
        <input
          type="text"
          required
          value={settings.cafe_name}
          onChange={(e) => setSettings({ ...settings, cafe_name: e.target.value })}
          placeholder="Cafe Name"
          className="w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
        />
        <input
          type="text"
          value={settings.address}
          onChange={(e) => setSettings({ ...settings, address: e.target.value })}
          placeholder="Address"
          className="w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
        />
        <input
          type="text"
          value={settings.contact_number}
          onChange={(e) =>
            setSettings({ ...settings, contact_number: e.target.value })
          }
          placeholder="Contact Number"
          className="w-full rounded-xl border border-[#e7e0d6] px-3 py-2 text-sm"
        />
      </div>

      {/* Weekly Schedule */}
      <div className="space-y-3 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-stone-900">Weekly Operating Hours</h2>
          <p className="text-xs text-stone-500">
            Overnight schedules that cross midnight (e.g. 18:00 to 02:00) are supported automatically.
          </p>
        </div>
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
      <div className="space-y-3 rounded-2xl border border-[#e7e0d6] bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold text-stone-900">Holidays</h2>
        <div className="flex flex-wrap gap-2">
          <input
            type="date"
            value={holidayDate}
            onChange={(e) => setHolidayDate(e.target.value)}
            className="rounded-xl border border-[#e7e0d6] px-3 py-1.5 text-sm"
          />
          <input
            type="text"
            placeholder="Holiday name"
            value={holidayLabel}
            onChange={(e) => setHolidayLabel(e.target.value)}
            className="flex-1 rounded-xl border border-[#e7e0d6] px-3 py-1.5 text-sm"
          />
          <button
            type="button"
            onClick={addHoliday}
            className="rounded-xl border border-[#e7e0d6] px-3 py-1.5 text-xs font-semibold"
          >
            Add Holiday
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {(settings.holidays ?? []).map((h, idx) => (
            <span
              key={`${h.date}-${idx}`}
              className="inline-flex items-center gap-2 rounded-full bg-[#f4efe6] px-3 py-1 text-xs"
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
                className="font-bold text-rose-700"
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
