import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  evaluateAdminCoordinateCapture,
  evaluateLocationEligibility,
  haversineDistanceMeters,
} from "@/lib/business/location";

const mockGetVerifiedSession = vi.fn();
const mockSettingsSingle = vi.fn();
const mockSessionUpdateEq2 = vi.fn();

vi.mock("@/lib/security/session", () => ({
  getVerifiedOrderingSession: () => mockGetVerifiedSession(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: (table: string) => {
      if (table === "cafe_settings") {
        return {
          select: () => ({
            eq: () => ({
              single: () => mockSettingsSingle(),
            }),
          }),
        };
      }
      if (table === "ordering_sessions") {
        return {
          update: () => ({
            eq: () => ({
              eq: () => mockSessionUpdateEq2(),
            }),
          }),
        };
      }
      return {};
    },
  }),
}));

describe("Haversine & Location Eligibility", () => {
  const CAFE_LAT = 28.613939;
  const CAFE_LON = 77.209021;

  it("accepts customer within 100m radius with good accuracy (<= 50m)", () => {
    // ~33m north of cafe
    const res = evaluateLocationEligibility({
      customerLat: 28.614239,
      customerLon: 77.209021,
      accuracyMeters: 15,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.distanceMeters).toBeLessThan(50);
    }
  });

  it("rejects customer outside 100m radius without leaking cafe coordinates", () => {
    // ~556m north of cafe
    const res = evaluateLocationEligibility({
      customerLat: 28.618939,
      customerLon: 77.209021,
      accuracyMeters: 10,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("OUT_OF_RANGE");
      expect(res.status).toBe(403);
      expect(res.message).not.toContain("28.613939");
      expect(res.message).not.toContain("77.209021");
    }
  });

  it("rejects poor GPS accuracy (> 50m)", () => {
    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT,
      customerLon: CAFE_LON,
      accuracyMeters: 85,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("POOR_ACCURACY");
      expect(res.status).toBe(422);
    }
  });

  it("rejects manipulated or invalid coordinates", () => {
    expect(
      evaluateLocationEligibility({
        customerLat: 95,
        customerLon: CAFE_LON,
        accuracyMeters: 10,
        cafeLat: CAFE_LAT,
        cafeLon: CAFE_LON,
        allowedRadiusMeters: 100,
        maxAccuracyMeters: 50,
      }).ok
    ).toBe(false);

    expect(
      evaluateLocationEligibility({
        customerLat: Number.NaN,
        customerLon: CAFE_LON,
        accuracyMeters: -1,
        cafeLat: CAFE_LAT,
        cafeLon: CAFE_LON,
        allowedRadiusMeters: 100,
        maxAccuracyMeters: 50,
      }).ok
    ).toBe(false);
  });

  it("computes accurate Haversine distance", () => {
    const d = haversineDistanceMeters(28.613939, 77.209021, 28.614839, 77.209021);
    expect(d).toBeGreaterThan(95);
    expect(d).toBeLessThan(105);
  });
});

describe("POST /api/location/verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettingsSingle.mockResolvedValue({
      data: {
        cafe_latitude: 28.613939,
        cafe_longitude: 77.209021,
        allowed_radius_meters: 100,
        max_location_accuracy_meters: 50,
        require_location_verification: true,
      },
      error: null,
    });
    mockSessionUpdateEq2.mockResolvedValue({ error: null });
  });

  it("rejects verification when table session is expired or missing", async () => {
    mockGetVerifiedSession.mockResolvedValue(null);
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.613939, longitude: 77.209021, accuracy: 15 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("rejects out-of-range coordinates with 403 and does not mark session verified", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "t-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.62, longitude: 77.209021, accuracy: 15 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(mockSessionUpdateEq2).not.toHaveBeenCalled();
  });

  it("issues 5-minute verification when customer is near the cafe", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "t-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/location/verify/route");
    const before = Date.now();
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.614, longitude: 77.209021, accuracy: 15 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.verified).toBe(true);
    const expiresMs = new Date(json.data.expiresAt).getTime();
    expect(expiresMs - before).toBeGreaterThan(4.5 * 60 * 1000);
    expect(expiresMs - before).toBeLessThanOrEqual(5.1 * 60 * 1000);
    expect(mockSessionUpdateEq2).toHaveBeenCalledTimes(1);
  });

  it("returns 200 for valid coordinates with 20m accuracy", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "t-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.613939, longitude: 77.209021, accuracy: 20 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
  });

  it("returns 422 POOR_ACCURACY for valid coordinates with 200m accuracy", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "t-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.613939, longitude: 77.209021, accuracy: 200 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("POOR_ACCURACY");
  });

  it("returns 422 POOR_ACCURACY (not INVALID_COORDS) when accuracy > 10,000m", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "t-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.613939, longitude: 77.209021, accuracy: 25000 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("POOR_ACCURACY");
  });

  it("returns 400 INVALID_COORDS for invalid latitude/longitude", async () => {
    mockGetVerifiedSession.mockResolvedValue({
      sessionId: "sess-1",
      tableId: "t-1",
      tableNumber: "01",
    });
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 120, longitude: 200, accuracy: 15 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("INVALID_COORDS");
  });
});

describe("Admin coordinate capture evaluation", () => {
  it("rejects poor accuracy (> 50m) without applying coordinates", () => {
    const res = evaluateAdminCoordinateCapture(28.613939, 77.209021, 180);
    expect(res.accepted).toBe(false);
    expect(res.accuracyMeters).toBe(180);
  });

  it("accepts accurate coordinates (<= 50m)", () => {
    const res = evaluateAdminCoordinateCapture(28.613939, 77.209021, 18);
    expect(res.accepted).toBe(true);
    expect(res.accuracyMeters).toBe(18);
  });
});
