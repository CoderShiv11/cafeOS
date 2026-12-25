import { describe, expect, it } from "vitest";
import { canTransitionOrderStatus } from "@/lib/business/order-state";

describe("Order state transitions", () => {
  it("allows valid forward progression", () => {
    expect(canTransitionOrderStatus("NEW", "ACCEPTED")).toBe(true);
    expect(canTransitionOrderStatus("ACCEPTED", "PREPARING")).toBe(true);
    expect(canTransitionOrderStatus("PREPARING", "READY")).toBe(true);
    expect(canTransitionOrderStatus("READY", "SERVED")).toBe(true);
  });

  it("blocks invalid skips and backward transitions", () => {
    expect(canTransitionOrderStatus("NEW", "READY")).toBe(false);
    expect(canTransitionOrderStatus("PREPARING", "ACCEPTED")).toBe(false);
    expect(canTransitionOrderStatus("SERVED", "CANCELLED")).toBe(false);
    expect(canTransitionOrderStatus("REJECTED", "ACCEPTED")).toBe(false);
    expect(canTransitionOrderStatus("CANCELLED", "NEW")).toBe(false);
  });
});
