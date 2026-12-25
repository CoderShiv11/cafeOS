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
    is_accepting_orders: true,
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
    cafe_latitude: null,
    cafe_longitude: null,
    allowed_radius_meters: 100,
    max_location_accuracy_meters: 50,
    require_location_verification: true,
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("evaluateCafeOpenStatus (Asia/Kolkata)", () => {
  it("accepts orders during valid operating hours (14:00 IST)", () => {
    const now = new Date("2026-12-25T14:00:00+05:30");
    const status = evaluateCafeOpenStatus(makeSettings(), now);
    expect(status.isOpen).toBe(true);
    expect(status.canOrder).toBe(true);
    expect(status.reason).toBe("OPEN");
  });

  it("rejects orders before opening time (09:00 IST) with next opening text", () => {
    const now = new Date("2026-12-25T09:00:00+05:30");
    const status = evaluateCafeOpenStatus(makeSettings(), now);
    expect(status.isOpen).toBe(false);
    expect(status.canOrder).toBe(false);
    expect(status.reason).toBe("OUTSIDE_HOURS");
    expect(status.nextOpeningText).toContain("Today at 9:30 AM");
  });

  it("rejects orders after closing time (22:45 IST)", () => {
    const now = new Date("2026-12-25T22:45:00+05:30");
    const status = evaluateCafeOpenStatus(makeSettings(), now);
    expect(status.canOrder).toBe(false);
    expect(status.reason).toBe("OUTSIDE_HOURS");
  });

  it("blocks orders when manual pause is enabled", () => {
    const now = new Date("2026-12-25T14:00:00+05:30");
    const status = evaluateCafeOpenStatus(
      makeSettings({ is_accepting_orders: false }),
      now
    );
    expect(status.isOpen).toBe(true);
    expect(status.canOrder).toBe(false);
    expect(status.reason).toBe("ORDERS_PAUSED");
  });

  it("blocks orders on configured holiday", () => {
    const now = new Date("2026-12-25T14:00:00+05:30");
    const status = evaluateCafeOpenStatus(
      makeSettings({ holidays: [{ date: "2026-12-25", label: "Christmas" }] }),
      now
    );
    expect(status.canOrder).toBe(false);
    expect(status.reason).toBe("HOLIDAY");
  });

  it("handles overnight hours correctly (22:00 to 02:00 IST)", () => {
    const settings = makeSettings();
    settings.weekly_hours["5"] = { is_closed: false, open_time: "22:00", close_time: "02:00" };
    // Saturday 01:15 AM IST should be open from Friday's overnight shift
    const now = new Date("2026-12-26T01:15:00+05:30");
    const status = evaluateCafeOpenStatus(settings, now);
    expect(status.canOrder).toBe(true);
  });
});
