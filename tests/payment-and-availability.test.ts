import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireActiveAdmin = vi.fn();
const mockGetVerifiedSession = vi.fn();
const mockRpc = vi.fn();
const mockAuditInsert = vi.fn().mockResolvedValue({ error: null });
const mockPaymentsUpsert = vi.fn().mockResolvedValue({ error: null });

let mockOrderRow: Record<string, unknown> | null = null;
let mockUpdatedOrderRow: Record<string, unknown> | null = null;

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
      if (table === "payments") {
        return { upsert: mockPaymentsUpsert };
      }
      if (table === "orders") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: mockOrderRow, error: null }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: mockUpdatedOrderRow,
                    error: null,
                  }),
                }),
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
                  id: true,
                  cafe_name: "CafeOS",
                  timezone: "Asia/Kolkata",
                  is_temporarily_closed: false,
                  closure_reason: null,
                  is_accepting_orders: false,
                  manual_override: "FORCE_CLOSED",
                  weekly_hours: {},
                  holidays: [],
                  session_ttl_minutes: 240,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "ordering_sessions") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "sess-1",
                  is_active: true,
                  expires_at: new Date(Date.now() + 60_000).toISOString(),
                  approved_session: true,
                  approved_at: new Date().toISOString(),
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

describe("Mark Paid API & Server-Side Cafe Closure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOrderRow = {
      id: "11111111-1111-4111-8111-111111111111",
      status: "ACCEPTED",
      payment_status: "UNPAID",
      total_paise: 25000,
      version: 1,
    };
    mockUpdatedOrderRow = {
      ...mockOrderRow,
      payment_status: "PAID",
      version: 2,
    };
  });

  it("rejects unauthorized mark-paid requests", async () => {
    mockRequireActiveAdmin.mockResolvedValue(null);
    const { PATCH } = await import("@/app/api/admin/orders/[id]/payment/route");
    const res = await PATCH(
      new Request("http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111/payment", {
        method: "PATCH",
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(res.status).toBe(401);
  });

  it("marks an eligible order as PAID via RPC", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "admin@cafe.test",
      full_name: "Admin",
      role: "owner",
      is_active: true,
    });
    mockRpc.mockResolvedValue({
      data: mockUpdatedOrderRow,
      error: null,
    });

    const { PATCH } = await import("@/app/api/admin/orders/[id]/payment/route");
    const res = await PATCH(
      new Request("http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111/payment", {
        method: "PATCH",
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.order.payment_status).toBe("PAID");
  });

  it("prevents duplicate payment updates with 409 ALREADY_PAID", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "admin@cafe.test",
      full_name: "Admin",
      role: "owner",
      is_active: true,
    });
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "ALREADY_PAID: Order is already marked as paid" },
    });

    const { PATCH } = await import("@/app/api/admin/orders/[id]/payment/route");
    const res = await PATCH(
      new Request("http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111/payment", {
        method: "PATCH",
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("ALREADY_PAID");
  });

  it("recovers cleanly via atomic fallback if RPC fails with 42703 missing metadata column", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "admin@cafe.test",
      full_name: "Admin",
      role: "owner",
      is_active: true,
    });
    mockRpc.mockResolvedValue({
      data: null,
      error: {
        code: "42703",
        message: 'column "metadata" of relation "admin_activity_logs" does not exist',
      },
    });

    const { PATCH } = await import("@/app/api/admin/orders/[id]/payment/route");
    const res = await PATCH(
      new Request("http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111/payment", {
        method: "PATCH",
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.order.payment_status).toBe("PAID");
    expect(mockPaymentsUpsert).toHaveBeenCalledTimes(1);
  });

  it("rejects new permission requests server-side when cafe is FORCE_CLOSED", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-closed-1",
      tableId: "table-1",
      tableNumber: "01",
    });

    const { POST } = await import("@/app/api/permission-requests/route");
    const res = await POST(
      new Request("http://localhost/api/permission-requests", {
        method: "POST",
      })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe("ORDERS_PAUSED");
  });
});
