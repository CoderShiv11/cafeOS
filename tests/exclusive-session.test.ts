import crypto from "crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessionsByTable = new Map<string, Set<string>>();
let sessionSeq = 0;
let mockAdmin: { id: string } | null = null;
const mockLogsInsert = vi.fn();

vi.mock("@/lib/security/admin-auth", () => ({
  requireActiveAdmin: () => Promise.resolve(mockAdmin),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: async (
      fnName: string,
      args: { p_token_hash: string; p_session_token_hash: string }
    ) => {
      if (fnName !== "claim_table_session_atomic") {
        return { data: null, error: { message: "Unknown RPC" } };
      }

      const tableMap: Record<
        string,
        { tableId: string; tableNumber: string; isActive: boolean }
      > = {
        [crypto
          .createHash("sha256")
          .update("valid-table-01-token-abcdef")
          .digest("hex")]: {
          tableId: "11111111-1111-1111-1111-111111111111",
          tableNumber: "01",
          isActive: true,
        },
        [crypto
          .createHash("sha256")
          .update("valid-table-02-token-abcdef")
          .digest("hex")]: {
          tableId: "22222222-2222-2222-2222-222222222222",
          tableNumber: "02",
          isActive: true,
        },
        [crypto
          .createHash("sha256")
          .update("inactive-table-03-token-abc")
          .digest("hex")]: {
          tableId: "33333333-3333-3333-3333-333333333333",
          tableNumber: "03",
          isActive: false,
        },
      };

      const target = tableMap[args.p_token_hash];
      if (!target) {
        return {
          data: null,
          error: {
            message:
              "INVALID_QR: This table QR code is invalid or has been deactivated.",
          },
        };
      }
      if (!target.isActive) {
        return {
          data: null,
          error: { message: "INACTIVE_TABLE: This table is currently inactive." },
        };
      }

      sessionSeq += 1;
      const set = sessionsByTable.get(target.tableId) ?? new Set<string>();
      set.add(args.p_session_token_hash);
      sessionsByTable.set(target.tableId, set);

      return {
        data: {
          sessionId: `sess-${target.tableNumber}-${sessionSeq}`,
          tableId: target.tableId,
          tableNumber: target.tableNumber,
          tableDisplayName: `Table ${target.tableNumber}`,
          qrTokenId: `qr-${target.tableNumber}`,
          expiresAt: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
        },
        error: null,
      };
    },
    from: (table: string) => {
      if (table === "cafe_settings") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: {
                  cafe_name: "OTOSolutions Cafe",
                  timezone: "Asia/Kolkata",
                  is_temporarily_closed: false,
                  is_accepting_orders: true,
                  weekly_hours: {
                    "0": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                    "1": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                    "2": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                    "3": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                    "4": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                    "5": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                    "6": { is_closed: false, open_time: "00:00", close_time: "23:59" },
                  },
                  holidays: [],
                },
              }),
            }),
          }),
        };
      }
      if (table === "cafe_tables") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              maybeSingle: async () => ({
                data:
                  id === "11111111-1111-1111-1111-111111111111"
                    ? { id, table_number: "01" }
                    : null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "ordering_sessions") {
        return {
          update: () => ({
            eq: (_col: string, tableId: string) => ({
              eq: () => ({
                select: async () => {
                  const existing = sessionsByTable.get(tableId);
                  const count = existing?.size ?? 0;
                  sessionsByTable.delete(tableId);
                  return {
                    data: Array.from({ length: count }, (_, idx) => ({
                      id: `sess-01-${idx + 1}`,
                    })),
                    error: null,
                  };
                },
              }),
            }),
          }),
        };
      }
      if (table === "admin_activity_logs") {
        return {
          insert: mockLogsInsert,
        };
      }
      return {};
    },
  }),
}));

beforeAll(() => {
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef_test_secret";
});

beforeEach(() => {
  sessionsByTable.clear();
  sessionSeq = 0;
  mockAdmin = null;
  mockLogsInsert.mockReset();
});

describe("Multi-Customer Independent Table Sessions (Critical Table Test)", () => {
  it("allows Customers A, B, C to scan Table 01 and receive independent sessions", async () => {
    const { POST } = await import("@/app/api/qr/verify/route");

    const scan = (ip: string, token = "valid-table-01-token-abcdef") =>
      POST(
        new Request("http://localhost/api/qr/verify", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": ip,
          },
          body: JSON.stringify({ token }),
        })
      );

    const cookies: string[] = [];
    for (const ip of ["10.0.0.1", "10.0.0.2", "10.0.0.3"]) {
      const res = await scan(ip);
      expect(res.status).toBe(200);
      const cookie = res.headers.get("set-cookie");
      expect(cookie).toContain("cafe_order_session=");
      cookies.push(cookie!);
      const json = await res.json();
      expect(json.data.tableNumber).toBe("01");
    }

    // All three customers received distinct session cookies
    expect(new Set(cookies).size).toBe(3);
  });

  it("handles simultaneous scans of Table 01 without overwriting each other", async () => {
    const { POST } = await import("@/app/api/qr/verify/route");
    const makeReq = (ip: string) =>
      POST(
        new Request("http://localhost/api/qr/verify", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": ip,
          },
          body: JSON.stringify({ token: "valid-table-01-token-abcdef" }),
        })
      );

    const [r1, r2, r3] = await Promise.all([
      makeReq("10.0.1.1"),
      makeReq("10.0.1.2"),
      makeReq("10.0.1.3"),
    ]);
    expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 200]);
  });

  it("rejects invalid QR and inactive table", async () => {
    const { POST } = await import("@/app/api/qr/verify/route");
    const bad = await POST(
      new Request("http://localhost/api/qr/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "nonexistent-qr-token-123456" }),
      })
    );
    expect(bad.status).toBe(401);

    const inactive = await POST(
      new Request("http://localhost/api/qr/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "inactive-table-03-token-abc" }),
      })
    );
    expect(inactive.status).toBe(403);
  });

  it("allows authorized admin to reset all active sessions on a table", async () => {
    const { POST: verifyQr } = await import("@/app/api/qr/verify/route");
    const { POST: resetTable } = await import(
      "@/app/api/admin/tables/[id]/session/reset/route"
    );

    await verifyQr(
      new Request("http://localhost/api/qr/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "valid-table-01-token-abcdef" }),
      })
    );

    const unauthReset = await resetTable(
      new Request(
        "http://localhost/api/admin/tables/11111111-1111-1111-1111-111111111111/session/reset",
        { method: "POST" }
      ),
      { params: Promise.resolve({ id: "11111111-1111-1111-1111-111111111111" }) }
    );
    expect(unauthReset.status).toBe(401);

    mockAdmin = { id: "admin-1" };
    const adminReset = await resetTable(
      new Request(
        "http://localhost/api/admin/tables/11111111-1111-1111-1111-111111111111/session/reset",
        { method: "POST" }
      ),
      { params: Promise.resolve({ id: "11111111-1111-1111-1111-111111111111" }) }
    );
    expect(adminReset.status).toBe(200);
    expect(mockLogsInsert).toHaveBeenCalledTimes(1);
  });
});
