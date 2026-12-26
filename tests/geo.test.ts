import { describe, expect, it } from "vitest";
import {
  getCafeLocationConfig,
  haversineDistanceMeters,
  isWithinCafeRadius,
  type CafeLocationConfig,
} from "@/lib/geo";

const CAFE_CFG: CafeLocationConfig = {
  latitude: 12.9716,
  longitude: 77.5946,
  radiusMeters: 100,
};

describe("Haversine & Cafe Radius Check", () => {
  it("accepts coordinates inside the cafe radius", () => {
    // ~15m north of cafe
    const res = isWithinCafeRadius(12.97173, 77.5946, CAFE_CFG);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.withinRadius).toBe(true);
      expect(res.distanceMeters).toBeLessThan(25);
      expect(res.distanceBucket).toBe("<25m");
    }
  });

  it("rejects coordinates outside the cafe radius", () => {
    // ~500m away
    const res = isWithinCafeRadius(12.9761, 77.5946, CAFE_CFG);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.withinRadius).toBe(false);
      expect(res.distanceMeters).toBeGreaterThan(100);
      expect(res.distanceBucket).toBe(">150m");
    }
  });

  it("accepts coordinates exactly on the boundary", () => {
    const distance = haversineDistanceMeters(0, 0, 0, 0.0008993216);
    const boundaryCfg: CafeLocationConfig = {
      latitude: 0,
      longitude: 0,
      radiusMeters: distance,
    };
    const res = isWithinCafeRadius(0, 0.0008993216, boundaryCfg);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.withinRadius).toBe(true);
    }
  });

  it("rejects NaN and out-of-range coordinates", () => {
    expect(isWithinCafeRadius(Number.NaN, 77.5946, CAFE_CFG)).toEqual({
      ok: false,
      reason: "INVALID_COORDINATES",
    });
    expect(isWithinCafeRadius(91, 77.5946, CAFE_CFG)).toEqual({
      ok: false,
      reason: "INVALID_COORDINATES",
    });
    expect(isWithinCafeRadius(12.9716, -181, CAFE_CFG)).toEqual({
      ok: false,
      reason: "INVALID_COORDINATES",
    });
  });

  it("handles antimeridian (+/-180 deg) edge case accurately", () => {
    const antimeridianCafe: CafeLocationConfig = {
      latitude: 0,
      longitude: 179.9999,
      radiusMeters: 100,
    };
    // 0.0002 deg across the 180th meridian is ~22.2m, not half the Earth
    const res = isWithinCafeRadius(0, -179.9999, antimeridianCafe);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.withinRadius).toBe(true);
      expect(res.distanceMeters).toBeLessThan(30);
    }
  });

  it("fails closed when CAFE_LATITUDE or CAFE_LONGITUDE is missing or invalid", () => {
    expect(getCafeLocationConfig({} as NodeJS.ProcessEnv)).toBeNull();
    expect(
      getCafeLocationConfig({
        CAFE_LATITUDE: "not-a-number",
        CAFE_LONGITUDE: "77.59",
      } as unknown as NodeJS.ProcessEnv)
    ).toBeNull();
  });
});
