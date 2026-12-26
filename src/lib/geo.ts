import { z } from "zod";

const EARTH_RADIUS_METERS = 6_371_000;

const cafeGeoConfigSchema = z.object({
  latitude: z.coerce.number().finite().min(-90).max(90),
  longitude: z.coerce.number().finite().min(-180).max(180),
  radiusMeters: z.coerce.number().finite().positive().max(5000).default(100),
});

export interface CafeLocationConfig {
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export type GeoCheckResult =
  | {
      ok: true;
      withinRadius: boolean;
      distanceMeters: number;
      distanceBucket: string;
    }
  | {
      ok: false;
      reason: "LOCATION_NOT_CONFIGURED" | "INVALID_COORDINATES";
    };

export function getCafeLocationConfig(
  env: NodeJS.ProcessEnv = process.env
): CafeLocationConfig | null {
  const rawLat = env.CAFE_LATITUDE?.trim();
  const rawLng = env.CAFE_LONGITUDE?.trim();
  if (!rawLat || !rawLng) {
    console.error(
      "[CafeOS Geo] CAFE_LATITUDE or CAFE_LONGITUDE is missing; failing closed."
    );
    return null;
  }

  const parsed = cafeGeoConfigSchema.safeParse({
    latitude: rawLat,
    longitude: rawLng,
    radiusMeters: env.CAFE_RADIUS_METERS?.trim() || 100,
  });

  if (!parsed.success) {
    console.error(
      "[CafeOS Geo] Invalid CAFE_LATITUDE / CAFE_LONGITUDE / CAFE_RADIUS_METERS:",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
    );
    return null;
  }

  return parsed.data;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function isValidCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Computes great-circle distance in meters using the Haversine formula.
 * Handles antimeridian (+/-180 deg) crossings accurately.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const rLat1 = toRadians(lat1);
  const rLat2 = toRadians(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const clampedA = Math.min(1, Math.max(0, a));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
  return EARTH_RADIUS_METERS * c;
}

export function toDistanceBucket(distanceMeters: number): string {
  if (distanceMeters < 25) return "<25m";
  if (distanceMeters < 50) return "25-50m";
  if (distanceMeters <= 100) return "50-100m";
  if (distanceMeters <= 150) return "100-150m";
  return ">150m";
}

export function isWithinCafeRadius(
  lat: number,
  lng: number,
  configOverride?: CafeLocationConfig | null
): GeoCheckResult {
  if (!isValidCoordinate(lat, lng)) {
    return { ok: false, reason: "INVALID_COORDINATES" };
  }

  const config =
    configOverride !== undefined ? configOverride : getCafeLocationConfig();
  if (!config) {
    return { ok: false, reason: "LOCATION_NOT_CONFIGURED" };
  }

  const distanceMeters = haversineDistanceMeters(
    lat,
    lng,
    config.latitude,
    config.longitude
  );

  return {
    ok: true,
    withinRadius: distanceMeters <= config.radiusMeters,
    distanceMeters,
    distanceBucket: toDistanceBucket(distanceMeters),
  };
}
