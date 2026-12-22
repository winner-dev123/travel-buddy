/**
 * Location-triggered audio tour stops (GUIDE-005), evaluated on the device only: positions are
 * compared with the stops here and never leave the phone.
 *
 * Rules, chosen so a stop plays when the traveller is really there and never from across town:
 * 1. A fix less precise than `MAX_ACCURACY_M` is ignored (indoors, a cell-tower guess).
 * 2. A stop is reached when the fix is within its radius. The accuracy is not added to the radius,
 *    so a rough fix never reaches a stop early.
 * 3. A fix whose accuracy is more than twice a stop's radius can't tell inside from outside that
 *    stop, so it can't reach it (a 20 m stop needs a fix of 40 m or better).
 * 4. Each stop triggers at most once a session (`alreadyTriggered`), so walking around a corner
 *    doesn't replay it.
 * 5. When several stops are reached at once, the nearest one wins (then the earlier in the tour).
 * A fix without a reported accuracy is taken at face value.
 */

export interface Fix {
  lat: number;
  lng: number;
  /** Metres, or null when the device didn't say. */
  accuracyM: number | null;
}

export interface Fence {
  id: string;
  lat: number;
  lng: number;
  radiusM: number;
}

export const MAX_ACCURACY_M = 100;
const EARTH_RADIUS_M = 6_371_000;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle (haversine) distance in metres. */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The stop this fix reaches (its id), or null; see the rules above. */
export function stopToTrigger(
  fix: Fix,
  fences: readonly Fence[],
  alreadyTriggered: ReadonlySet<string>,
): string | null {
  const accuracy = fix.accuracyM;
  if (accuracy !== null && (!Number.isFinite(accuracy) || accuracy > MAX_ACCURACY_M)) {
    return null;
  }
  let best: { id: string; distance: number } | null = null;
  for (const fence of fences) {
    if (alreadyTriggered.has(fence.id)) continue;
    if (accuracy !== null && accuracy > 2 * fence.radiusM) continue;
    const distance = distanceMeters(fix, fence);
    if (distance > fence.radiusM) continue;
    if (best === null || distance < best.distance) {
      best = { id: fence.id, distance };
    }
  }
  return best?.id ?? null;
}
