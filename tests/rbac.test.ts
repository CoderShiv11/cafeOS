import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireActiveAdmin = vi.fn();
const mockAuditInsert = vi.fn().mockResolvedValue({ error: null });

vi.mock("@/lib/security/admin-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/security/admin-auth")>(
    "@/lib/security/admin-auth"
  );
  return {
    ...actual,
    requireActiveAdmin: () => mockRequireActiveAdmin(),
    requireOwnerAdmin: async () => {
      const admin = await mockRequireActiveAdmin();
      if (!admin) return { admin: null, forbidden: false };
      if (String(admin.role).toLowerCase() !== "owner") {
        return { admin: null, forbidden: true };
      }
      return { admin, forbidden: false };
    },
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: (table: string) => {
      if (table === "admin_activity_logs") {
        return {
          insert: mockAuditInsert,
          select: () => ({
            order: () => ({
              limit: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      if (table === "orders") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  order_number: "ORD-1",
                  table_number_snapshot: "01",
                  total_paise: 10000,
                },
                error: null,
              }),
            }),
          }),
          delete: () => ({
            eq: async () => ({ error: null }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            single: async () => ({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

describe("Admin & Staff RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forbids staff from deleting orders while allowing owners", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "staff-1",
      email: "staff@cafe.test",
      full_name: "Staff",
      role: "staff",
      is_active: true,
    });
    const { DELETE } = await import("@/app/api/admin/orders/[id]/route");
    const staffRes = await DELETE(
      new Request("http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(staffRes.status).toBe(403);

    mockRequireActiveAdmin.mockResolvedValue({
      id: "owner-1",
      email: "owner@cafe.test",
      full_name: "Owner",
      role: "owner",
      is_active: true,
    });
    const ownerRes = await DELETE(
      new Request("http://localhost/api/admin/orders/11111111-1111-4111-8111-111111111111", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }
    );
    expect(ownerRes.status).toBe(200);
  });

  it("forbids staff from viewing security audit logs while allowing owners", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "staff-1",
      email: "staff@cafe.test",
      full_name: "Staff",
      role: "staff",
      is_active: true,
    });
    const { GET } = await import("@/app/api/admin/audit-logs/route");
    const staffRes = await GET(new Request("http://localhost/api/admin/audit-logs"));
    expect(staffRes.status).toBe(403);

    mockRequireActiveAdmin.mockResolvedValue({
      id: "owner-1",
      email: "owner@cafe.test",
      full_name: "Owner",
      role: "owner",
      is_active: true,
    });
    const ownerRes = await GET(new Request("http://localhost/api/admin/audit-logs"));
    expect(ownerRes.status).toBe(200);
  });

  it("forbids staff from modifying cafe settings", async () => {
    mockRequireActiveAdmin.mockResolvedValue({
      id: "staff-1",
      email: "staff@cafe.test",
      full_name: "Staff",
      role: "staff",
      is_active: true,
    });
    const { PATCH } = await import("@/app/api/admin/settings/route");
    const staffRes = await PATCH(
      new Request("http://localhost/api/admin/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(staffRes.status).toBe(403);
  });
});
