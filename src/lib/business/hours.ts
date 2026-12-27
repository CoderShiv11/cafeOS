import type { CafeSettings, DayHours, ManualOverrideMode } from "@/types/database";

export interface CafeOpenStatus {
  isOpen: boolean;
  canOrder: boolean;
  mode: ManualOverrideMode;
  reason: "OPEN" | "TEMPORARILY_CLOSED" | "ORDERS_PAUSED" | "HOLIDAY" | "OUTSIDE_HOURS";
  message: string;
  nextOpeningText: string | null;
}

function hhmmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

interface ZonedParts {
  dateStr: string; // YYYY-MM-DD
  dayOfWeek: string; // "0" (Sun) .. "6" (Sat)
  minutes: number;
}

const WEEKDAY_MAP: Record<string, string> = {
  Sun: "0",
  Mon: "1",
  Tue: "2",
  Wed: "3",
  Thu: "4",
  Fri: "5",
  Sat: "6",
};

function getZonedParts(date: Date, timeZone: string): ZonedParts {
  let tz = timeZone?.trim() || "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "Asia/Kolkata";
  }

  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = fmt.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  const year = get("year");
  const month = get("month");
  const day = get("day");
  const weekday = get("weekday");
  const rawHour = Number(get("hour"));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(get("minute"));

  return {
    dateStr: `${year}-${month}-${day}`,
    dayOfWeek: WEEKDAY_MAP[weekday] ?? "0",
    minutes: hour * 60 + minute,
  };
}

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Pure calendar-date arithmetic on a YYYY-MM-DD string (independent of server local TZ or DST).
 */
function shiftCalendarDate(
  dateStr: string,
  offsetDays: number
): { dateStr: string; dayOfWeek: string; weekdayShort: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = String(utc.getUTCFullYear()).padStart(4, "0");
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  const dow = utc.getUTCDay();
  return {
    dateStr: `${yy}-${mm}-${dd}`,
    dayOfWeek: String(dow),
    weekdayShort: SHORT_WEEKDAYS[dow] ?? "Sun",
  };
}

function getNextOpeningText(
  weeklyHours: Record<string, DayHours>,
  holidays: CafeSettings["holidays"],
  now: Date,
  timeZone: string
): string | null {
  const holidayDates = new Set((holidays ?? []).map((h) => h.date));
  const todayParts = getZonedParts(now, timeZone);

  const todayCfg = weeklyHours?.[todayParts.dayOfWeek];
  if (
    todayCfg &&
    !todayCfg.is_closed &&
    !holidayDates.has(todayParts.dateStr) &&
    hhmmToMinutes(todayCfg.open_time) > todayParts.minutes
  ) {
    return `Today at ${todayCfg.open_time}`;
  }

  for (let offset = 1; offset <= 7; offset++) {
    const futureCal = shiftCalendarDate(todayParts.dateStr, offset);
    if (holidayDates.has(futureCal.dateStr)) continue;
    const cfg = weeklyHours?.[futureCal.dayOfWeek];
    if (cfg && !cfg.is_closed) {
      if (offset === 1) return `Tomorrow at ${cfg.open_time}`;
      return `${futureCal.weekdayShort} at ${cfg.open_time}`;
    }
  }

  return null;
}

/**
 * Evaluates whether the cafe is currently accepting orders.
 *
 * Priority order:
 * 1. `is_temporarily_closed` -> CLOSED
 * 2. `manual_override === "FORCE_CLOSED"` -> CLOSED
 * 3. `manual_override === "FORCE_OPEN"` -> OPEN
 * 4. `manual_override === undefined` (legacy callers/tests) -> uses `is_accepting_orders`
 * 5. `manual_override === "AUTO"` -> evaluates `weekly_hours` + `holidays` in `timezone`
 *    (supporting overnight schedules that cross midnight).
 */
