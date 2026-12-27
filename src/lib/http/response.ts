import { NextResponse } from "next/server";

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json({ data, error: null }, { status });
}

export function jsonError(message: string, status = 400, code?: string) {
  return NextResponse.json(
    { data: null, error: { message, code: code ?? "BAD_REQUEST" } },
    { status }
  );
}

export function mapRpcError(err: { message?: string }): {
  message: string;
  status: number;
  code: string;
} {
  const msg = err.message ?? "Unexpected server error";
  const colonIdx = msg.indexOf(":");
  const code = colonIdx > 0 ? msg.slice(0, colonIdx).trim() : "INTERNAL_ERROR";
  const cleanMsg = colonIdx > 0 ? msg.slice(colonIdx + 1).trim() : msg;

  switch (code) {
    case "INVALID_SESSION":
    case "INACTIVE_TABLE":
      return { message: cleanMsg, status: 401, code };
    case "SESSION_NOT_APPROVED":
      return { message: cleanMsg, status: 403, code };
    case "REQUEST_EXPIRED":
      return { message: cleanMsg, status: 410, code };
    case "TABLE_ALREADY_IN_USE":
    case "REQUEST_ALREADY_DECIDED":
      return { message: cleanMsg, status: 409, code };
    case "CAFE_CLOSED":
    case "ORDERS_PAUSED":
    case "ITEM_UNAVAILABLE":
    case "ITEM_NOT_FOUND":
    case "EMPTY_CART":
    case "TOO_MANY_ITEMS":
    case "INVALID_QUANTITY":
    case "INVALID_TRANSITION":
    case "REASON_REQUIRED":
    case "INVALID_PAYMENT_STATE":
    case "CANNOT_APPROVE":
      return { message: cleanMsg, status: 422, code };
    case "IDEMPOTENCY_CONFLICT":
    case "VERSION_CONFLICT":
    case "ALREADY_REVIEWED":
    case "ALREADY_PAID":
    case "DUPLICATE_REQUEST":
      return { message: cleanMsg, status: 409, code };
    case "ORDER_NOT_FOUND":
    case "REQUEST_NOT_FOUND":
      return { message: cleanMsg, status: 404, code };
    default:
      return { message: "Unable to process request. Please try again.", status: 500, code: "INTERNAL_ERROR" };
  }
}
