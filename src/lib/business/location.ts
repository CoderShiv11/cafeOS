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
        | "INVALID_COORDS"
        | "LOCATION_NOT_CONFIGURED"
        | "POOR_ACCURACY"
        | "OUT_OF_RANGE";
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
      code: "INVALID_COORDS",
      message: "Invalid GPS coordinates received. Please try again.",
      status: 400,
    };
  }

  if (
    cafeLat === null ||
    cafeLon === null ||
    !Number.isFinite(cafeLat) ||
    !Number.isFinite(cafeLon)
  ) {
    return {
      ok: false,
      code: "LOCATION_NOT_CONFIGURED",
      message: "Cafe location is not configured yet. Please contact cafe staff.",
      status: 503,
    };
  }

  if (accuracyMeters > maxAccuracyMeters) {
    return {
      ok: false,
      code: "POOR_ACCURACY",
      message: `Your GPS accuracy (±${Math.round(accuracyMeters)}m) is too low. Please enable high-accuracy location or move near a window and try again.`,
      status: 422,
    };
  }

  const distanceMeters = haversineDistanceMeters(
    customerLat,
    customerLon,
    cafeLat,
    cafeLon
  );

  if (distanceMeters > allowedRadiusMeters) {
    return {
      ok: false,
      code: "OUT_OF_RANGE",
      message:
        "You appear to be outside the cafe ordering area. You must be near the cafe to place an order.",
      status: 403,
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
  maxAcceptableAccuracy = 50
): AdminCaptureEvaluation {
  const lat = Number(latitude.toFixed(6));
  const lon = Number(longitude.toFixed(6));
  const acc = Math.round(accuracyMeters);

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(accuracyMeters) ||
    acc > maxAcceptableAccuracy
  ) {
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
