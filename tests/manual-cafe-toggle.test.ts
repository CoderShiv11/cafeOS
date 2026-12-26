import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireActiveAdmin = vi.fn();
const mockGetVerifiedSession = vi.fn();
const mockRpc = vi.fn();
const mockAuditInsert = vi.fn().mockResolvedValue({ error: null });

let currentAcceptingOrders = false;
let currentLat: number | null = 12.9716;
let currentLng: number | null = 77.5946;
let currentRadius = 100;
let currentSessionLimit = 5;

vi.mock("@/lib/security/admin-auth", () => ({
  requireActiveAdmin: () => mockRequireActiveAdmin(),
}));

vi.mock("@/lib/security/session", () => ({
  getVerifiedOrderingSession: () => mockGetVerifiedSession(),
  ORDER_SESSION_COOKIE: "cafe_order_session",
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mockRpc,
    from: (table: string) => {
      if (table === "admin_activity_logs") {
        return { insert: mockAuditInsert };
      }
      if (table === "ordering_sessions") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  approved_session: true,
                  approved_at: new Date().toISOString(),
                  is_active: true,
                  expires_at: new Date(Date.now() + 60_000).toISOString(),
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "cafe_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  is_accepting_orders: currentAcceptingOrders,
                  is_temporarily_closed: false,
                  cafe_latitude: currentLat,
                  cafe_longitude: currentLng,
                  allowed_radius_meters: currentRadius,
                  order_rate_limit_per_session: currentSessionLimit,
                },
                error: null,
              }),
            }),
          }),
          update: (vals: { is_accepting_orders?: boolean }) => ({
            eq: () => ({
              select: () => ({
                single: async () => {
                  if (typeof vals.is_accepting_orders === "boolean") {
                    currentAcceptingOrders = vals.is_accepting_orders;
                  }
                  return {
                    data: {
                      id: true,
                      cafe_name: "CafeOS",
                      logo_url: null,
                      address: "",
                      contact_number: "",
                      timezone: "Asia/Kolkata",
                      is_temporarily_closed: false,
                      closure_reason: null,
                      is_accepting_orders: currentAcceptingOrders,
                      weekly_hours: {},
                      holidays: [],
                      session_ttl_minutes: 240,
                      updated_at: new Date().toISOString(),
                    },
                    error: null,
                  };
                },
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        update: () => ({ eq: async () => ({ error: null }) }),
      };
    },
  }),
}));

describe("Manual Cafe ON/OFF Control", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentAcceptingOrders = false;
    currentLat = 12.9716;
    currentLng = 77.5946;
    currentRadius = 100;
    currentSessionLimit = 5;
    delete process.env.CAFE_LATITUDE;
    delete process.env.CAFE_LONGITUDE;
    delete process.env.CAFE_RADIUS_METERS;
  });

  it("rejects unauthorized users from toggling cafe ON/OFF", async () => {
    mockRequireActiveAdmin.mockResolvedValue(null);
    const { PATCH } = await import("@/app/api/admin/settings/toggle/route");

    const res = await PATCH(
      new Request("http://localhost/api/admin/settings/toggle", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ is_accepting_orders: true }),
      })
    );
    expect(res.status).toBe(401);
    expect(currentAcceptingOrders).toBe(false);
  });

  it("allows authenticated active admin to toggle cafe ON and OFF", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "owner@cafe.test",
      full_name: "Owner",
      role: "OWNER",
      is_active: true,
    });
    const { PATCH } = await import("@/app/api/admin/settings/toggle/route");

    const onRes = await PATCH(
      new Request("http://localhost/api/admin/settings/toggle", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ is_accepting_orders: true }),
      })
    );
    expect(onRes.status).toBe(200);
    expect(currentAcceptingOrders).toBe(true);

    const offRes = await PATCH(
      new Request("http://localhost/api/admin/settings/toggle", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ is_accepting_orders: false }),
      })
    );
    expect(offRes.status).toBe(200);
    expect(currentAcceptingOrders).toBe(false);
    expect(mockAuditInsert).toHaveBeenCalledTimes(2);
  });

  it("blocks new orders when OFF and allows new orders when ON", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: `sess-toggle-${Date.now()}`,
      tableId: "table-01-uuid",
      tableNumber: "01",
    });
    mockRpc.mockResolvedValue({
      data: {
        orderId: "ord-toggle-1",
        orderNumber: "ORD-20261226-0001",
        tableNumber: "01",
        status: "NEW",
        paymentStatus: "UNPAID",
        totalPaise: 12000,
      },
      error: null,
    });

    const { POST } = await import("@/app/api/orders/route");

    // When OFF -> blocked with 403
    currentAcceptingOrders = false;
    const offRes = await POST(
      new Request("http://localhost/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-toggle-off-1",
        },
        body: JSON.stringify({
          items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
        }),
      })
    );
    expect(offRes.status).toBe(403);
    const offJson = await offRes.json();
    expect(offJson.error.message).toBe("Cafe is currently not accepting orders.");

    // When ON -> allowed with 201
    currentAcceptingOrders = true;
    const onRes = await POST(
      new Request("http://localhost/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-toggle-on-1",
        },
        body: JSON.stringify({
          items: [{ menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 }],
        }),
      })
    );
    expect(onRes.status).toBe(201);
  });

  it("allows existing order status transitions even while cafe is OFF", async () => {
    currentAcceptingOrders = false;
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "owner@cafe.test",
      full_name: "Owner",
      role: "OWNER",
      is_active: true,
    });
    mockRpc.mockResolvedValue({
      data: { id: "11111111-1111-4111-8111-111111111111", status: "ACCEPTED" },
      error: null,
    });

    const { PATCH } = await import("@/app/api/admin/orders/[id]/status/route");
    const res = await PATCH(
      new Request(
        "http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111/status",
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: "ACCEPTED", expectedVersion: 1 }),
        }
      ),
      {
        params: Promise.resolve({
          id: "11111111-1111-4111-8111-111111111111",
        }),
      }
    );
    expect(res.status).toBe(200);
  });
});
