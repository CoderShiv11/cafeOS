import { describe, expect, it } from "vitest";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import type { CafeSettings } from "@/types/database";

function makeSettings(overrides: Partial<CafeSettings> = {}): CafeSettings {
  const defaultDay = { is_closed: false, open_time: "09:30", close_time: "22:30" };
  return {
    id: true,
    cafe_name: "OTOSolutions Cafe",
    logo_url: null,
    address: "",
    contact_number: "",
    timezone: "Asia/Kolkata",
    is_temporarily_closed: false,
    closure_reason: null,
    is_accepting_orders: false,
    weekly_hours: {
      "0": { ...defaultDay },
      "1": { ...defaultDay },
      "2": { ...defaultDay },
      "3": { ...defaultDay },
      "4": { ...defaultDay },
      "5": { ...defaultDay },
      "6": { ...defaultDay },
    },
    holidays: [],
    session_ttl_minutes: 240,
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("evaluateCafeOpenStatus (Manual ON/OFF)", () => {
  it("defaults to OFF and rejects orders when is_accepting_orders is false", () => {
    const status = evaluateCafeOpenStatus(makeSettings());
    expect(status.isOpen).toBe(false);
    expect(status.canOrder).toBe(false);
    expect(status.reason).toBe("ORDERS_PAUSED");
    expect(status.message).toBe("Cafe is currently not accepting orders.");
  });

  it("accepts orders regardless of fixed hours or holidays when is_accepting_orders is true", () => {
    const lateNight = new Date("2026-12-25T03:00:00+05:30");
    const status = evaluateCafeOpenStatus(
      makeSettings({
        is_accepting_orders: true,
        holidays: [{ date: "2026-12-25", label: "Christmas" }],
      }),
      lateNight
    );
    expect(status.isOpen).toBe(true);
    expect(status.canOrder).toBe(true);
    expect(status.reason).toBe("OPEN");
  });

  it("blocks orders when is_temporarily_closed is true even if is_accepting_orders is true", () => {
    const status = evaluateCafeOpenStatus(
      makeSettings({
        is_accepting_orders: true,
        is_temporarily_closed: true,
      })
    );
    expect(status.isOpen).toBe(false);
    expect(status.canOrder).toBe(false);
    expect(status.message).toBe("Cafe is currently not accepting orders.");
  });
});

describe("evaluateCafeOpenStatus (Automatic Schedule + Timezone + Manual Override)", () => {
  it("opens during configured hours and closes outside configured hours in cafe timezone", () => {
    // 2026-12-28 is a Monday ("1")
    // 10:00 AM in America/New_York (EST = UTC-5) -> 15:00 UTC
    const openInstant = new Date("2026-12-28T15:00:00Z");
    const openStatus = evaluateCafeOpenStatus(
      makeSettings({
        timezone: "America/New_York",
        manual_override: "AUTO",
      }),
      openInstant
    );
    expect(openStatus.isOpen).toBe(true);
    expect(openStatus.canOrder).toBe(true);
    expect(openStatus.mode).toBe("AUTO");

    // 08:00 AM in America/New_York -> 13:00 UTC (before 09:30 open)
    const closedInstant = new Date("2026-12-28T13:00:00Z");
    const closedStatus = evaluateCafeOpenStatus(
      makeSettings({
        timezone: "America/New_York",
        manual_override: "AUTO",
      }),
      closedInstant
    );
    expect(closedStatus.isOpen).toBe(false);
    expect(closedStatus.canOrder).toBe(false);
    expect(closedStatus.reason).toBe("OUTSIDE_HOURS");
  });

  it("correctly supports schedules that cross midnight", () => {
    // Monday ("1"): 18:00 -> 02:00; Tuesday ("2"): closed all day
    const settings = makeSettings({
      timezone: "Asia/Kolkata",
      manual_override: "AUTO",
      weekly_hours: {
        "0": { is_closed: true, open_time: "09:30", close_time: "22:30" },
        "1": { is_closed: false, open_time: "18:00", close_time: "02:00" },
        "2": { is_closed: true, open_time: "09:30", close_time: "22:30" },
        "3": { is_closed: true, open_time: "09:30", close_time: "22:30" },
        "4": { is_closed: true, open_time: "09:30", close_time: "22:30" },
        "5": { is_closed: true, open_time: "09:30", close_time: "22:30" },
        "6": { is_closed: true, open_time: "09:30", close_time: "22:30" },
      },
    });

    // Monday 23:30 IST -> OPEN
    expect(
      evaluateCafeOpenStatus(settings, new Date("2026-12-28T23:30:00+05:30")).canOrder
    ).toBe(true);
    // Tuesday 01:30 IST (carry-over from Monday's overnight shift) -> OPEN
    expect(
      evaluateCafeOpenStatus(settings, new Date("2026-12-29T01:30:00+05:30")).canOrder
    ).toBe(true);
    // Tuesday 02:30 IST (after 02:00 close) -> CLOSED
    expect(
      evaluateCafeOpenStatus(settings, new Date("2026-12-29T02:30:00+05:30")).canOrder
    ).toBe(false);
  });

  it("closes on holidays in AUTO mode (including 01:00 AM carry-over) unless FORCE_OPEN override is active", () => {
    const holidayTime = new Date("2026-12-25T12:00:00+05:30");
    const autoHoliday = evaluateCafeOpenStatus(
      makeSettings({
        manual_override: "AUTO",
        holidays: [{ date: "2026-12-25", label: "Christmas" }],
      }),
      holidayTime
    );
    expect(autoHoliday.canOrder).toBe(false);
    expect(autoHoliday.reason).toBe("HOLIDAY");

    // 01:00 AM on Christmas Day must stay closed even if Dec 24 ("4") had an overnight shift
    const holidayEarlyMorning = new Date("2026-12-25T01:00:00+05:30");
    const overnightSettings = makeSettings({
      manual_override: "AUTO",
      holidays: [{ date: "2026-12-25", label: "Christmas" }],
    });
    overnightSettings.weekly_hours["4"] = {
      is_closed: false,
      open_time: "18:00",
      close_time: "02:00",
    };
    const earlyHolidayStatus = evaluateCafeOpenStatus(
      overnightSettings,
      holidayEarlyMorning
    );
    expect(earlyHolidayStatus.canOrder).toBe(false);
    expect(earlyHolidayStatus.reason).toBe("HOLIDAY");

    const forcedOpen = evaluateCafeOpenStatus(
      makeSettings({
        manual_override: "FORCE_OPEN",
        holidays: [{ date: "2026-12-25", label: "Christmas" }],
      }),
      holidayTime
    );
    expect(forcedOpen.canOrder).toBe(true);
    expect(forcedOpen.mode).toBe("FORCE_OPEN");
  });

  it("gives FORCE_CLOSED priority over automatic operating hours", () => {
    const midday = new Date("2026-12-28T12:00:00+05:30");
    const status = evaluateCafeOpenStatus(
      makeSettings({
        manual_override: "FORCE_CLOSED",
      }),
      midday
    );
    expect(status.canOrder).toBe(false);
    expect(status.mode).toBe("FORCE_CLOSED");
  });
});
