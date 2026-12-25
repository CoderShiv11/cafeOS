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

describe("Haversine distance & accuracy-aware eligibility", () => {
  const CAFE_LAT = 28.613939;
  const CAFE_LON = 77.209021;

  it("TEST A: identical coordinates -> 0m and accepted with good accuracy", () => {
    const d = haversineDistanceMeters(CAFE_LAT, CAFE_LON, CAFE_LAT, CAFE_LON);
    expect(d).toBe(0);

    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT,
      customerLon: CAFE_LON,
      accuracyMeters: 15,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(true);
  });

  it("TEST B: ~50m apart -> accepted when D + A <= 100m", () => {
    // 0.00045 deg lat ~ 50m
    const d = haversineDistanceMeters(CAFE_LAT, CAFE_LON, CAFE_LAT + 0.00045, CAFE_LON);
    expect(d).toBeGreaterThan(45);
    expect(d).toBeLessThan(55);

    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT + 0.00045,
      customerLon: CAFE_LON,
      accuracyMeters: 20, // 50 + 20 = 70 <= 100
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(true);
  });

  it("~100m apart with 15m accuracy -> LOCATION_UNCERTAIN (boundary overlap)", () => {
    // 0.0009 deg lat ~ 100m
    const d = haversineDistanceMeters(CAFE_LAT, CAFE_LON, CAFE_LAT + 0.0009, CAFE_LON);
    expect(d).toBeGreaterThan(95);
    expect(d).toBeLessThan(105);

    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT + 0.0009,
      customerLon: CAFE_LON,
      accuracyMeters: 15, // [85, 115] overlaps 100
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("LOCATION_UNCERTAIN");
      expect(res.status).toBe(422);
    }
  });

  it("TEST C: ~150m apart -> LOCATION_OUTSIDE_RADIUS (D - A > 100m)", () => {
    // 0.00135 deg lat ~ 150m
    const d = haversineDistanceMeters(CAFE_LAT, CAFE_LON, CAFE_LAT + 0.00135, CAFE_LON);
    expect(d).toBeGreaterThan(145);
    expect(d).toBeLessThan(155);

    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT + 0.00135,
      customerLon: CAFE_LON,
      accuracyMeters: 15, // 150 - 15 = 135 > 100
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("LOCATION_OUTSIDE_RADIUS");
      expect(res.status).toBe(403);
      expect(res.message).not.toContain("28.613939");
    }
  });

  it("TEST D: GPS accuracy 200m -> POOR_ACCURACY", () => {
    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT,
      customerLon: CAFE_LON,
      accuracyMeters: 200,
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

  it("TEST E: rejects invalid, reversed, and NaN coordinates", () => {
    // Invalid latitude (> 90)
    const badLat = evaluateLocationEligibility({
      customerLat: 95,
      customerLon: CAFE_LON,
      accuracyMeters: 10,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(badLat.ok).toBe(false);
    if (!badLat.ok) expect(badLat.code).toBe("INVALID_COORDINATES");

    // Invalid longitude (> 180)
    const badLon = evaluateLocationEligibility({
      customerLat: CAFE_LAT,
      customerLon: 185,
      accuracyMeters: 10,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(badLon.ok).toBe(false);
    if (!badLon.ok) expect(badLon.code).toBe("INVALID_COORDINATES");

    // NaN coordinates
    const nanRes = evaluateLocationEligibility({
      customerLat: Number.NaN,
      customerLon: CAFE_LON,
      accuracyMeters: 10,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(nanRes.ok).toBe(false);
    if (!nanRes.ok) expect(nanRes.code).toBe("INVALID_COORDINATES");

    // Reversed lat/lon (e.g. lon 77.2, lat 28.6 swapped -> ~77.2, 28.6) fails outside radius
    const reversedRes = evaluateLocationEligibility({
      customerLat: CAFE_LON,
      customerLon: CAFE_LAT,
      accuracyMeters: 10,
      cafeLat: CAFE_LAT,
      cafeLon: CAFE_LON,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(reversedRes.ok).toBe(false);
  });

  it("TEST F: missing cafe coordinates -> CAFE_COORDINATES_MISSING (never auto-approves)", () => {
    const res = evaluateLocationEligibility({
      customerLat: CAFE_LAT,
      customerLon: CAFE_LON,
      accuracyMeters: 10,
      cafeLat: null,
      cafeLon: null,
      allowedRadiusMeters: 100,
      maxAccuracyMeters: 50,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("CAFE_COORDINATES_MISSING");
      expect(res.status).toBe(503);
    }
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

  it("TEST G: rejects when table session is expired or missing (SESSION_EXPIRED)", async () => {
    mockGetVerifiedSession.mockResolvedValue(null);
    const { POST } = await import("@/app/api/location/verify/route");
    const req = new Request("http://localhost/api/location/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 28.613939, longitude: 77.209021, accuracy: 15 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error.code).toBe("SESSION_EXPIRED");
  });

  it("returns 422 POOR_ACCURACY when accuracy > 10,000m", async () => {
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

  it("TEST K: issues 5-minute verification and allows clean re-verification", async () => {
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
});

describe("Admin coordinate capture evaluation (25m target)", () => {
  it("rejects poor accuracy (> 25m) without applying coordinates", () => {
    const res = evaluateAdminCoordinateCapture(28.613939, 77.209021, 40);
    expect(res.accepted).toBe(false);
    expect(res.accuracyMeters).toBe(40);
  });

  it("accepts accurate coordinates (<= 25m)", () => {
    const res = evaluateAdminCoordinateCapture(28.613939, 77.209021, 18);
    expect(res.accepted).toBe(true);
    expect(res.accuracyMeters).toBe(18);
  });
});
