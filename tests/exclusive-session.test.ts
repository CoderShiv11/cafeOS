import crypto from "crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const activeByTable = new Map<string, string>();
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
    rpc: async (fnName: string, args: { p_token_hash: string; p_session_token_hash: string }) => {
      if (fnName !== "claim_table_session_atomic") {
        return { data: null, error: { message: "Unknown RPC" } };
      }

      // Map token hashes to simulated tables
      const tableMap: Record<string, { tableId: string; tableNumber: string; isActive: boolean }> = {
        // hash of "valid-table-01-token-abcdef"
        [crypto.createHash("sha256").update("valid-table-01-token-abcdef").digest("hex")]: {
          tableId: "11111111-1111-1111-1111-111111111111",
          tableNumber: "01",
          isActive: true,
        },
        [crypto.createHash("sha256").update("valid-table-02-token-abcdef").digest("hex")]: {
          tableId: "22222222-2222-2222-2222-222222222222",
          tableNumber: "02",
          isActive: true,
        },
        [crypto.createHash("sha256").update("inactive-table-03-token-abc").digest("hex")]: {
          tableId: "33333333-3333-3333-3333-333333333333",
          tableNumber: "03",
          isActive: false,
        },
      };

      const target = tableMap[args.p_token_hash];
      if (!target) {
        return {
          data: null,
          error: { message: "INVALID_QR: This table QR code is invalid or has been deactivated." },
        };
      }
      if (!target.isActive) {
        return {
          data: null,
          error: { message: "INACTIVE_TABLE: This table is currently inactive." },
        };
      }

      if (activeByTable.has(target.tableId)) {
        return {
          data: null,
          error: {
            message:
              "TABLE_ALREADY_IN_USE: This table is already being used for ordering. Please contact the cafe staff if you need assistance.",
          },
        };
      }

      activeByTable.set(target.tableId, args.p_session_token_hash);
      return {
        data: {
          sessionId: `sess-${target.tableNumber}`,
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
                  const had = activeByTable.delete(tableId);
                  return { data: had ? [{ id: "sess-01" }] : [], error: null };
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
  activeByTable.clear();
  mockAdmin = null;
  mockLogsInsert.mockReset();
});

describe("First Scan Wins & Exclusive Table Ownership", () => {
  it("grants access to Customer A and blocks Customers B, C, D with 409 TABLE_ALREADY_IN_USE", async () => {
    const { POST } = await import("@/app/api/qr/verify/route");

    const scan = (ip: string, token = "valid-table-01-token-abcdef") =>
      POST(
        new Request("http://localhost/api/qr/verify", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-nf-client-connection-ip": ip,
          },
          body: JSON.stringify({ token }),
        })
      );

    const resA = await scan("10.0.0.1");
    expect(resA.status).toBe(200);
    expect(resA.headers.get("set-cookie")).toContain("cafe_order_session=");

    for (const ip of ["10.0.0.2", "10.0.0.3", "10.0.0.4"]) {
      const res = await scan(ip);
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("TABLE_ALREADY_IN_USE");
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });

  it("allows only ONE winner on simultaneous scans of Table 01", async () => {
    const { POST } = await import("@/app/api/qr/verify/route");
    const makeReq = (ip: string) =>
      POST(
        new Request("http://localhost/api/qr/verify", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-nf-client-connection-ip": ip,
          },
          body: JSON.stringify({ token: "valid-table-01-token-abcdef" }),
        })
      );

    const [r1, r2] = await Promise.all([makeReq("10.0.1.1"), makeReq("10.0.1.2")]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
  });

  it("gives Table 02 its own independent owner while Table 01 is occupied", async () => {
    const { POST } = await import("@/app/api/qr/verify/route");
    const res1 = await POST(
      new Request("http://localhost/api/qr/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "valid-table-01-token-abcdef" }),
      })
    );
    const res2 = await POST(
      new Request("http://localhost/api/qr/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "valid-table-02-token-abcdef" }),
      })
    );
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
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

  it("allows authorized admin to reset table session so next customer can scan", async () => {
    const { POST: verifyQr } = await import("@/app/api/qr/verify/route");
    const { POST: resetTable } = await import(
      "@/app/api/admin/tables/[id]/session/reset/route"
    );

    // A claims Table 01
    expect(
      (
        await verifyQr(
          new Request("http://localhost/api/qr/verify", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ token: "valid-table-01-token-abcdef" }),
          })
        )
      ).status
    ).toBe(200);

    // Anonymous user cannot reset Table 01
    const unauthReset = await resetTable(
      new Request("http://localhost/api/admin/tables/11111111-1111-1111-1111-111111111111/session/reset", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "11111111-1111-1111-1111-111111111111" }) }
    );
    expect(unauthReset.status).toBe(401);

    // Active admin resets Table 01
    mockAdmin = { id: "admin-1" };
    const adminReset = await resetTable(
      new Request("http://localhost/api/admin/tables/11111111-1111-1111-1111-111111111111/session/reset", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "11111111-1111-1111-1111-111111111111" }) }
    );
    expect(adminReset.status).toBe(200);
    expect(mockLogsInsert).toHaveBeenCalledTimes(1);

    // Next customer can now claim Table 01
    const nextScan = await verifyQr(
      new Request("http://localhost/api/qr/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "valid-table-01-token-abcdef" }),
      })
    );
    expect(nextScan.status).toBe(200);
  });
});
