const EARTH_RADIUS_METERS = 6_371_000;

export interface LocationCheckInput {
  customerLat: number;
  customerLon: number;
  accuracyMeters: number;
  cafeLat: number | null;
  cafeLon: number | null;
  allowedRadiusMeters: number;
  maxAccuracyMeters: number;
}

export type LocationCheckResult =
  | { ok: true; distanceMeters: number }
  | {
      ok: false;
      code:
        | "INVALID_COORDINATES"
        | "CAFE_COORDINATES_MISSING"
        | "POOR_ACCURACY"
        | "LOCATION_OUTSIDE_RADIUS"
        | "LOCATION_UNCERTAIN";
      message: string;
      status: number;
    };

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lon2)
  ) {
    return Number.NaN;
  }
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

export function evaluateLocationEligibility(
  input: LocationCheckInput
): LocationCheckResult {
  const {
    customerLat,
    customerLon,
    accuracyMeters,
    cafeLat,
    cafeLon,
    allowedRadiusMeters,
    maxAccuracyMeters,
  } = input;

  if (
    !Number.isFinite(customerLat) ||
    !Number.isFinite(customerLon) ||
    !Number.isFinite(accuracyMeters) ||
    customerLat < -90 ||
    customerLat > 90 ||
    customerLon < -180 ||
    customerLon > 180 ||
    accuracyMeters < 0
  ) {
    return {
      ok: false,
      code: "INVALID_COORDINATES",
      message: "Invalid location coordinates. Please try again.",
      status: 400,
    };
  }

  if (
    cafeLat === null ||
    cafeLon === null ||
    !Number.isFinite(cafeLat) ||
    !Number.isFinite(cafeLon) ||
    cafeLat < -90 ||
    cafeLat > 90 ||
    cafeLon < -180 ||
    cafeLon > 180
  ) {
    return {
      ok: false,
      code: "CAFE_COORDINATES_MISSING",
      message: "Cafe location is not configured yet. Please contact cafe staff.",
      status: 503,
    };
  }

  if (accuracyMeters > maxAccuracyMeters) {
    return {
      ok: false,
      code: "POOR_ACCURACY",
      message:
        "Your GPS signal is not accurate enough. Please try again outdoors or near a window.",
      status: 422,
    };
  }

  const distanceMeters = haversineDistanceMeters(
    customerLat,
    customerLon,
    cafeLat,
    cafeLon
  );

  // Conservative accuracy-aware decision model:
  // 1. D + A <= R -> definitely inside radius
  // 2. D - A > R  -> definitely outside radius
  // 3. Overlap    -> uncertain boundary, ask customer to retry
  if (distanceMeters - accuracyMeters > allowedRadiusMeters) {
    return {
      ok: false,
      code: "LOCATION_OUTSIDE_RADIUS",
      message: "You appear to be outside the cafe's ordering area.",
      status: 403,
    };
  }

  if (distanceMeters + accuracyMeters > allowedRadiusMeters) {
    return {
      ok: false,
      code: "LOCATION_UNCERTAIN",
      message:
        "We couldn't confirm that you're within the cafe's ordering area. Please retry.",
      status: 422,
    };
  }

  return { ok: true, distanceMeters };
}

export interface AdminCaptureEvaluation {
  accepted: boolean;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  message: string;
}

export function evaluateAdminCoordinateCapture(
  latitude: number,
  longitude: number,
  accuracyMeters: number,
  maxAcceptableAccuracy = 25
): AdminCaptureEvaluation {
  const lat = Number(latitude.toFixed(6));
  const lon = Number(longitude.toFixed(6));
  const acc = Math.round(accuracyMeters);

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(accuracyMeters) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    accuracyMeters < 0
  ) {
    return {
      accepted: false,
      latitude: lat,
      longitude: lon,
      accuracyMeters: acc,
      message: "Invalid GPS coordinates received. Please retry.",
    };
  }

  if (acc > maxAcceptableAccuracy) {
    return {
      accepted: false,
      latitude: lat,
      longitude: lon,
      accuracyMeters: acc,
      message: `Captured coordinates (${lat}, ${lon}) have poor GPS accuracy (±${acc}m > ${maxAcceptableAccuracy}m). They were NOT applied. Please retry on a phone with GPS or enter your exact Google Maps pin.`,
    };
  }

  return {
    accepted: true,
    latitude: lat,
    longitude: lon,
    accuracyMeters: acc,
    message: `Captured coordinates (${lat}, ${lon}) with ±${acc}m accuracy. Click Save Changes to apply.`,
  };
}
