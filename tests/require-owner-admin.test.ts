import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireOwnerAdmin } from "@/lib/security/admin-auth";

const mockGetUser = vi.fn();
const mockAdminRecord = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: mockGetUser },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: (table: string) => {
      if (table === "admins") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: mockAdminRecord,
              }),
            }),
          }),
        };
      }
      if (table === "admin_totp_secrets") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      return {};
    },
  }),
}));

describe("requireOwnerAdmin (production helper)", () => {
  const prevOtp = process.env.REQUIRE_LOGIN_OTP;
  const prevTotp = process.env.REQUIRE_ADMIN_TOTP;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.REQUIRE_LOGIN_OTP = "false";
    process.env.REQUIRE_ADMIN_TOTP = "false";
  });

  afterEach(() => {
    process.env.REQUIRE_LOGIN_OTP = prevOtp;
    process.env.REQUIRE_ADMIN_TOTP = prevTotp;
  });

  it("allows an active owner admin", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    mockAdminRecord.mockResolvedValue({
      data: {
        id: "owner-1",
        email: "owner@cafe.test",
        full_name: "Owner",
        role: "owner",
        is_active: true,
      },
      error: null,
    });

    const res = await requireOwnerAdmin();
    expect(res.forbidden).toBe(false);
    expect(res.admin?.id).toBe("owner-1");
  });

  it("rejects an active staff admin with forbidden=true", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "staff-1" } }, error: null });
    mockAdminRecord.mockResolvedValue({
      data: {
        id: "staff-1",
        email: "staff@cafe.test",
        full_name: "Staff",
        role: "staff",
        is_active: true,
      },
      error: null,
    });

    const res = await requireOwnerAdmin();
    expect(res).toEqual({ admin: null, forbidden: true });
  });

  it("rejects a missing or inactive admin with forbidden=false", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "ghost-1" } }, error: null });
    mockAdminRecord.mockResolvedValue({ data: null, error: null });

    const missingRes = await requireOwnerAdmin();
    expect(missingRes).toEqual({ admin: null, forbidden: false });

    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
    const noUserRes = await requireOwnerAdmin();
    expect(noUserRes).toEqual({ admin: null, forbidden: false });
  });
});
