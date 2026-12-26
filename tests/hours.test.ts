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
