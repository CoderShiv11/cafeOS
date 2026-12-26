import type { CafeSettings } from "@/types/database";

export interface CafeOpenStatus {
  isOpen: boolean;
  canOrder: boolean;
  reason: "OPEN" | "TEMPORARILY_CLOSED" | "ORDERS_PAUSED" | "HOLIDAY" | "OUTSIDE_HOURS";
  message: string;
  nextOpeningText: string | null;
}

/**
 * Evaluates whether the cafe is currently accepting orders using the manual
 * persistent ON/OFF toggle (`is_accepting_orders`), independent of fixed hours.
 */
export function evaluateCafeOpenStatus(
  settings: CafeSettings,
  _now: Date = new Date()
): CafeOpenStatus {
  void _now;

  if (settings.is_temporarily_closed) {
    return {
      isOpen: false,
      canOrder: false,
      reason: "TEMPORARILY_CLOSED",
      message: "Cafe is currently not accepting orders.",
      nextOpeningText: null,
    };
  }

  if (!settings.is_accepting_orders) {
    return {
      isOpen: false,
      canOrder: false,
      reason: "ORDERS_PAUSED",
      message: "Cafe is currently not accepting orders.",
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
