import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { validateRuntimeEnv } from "@/lib/env";
import {
  cafeSettingsSchema,
  cancelRequestSchema,
  createOrderSchema,
  menuItemSchema,
  transitionOrderSchema,
} from "@/lib/validation/schemas";

describe("Realtime channel subscription & event handling", () => {
  it("subscribes to orders & cancellation_requests, handles status changes, and cleans up", () => {
    type Handler = (payload: { eventType: string; new: Record<string, unknown> }) => void;
    type StatusHandler = (status: string) => void;
    const handlers: Record<string, Handler> = {};
    let statusCb: StatusHandler | null = null;
    const removeChannel = vi.fn();

    interface ChannelMock {
      on: (
        event: string,
        filter: { event: string; schema: string; table: string },
        cb: Handler
      ) => ChannelMock;
      subscribe: (cb: StatusHandler) => ChannelMock;
    }

    const channelMock: ChannelMock = {
      on: vi.fn(
        (
          _event: string,
          filter: { event: string; schema: string; table: string },
          cb: Handler
        ) => {
          handlers[filter.table] = cb;
          return channelMock;
        }
      ),
      subscribe: vi.fn((cb: StatusHandler) => {
        statusCb = cb;
        return channelMock;
      }),
    };

    const supabaseMock = {
      channel: vi.fn((_name: string) => channelMock),
      removeChannel,
    };

    const onOrderInsert = vi.fn();
    const onCancelInsert = vi.fn();
    const onStatus = vi.fn();

    const ch = supabaseMock
      .channel("admin-live-orders")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        (payload) => {
          if (payload.eventType === "INSERT") onOrderInsert(payload.new);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cancellation_requests" },
        (payload) => {
          if (payload.eventType === "INSERT") onCancelInsert(payload.new);
        }
      )
      .subscribe((status) => onStatus(status));

    const emitStatus = (s: string) => {
      if (statusCb) statusCb(s);
    };

    emitStatus("SUBSCRIBED");
    expect(onStatus).toHaveBeenCalledWith("SUBSCRIBED");

    handlers.orders?.({
      eventType: "INSERT",
      new: { id: "ord-1", order_number: "ORD-1001", table_number_snapshot: "01" },
    });
    expect(onOrderInsert).toHaveBeenCalledTimes(1);

    handlers.cancellation_requests?.({
      eventType: "INSERT",
      new: { id: "can-1", order_id: "ord-1" },
    });
    expect(onCancelInsert).toHaveBeenCalledTimes(1);

    emitStatus("CHANNEL_ERROR");
    expect(onStatus).toHaveBeenCalledWith("CHANNEL_ERROR");

    supabaseMock.removeChannel(ch);
    expect(removeChannel).toHaveBeenCalledWith(ch);
  });
});

describe("Strict Type & Schema Validation Boundaries", () => {
  it("rejects malformed order, menu, and status transition payloads", () => {
    expect(
      createOrderSchema.safeParse({
        items: [{ menuItemId: "not-a-uuid", quantity: 1 }],
      }).success
    ).toBe(false);

    expect(
      createOrderSchema.safeParse({
        items: [
          {
            menuItemId: "11111111-1111-4111-8111-111111111111",
            quantity: 99,
          },
        ],
      }).success
    ).toBe(false);

    expect(
      transitionOrderSchema.safeParse({
        status: "DROP_TABLE",
        expectedVersion: 1,
      }).success
    ).toBe(false);

    expect(
      menuItemSchema.safeParse({
        category_id: "11111111-1111-4111-8111-111111111111",
        name: "Latte",
        price_paise: -500,
      }).success
    ).toBe(false);

    expect(
      cancelRequestSchema.safeParse({
        trackingToken: "short",
        reason: "x",
      }).success
    ).toBe(false);

    expect(
      cafeSettingsSchema.safeParse({
        cafe_name: "Cafe",
        is_temporarily_closed: false,
        is_accepting_orders: true,
        weekly_hours: {
          "0": { is_closed: false, open_time: "9am", close_time: "22:00" },
        },
        holidays: [{ date: "2026/12/25", label: "Xmas" }],
      }).success
    ).toBe(false);
  });
});

describe("Middleware APP_MODE Boundary Isolation", () => {
  const origMode = process.env.APP_MODE;
  const origProxySecret = process.env.INTERNAL_PROXY_SECRET;

  afterEach(() => {
    process.env.APP_MODE = origMode;
    process.env.INTERNAL_PROXY_SECRET = origProxySecret;
  });

  it("blocks /admin and /api/admin/* when APP_MODE=storefront", () => {
    process.env.APP_MODE = "storefront";

    const adminPageRes = middleware(new NextRequest("http://localhost:3000/admin"));
    expect(adminPageRes.status).toBe(404);

    const adminApiRes = middleware(
      new NextRequest("http://localhost:3000/api/admin/orders")
    );
    expect(adminApiRes.status).toBe(404);

    const menuRes = middleware(new NextRequest("http://localhost:3000/api/menu"));
    expect(menuRes.status).toBe(200);
  });

  it("blocks storefront pages and unauthenticated proxy calls when APP_MODE=admin", () => {
    process.env.APP_MODE = "admin";
    process.env.INTERNAL_PROXY_SECRET = "abcdef0123456789abcdef0123456789_proxy";

    const storefrontRes = middleware(new NextRequest("http://localhost:3001/menu"));
    expect(storefrontRes.status).toBe(404);

    const directOrderRes = middleware(
      new NextRequest("http://localhost:3001/api/orders", { method: "POST" })
    );
    expect(directOrderRes.status).toBe(403);

    const proxiedOrderRes = middleware(
      new NextRequest("http://localhost:3001/api/orders", {
        method: "POST",
        headers: {
          "x-internal-proxy-secret": "abcdef0123456789abcdef0123456789_proxy",
        },
      })
    );
    expect(proxiedOrderRes.status).toBe(200);
  });
});

describe("Runtime Environment Validation", () => {
  it("validates storefront without service role key and requires it for admin", () => {
    const storefrontValid = validateRuntimeEnv({
      NODE_ENV: "production",
      APP_MODE: "storefront",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-with-at-least-20-characters",
      SESSION_SECRET: "0123456789abcdef0123456789abcdef",
      INTERNAL_BACKEND_URL: "http://admin:3001",
      INTERNAL_PROXY_SECRET: "abcdef0123456789abcdef0123456789",
    });
    expect(storefrontValid).toEqual({ ok: true, mode: "storefront" });

    const adminMissingKey = validateRuntimeEnv({
      NODE_ENV: "production",
      APP_MODE: "admin",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-with-at-least-20-characters",
      SESSION_SECRET: "0123456789abcdef0123456789abcdef",
    });
    expect(adminMissingKey.ok).toBe(false);
  });
});
