import type { CafeSettings, DayHours } from "@/types/database";

export interface CafeOpenStatus {
  isOpen: boolean;
  canOrder: boolean;
  reason: "OPEN" | "TEMPORARILY_CLOSED" | "ORDERS_PAUSED" | "HOLIDAY" | "OUTSIDE_HOURS";
  message: string;
  nextOpeningText: string | null;
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  let h = Number(hStr);
  const period = h >= 12 ? "PM" : "AM";
  if (h === 0) h = 12;
  else if (h > 12) h -= 12;
  return `${h}:${mStr} ${period}`;
}

interface LocalDateParts {
  dateStr: string;
  dow: number;
  minutes: number;
}

function getLocalParts(now: Date, timeZone: string, offsetDays = 0): LocalDateParts {
  const shifted = new Date(now.getTime() + offsetDays * 86_400_000);
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(shifted).map((p) => [p.type, p.value]));
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  return {
    dateStr,
    dow: weekdayMap[parts.weekday] ?? 0,
    minutes: hour * 60 + minute,
  };
}

function findNextOpeningText(settings: CafeSettings, now: Date): string | null {
  const tz = settings.timezone || "Asia/Kolkata";
  const holidayDates = new Set((settings.holidays ?? []).map((h) => h.date));
  const today = getLocalParts(now, tz, 0);

  for (let offset = 0; offset <= 7; offset++) {
    const dayParts = getLocalParts(now, tz, offset);
    if (holidayDates.has(dayParts.dateStr)) continue;
    const cfg: DayHours | undefined = settings.weekly_hours?.[String(dayParts.dow)];
    if (!cfg || cfg.is_closed) continue;

    const openMin = parseMinutes(cfg.open_time);
    if (offset === 0) {
      if (today.minutes < openMin) {
        return `Today at ${formatTime12h(cfg.open_time)}`;
      }
      continue;
    }
    const dayLabel = offset === 1 ? "Tomorrow" : WEEKDAY_NAMES[dayParts.dow];
    return `${dayLabel} at ${formatTime12h(cfg.open_time)}`;
  }

  return null;
}

export function evaluateCafeOpenStatus(
  settings: CafeSettings,
  now: Date = new Date()
): CafeOpenStatus {
  const tz = settings.timezone || "Asia/Kolkata";
  const holidayMap = new Map((settings.holidays ?? []).map((h) => [h.date, h.label]));

  if (settings.is_temporarily_closed) {
    return {
      isOpen: false,
      canOrder: false,
      reason: "TEMPORARILY_CLOSED",
      message:
        settings.closure_reason?.trim() ||
        "Cafe is temporarily closed. Please visit during our opening hours.",
      nextOpeningText: findNextOpeningText(settings, now),
    };
  }

  const today = getLocalParts(now, tz, 0);
  const yesterday = getLocalParts(now, tz, -1);

  const todayHoliday = holidayMap.get(today.dateStr);
  if (todayHoliday !== undefined) {
    return {
      isOpen: false,
      canOrder: false,
      reason: "HOLIDAY",
      message: `Cafe is closed today${todayHoliday ? ` (${todayHoliday})` : ""}. Please visit during our opening hours.`,
      nextOpeningText: findNextOpeningText(settings, now),
    };
  }

  let withinHours = false;

  const todayCfg = settings.weekly_hours?.[String(today.dow)];
  if (todayCfg && !todayCfg.is_closed) {
    const openMin = parseMinutes(todayCfg.open_time);
    const closeMin = parseMinutes(todayCfg.close_time);
    if (openMin < closeMin) {
      if (today.minutes >= openMin && today.minutes < closeMin) {
        withinHours = true;
      }
    } else if (openMin > closeMin) {
      if (today.minutes >= openMin) {
        withinHours = true;
      }
    }
  }

  if (!withinHours && !holidayMap.has(yesterday.dateStr)) {
    const yestCfg = settings.weekly_hours?.[String(yesterday.dow)];
    if (yestCfg && !yestCfg.is_closed) {
      const openMin = parseMinutes(yestCfg.open_time);
      const closeMin = parseMinutes(yestCfg.close_time);
      if (openMin > closeMin && today.minutes < closeMin) {
        withinHours = true;
      }
    }
  }

  if (!withinHours) {
    return {
      isOpen: false,
      canOrder: false,
      reason: "OUTSIDE_HOURS",
      message: "Cafe is currently closed. Please visit during our opening hours.",
      nextOpeningText: findNextOpeningText(settings, now),
    };
  }

  if (!settings.is_accepting_orders) {
    return {
      isOpen: true,
      canOrder: false,
      reason: "ORDERS_PAUSED",
      message: "New orders are temporarily paused by the cafe. Please check back shortly.",
      nextOpeningText: null,
    };
  }

  return {
    isOpen: true,
    canOrder: true,
    reason: "OPEN",
    message: "Open and accepting orders",
    nextOpeningText: null,
  };
}