export function evaluateCafeOpenStatus(
  settings: CafeSettings,
  now: Date = new Date()
): CafeOpenStatus {
  const mode: ManualOverrideMode = settings.manual_override ?? "AUTO";

  if (settings.is_temporarily_closed) {
    return {
      isOpen: false,
      canOrder: false,
      mode,
      reason: "TEMPORARILY_CLOSED",
      message: settings.closure_reason?.trim() || "Cafe is currently not accepting orders.",
      nextOpeningText: null,
    };
  }

  if (settings.manual_override === "FORCE_CLOSED") {
    return {
      isOpen: false,
      canOrder: false,
      mode: "FORCE_CLOSED",
      reason: "ORDERS_PAUSED",
      message: "Cafe is currently not accepting orders.",
      nextOpeningText: null,
    };
  }

  if (settings.manual_override === "FORCE_OPEN") {
    return {
      isOpen: true,
      canOrder: true,
      mode: "FORCE_OPEN",
      reason: "OPEN",
      message: "Open and accepting orders",
      nextOpeningText: null,
    };
  }

  // Backward-compatible path when manual_override is not provided on settings
  if (settings.manual_override === undefined) {
    if (!settings.is_accepting_orders) {
      return {
        isOpen: false,
        canOrder: false,
        mode: "FORCE_CLOSED",
        reason: "ORDERS_PAUSED",
        message: "Cafe is currently not accepting orders.",
        nextOpeningText: null,
      };
    }
    return {
      isOpen: true,
      canOrder: true,
      mode: "FORCE_OPEN",
      reason: "OPEN",
      message: "Open and accepting orders",
      nextOpeningText: null,
    };
  }

  // AUTO schedule evaluation in configured cafe timezone
  const tz = settings.timezone?.trim() || "Asia/Kolkata";
  const today = getZonedParts(now, tz);
  const yesterday = shiftCalendarDate(today.dateStr, -1);
  const holidays = settings.holidays ?? [];
  const todayHoliday = holidays.find((h) => h.date === today.dateStr);
  const yesterdayHoliday = holidays.find((h) => h.date === yesterday.dateStr);

  // 1. Check today's scheduled hours (if not a holiday)
  if (!todayHoliday) {
    const cfg = settings.weekly_hours?.[today.dayOfWeek];
    if (cfg && !cfg.is_closed) {
      const openM = hhmmToMinutes(cfg.open_time);
      const closeM = hhmmToMinutes(cfg.close_time);
      if (openM === closeM) {
        return {
          isOpen: true,
          canOrder: true,
          mode: "AUTO",
          reason: "OPEN",
          message: "Open and accepting orders",
          nextOpeningText: null,
        };
      }
      if (openM < closeM) {
        if (today.minutes >= openM && today.minutes < closeM) {
          return {
            isOpen: true,
            canOrder: true,
            mode: "AUTO",
            reason: "OPEN",
            message: "Open and accepting orders",
            nextOpeningText: null,
          };
        }
      } else {
        // Schedule crosses midnight (e.g. 18:00 -> 02:00)
        if (today.minutes >= openM) {
          return {
            isOpen: true,
            canOrder: true,
            mode: "AUTO",
            reason: "OPEN",
            message: "Open and accepting orders",
            nextOpeningText: null,
          };
        }
      }
    }
  }

  // 2. Check yesterday's overnight carry-over (only if neither today nor yesterday is a holiday)
  if (!todayHoliday && !yesterdayHoliday) {
    const yCfg = settings.weekly_hours?.[yesterday.dayOfWeek];
    if (yCfg && !yCfg.is_closed) {
      const yOpenM = hhmmToMinutes(yCfg.open_time);
      const yCloseM = hhmmToMinutes(yCfg.close_time);
      if (yOpenM > yCloseM && today.minutes < yCloseM) {
        return {
          isOpen: true,
          canOrder: true,
          mode: "AUTO",
          reason: "OPEN",
          message: "Open and accepting orders",
          nextOpeningText: null,
        };
      }
    }
  }

  const nextOpeningText = getNextOpeningText(
    settings.weekly_hours ?? {},
    holidays,
    now,
    tz
  );

  if (todayHoliday) {
    return {
      isOpen: false,
      canOrder: false,
      mode: "AUTO",
      reason: "HOLIDAY",
      message: `Cafe is closed today (${todayHoliday.label || "Holiday"}).`,
      nextOpeningText,
    };
  }

  return {
    isOpen: false,
    canOrder: false,
    mode: "AUTO",
    reason: "OUTSIDE_HOURS",
    message: "Cafe is currently closed outside operating hours.",
    nextOpeningText,
  };
}
