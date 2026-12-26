import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetVerifiedSession = vi.fn();
const mockRequireActiveAdmin = vi.fn();
const mockRpc = vi.fn();

vi.mock("@/lib/security/session", () => ({
  getVerifiedOrderingSession: () => mockGetVerifiedSession(),
}));

vi.mock("@/lib/security/admin-auth", () => ({
  requireActiveAdmin: () => mockRequireActiveAdmin(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mockRpc,
  }),
}));

describe("API Authorization & Order Creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CAFE_LATITUDE = "12.9716";
    process.env.CAFE_LONGITUDE = "77.5946";
    process.env.CAFE_RADIUS_METERS = "100";
    process.env.ORDER_RATE_LIMIT_PER_SESSION = "5";
  });

  it("rejects order creation without a verified table session", async () => {
    mockGetVerifiedSession.mockResolvedValue(null);
    const { POST } = await import("@/app/api/orders/route");
    const req = new Request("http://localhost/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "12345678-1234-1234-1234-123456789012",
      },
      body: JSON.stringify({
        items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("rejects order creation without Idempotency-Key", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "table-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/orders/route");
    const req = new Request("http://localhost/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("ignores client-supplied price/tableId and delegates to create_order_atomic", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-table-01",
      tableId: "table-01-uuid",
      tableNumber: "01",
    });
    mockRpc.mockResolvedValue({
      data: {
        orderId: "ord-1",
        orderNumber: "ORD-20261225-0001",
        tableNumber: "01",
        status: "NEW",
        paymentStatus: "UNPAID",
        totalPaise: 15000,
      },
      error: null,
    });

    const { POST } = await import("@/app/api/orders/route");
    const req = new Request("http://localhost/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-key-12345678",
      },
      body: JSON.stringify({
        tableId: "table-02-hacked",
        totalPaise: 1,
        lat: 12.9716,
        lng: 77.5946,
        accuracy: 15,
        items: [
          {
            menuItemId: "11111111-1111-1111-1111-111111111111",
            quantity: 2,
            pricePaise: 1,
          },
        ],
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(mockRpc).toHaveBeenCalledWith(
      "create_order_atomic",
      expect.objectContaining({
        p_session_id: "sess-table-01",
        p_idempotency_key: "idem-key-12345678",
        p_items: [
          {
            menuItemId: "11111111-1111-1111-1111-111111111111",
            quantity: 2,
            specialInstructions: "",
          },
        ],
      })
    );
  });

  it("rejects order when location is missing, inaccurate (>150m), or outside cafe radius", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-geo-check",
      tableId: "table-01-uuid",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/orders/route");

    // Missing location
    const missingRes = await POST(
      new Request("http://localhost/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-geo-missing-1",
        },
        body: JSON.stringify({
          items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
        }),
      })
    );
    expect(missingRes.status).toBe(400);

    // Accuracy > 150m
    const lowAccRes = await POST(
      new Request("http://localhost/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-geo-lowacc-1",
        },
        body: JSON.stringify({
          lat: 12.9716,
          lng: 77.5946,
          accuracy: 250,
          items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
        }),
      })
    );
    expect(lowAccRes.status).toBe(400);

    // Outside cafe radius (~500m away)
    const outsideRes = await POST(
      new Request("http://localhost/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-geo-outside-1",
        },
        body: JSON.stringify({
          lat: 12.9761,
          lng: 77.5946,
          accuracy: 15,
          items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
        }),
      })
    );
    expect(outsideRes.status).toBe(403);
  });

  it("returns 429 with Retry-After on the 6th order in the same session", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: `sess-rl-${Date.now()}`,
      tableId: "table-01-uuid",
      tableNumber: "01",
    });
    mockRpc.mockResolvedValue({
      data: {
        orderId: "ord-rl",
        orderNumber: "ORD-20261225-0002",
        tableNumber: "01",
        status: "NEW",
        paymentStatus: "UNPAID",
        totalPaise: 1000,
      },
      error: null,
    });

    const { POST } = await import("@/app/api/orders/route");
    for (let i = 1; i <= 6; i++) {
      const res = await POST(
        new Request("http://localhost/api/orders", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `idem-rl-key-${i}-123456`,
          },
          body: JSON.stringify({
            lat: 12.9716,
            lng: 77.5946,
            accuracy: 15,
            items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
          }),
        })
      );
      if (i <= 5) {
        expect(res.status).toBe(201);
      } else {
        expect(res.status).toBe(429);
        expect(res.headers.get("Retry-After")).toBeTruthy();
      }
    }
  });

  it("blocks anonymous users from marking orders paid", async () => {
    mockRequireActiveAdmin.mockResolvedValue(null);
    const { PATCH } = await import("@/app/api/admin/orders/[id]/payment/route");
    const req = new Request("http://localhost/api/admin/orders/ord-1/payment", {
      method: "PATCH",
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "ord-1" }) });
    expect(res.status).toBe(401);
  });

  it("rejects negative or zero item quantities on order creation", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "table-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/orders/route");
    const req = new Request("http://localhost/api/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-key-12345678",
      },
      body: JSON.stringify({
        items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: -3 }],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("rejects malformed UUID params on admin endpoints", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "admin@otosolutions.in",
      full_name: "Owner",
      role: "owner",
      is_active: true,
    });
    const { PATCH } = await import("@/app/api/admin/orders/[id]/payment/route");
    const req = new Request("http://localhost/api/admin/orders/not-a-uuid/payment", {
      method: "PATCH",
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(res.status).toBe(400);
  });
});
