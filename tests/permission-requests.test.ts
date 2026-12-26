import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetVerifiedSession = vi.fn();
const mockRequireActiveAdmin = vi.fn();
const mockAuditInsert = vi.fn().mockResolvedValue({ error: null });

interface PermRow {
  id: string;
  table_id: string;
  session_id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

let permRows: PermRow[] = [];
let sessionApproved = false;
let sessionApprovedAt: string | null = null;

vi.mock("@/lib/security/session", () => ({
  getVerifiedOrderingSession: () => mockGetVerifiedSession(),
  ORDER_SESSION_COOKIE: "cafe_order_session",
}));

vi.mock("@/lib/security/admin-auth", () => ({
  requireActiveAdmin: () => mockRequireActiveAdmin(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "decide_permission_request") {
        const reqId = String(args.p_request_id);
        const decision = String(args.p_decision) as "approved" | "rejected";
        const adminId = String(args.p_admin_id);
        const row = permRows.find((r) => r.id === reqId);
        if (!row || row.status !== "pending") {
          return {
            data: null,
            error: {
              message:
                "REQUEST_ALREADY_DECIDED: Permission request was already decided",
            },
          };
        }
        if (new Date(row.expires_at).getTime() <= Date.now()) {
          row.status = "expired";
          return {
            data: null,
            error: { message: "REQUEST_EXPIRED: Permission request has expired" },
          };
        }
        row.status = decision;
        row.decided_at = new Date().toISOString();
        row.decided_by = adminId;
        if (decision === "approved") {
          sessionApproved = true;
          sessionApprovedAt = row.decided_at;
        }
        return {
          data: {
            id: row.id,
            tableId: row.table_id,
            sessionId: row.session_id,
            status: row.status,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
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
                  id: "sess-perm-1",
                  is_active: true,
                  expires_at: new Date(Date.now() + 3600_000).toISOString(),
                  approved_session: sessionApproved,
                  approved_at: sessionApprovedAt,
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
                  is_accepting_orders: true,
                  is_temporarily_closed: false,
                  order_rate_limit_per_session: 5,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "table_permission_requests") {
        return {
          update: (vals: { status: "expired" }) => ({
            eq: () => ({
              eq: () => ({
                lte: async (_col: string, nowIso: string) => {
                  for (const r of permRows) {
                    if (
                      r.status === "pending" &&
                      new Date(r.expires_at).getTime() <=
                        new Date(nowIso).getTime()
                    ) {
                      r.status = vals.status;
                    }
                  }
                  return { error: null };
                },
              }),
            }),
          }),
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [...permRows].reverse(),
                error: null,
              }),
            }),
          }),
          insert: (payload: {
            table_id: string;
            session_id: string;
            status: "pending";
            expires_at: string;
          }) => ({
            select: () => ({
              single: async () => {
                const newRow: PermRow = {
                  id: `11111111-1111-4111-8111-00000000000${permRows.length + 1}`,
                  table_id: payload.table_id,
                  session_id: payload.session_id,
                  status: payload.status,
                  created_at: new Date().toISOString(),
                  expires_at: payload.expires_at,
                  decided_at: null,
                  decided_by: null,
                };
                permRows.push(newRow);
                return { data: newRow, error: null };
              },
            }),
          }),
        };
      }
      return {};
    },
  }),
}));

describe("Staff Table-Session Permission Flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permRows = [];
    sessionApproved = false;
    sessionApprovedAt = null;
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-perm-1",
      tableId: "table-01-from-cookie",
      tableNumber: "01",
    });
    mockRequireActiveAdmin.mockResolvedValue({
      id: "admin-1",
      email: "owner@cafe.test",
      full_name: "Owner",
      role: "owner",
      is_active: true,
    });
  });

  it("rejects customer ordering before staff approval with SESSION_NOT_APPROVED", async () => {
    const { POST } = await import("@/app/api/orders/route");
    const res = await POST(
      new Request("http://localhost/api/orders", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-unapproved-1",
        },
        body: JSON.stringify({
          items: [
            { menuItemId: "11111111-1111-1111-1111-111111111111", quantity: 1 },
          ],
        }),
      })
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe("SESSION_NOT_APPROVED");
  });

  it("ignores client-supplied tableId and uses signed session cookie", async () => {
    const { POST } = await import("@/app/api/permission-requests/route");
    const res = await POST(
      new Request("http://localhost/api/permission-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tableId: "table-99-spoofed" }),
      })
    );
    expect(res.status).toBe(201);
    expect(permRows[0]?.table_id).toBe("table-01-from-cookie");
  });

  it("enforces max 3 permission requests per session including rejected/expired", async () => {
    const { POST } = await import("@/app/api/permission-requests/route");

    // Attempt 1 -> rejected
    const r1 = await POST(
      new Request("http://localhost/api/permission-requests", { method: "POST" })
    );
    expect(r1.status).toBe(201);
    permRows[0].status = "rejected";

    // Attempt 2 -> expired
    const r2 = await POST(
      new Request("http://localhost/api/permission-requests", { method: "POST" })
    );
    expect(r2.status).toBe(201);
    permRows[1].status = "expired";

    // Attempt 3 -> rejected
    const r3 = await POST(
      new Request("http://localhost/api/permission-requests", { method: "POST" })
    );
    expect(r3.status).toBe(201);
    permRows[2].status = "rejected";

    // Attempt 4 -> refused (403 REQUEST_LIMIT_REACHED)
    const r4 = await POST(
      new Request("http://localhost/api/permission-requests", { method: "POST" })
    );
    expect(r4.status).toBe(403);
    const j4 = await r4.json();
    expect(j4.error.code).toBe("REQUEST_LIMIT_REACHED");
  });

  it("expires pending requests after 2 minutes", async () => {
    permRows.push({
      id: "11111111-1111-4111-8111-000000000009",
      table_id: "table-01-from-cookie",
      session_id: "sess-perm-1",
      status: "pending",
      created_at: new Date(Date.now() - 130_000).toISOString(),
      expires_at: new Date(Date.now() - 10_000).toISOString(),
      decided_at: null,
      decided_by: null,
    });

    const { GET } = await import("@/app/api/permission-requests/current/route");
    const res = await GET(
      new Request("http://localhost/api/permission-requests/current")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.status).toBe("expired");
    expect(json.data.attemptsRemaining).toBe(2);
  });

  it("prevents double-accept race on decide_permission_request", async () => {
    const reqId = "11111111-1111-4111-8111-000000000001";
    permRows.push({
      id: reqId,
      table_id: "table-01-from-cookie",
      session_id: "sess-perm-1",
      status: "pending",
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 120_000).toISOString(),
      decided_at: null,
      decided_by: null,
    });

    const { PATCH } = await import(
      "@/app/api/admin/permission-requests/[id]/route"
    );

    const first = await PATCH(
      new Request(`http://localhost/api/admin/permission-requests/${reqId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
      { params: Promise.resolve({ id: reqId }) }
    );
    expect(first.status).toBe(200);
    expect(sessionApproved).toBe(true);

    // Second decision on same request must fail
    const second = await PATCH(
      new Request(`http://localhost/api/admin/permission-requests/${reqId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
      { params: Promise.resolve({ id: reqId }) }
    );
    expect(second.status).toBeGreaterThanOrEqual(400);
  });
});
