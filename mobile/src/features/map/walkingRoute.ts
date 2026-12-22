import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';

import { getApiClient, type ApiClient } from '@/api';
import { APP_INFO_KEY, fetchAppInfo } from '@/auth/session';

import type { GeoPoint } from './webMap';

/**
 * Walking route previews (GUIDE-003, SCR-047, ADR-0041): `POST /v1/routes/walking` draws the
 * route through a routing provider on the server (its key never reaches the app). The start may
 * be where the traveller is, rounded like every position the app sends (LOC-003); every other
 * point is a catalog place. A preview only: "Open in Maps" hands the walk to the phone's maps app.
 */

/** Contract `RoutePoint`. */
export type RoutePoint = { place_id: string } | { lat: number; lng: number };

/** Contract `WalkingRoute`. */
export interface WalkingRoute {
  geometry: { type: 'LineString'; coordinates: [number, number][] };
  distance_m: number;
  duration_s: number;
  profile: 'foot-walking';
  provider: string;
  attribution: string;
}

/** A stop the route screen shows: a place with its public position. */
export interface RouteStop {
  id: string;
  lat: number;
  lng: number;
  name: string;
}

/** At most this many stops in one route (the server's limit: a start, 23 between, an end). */
export const MAX_ROUTE_STOPS = 25;

export function previewWalkingRoute(
  client: ApiClient,
  body: { from: RoutePoint; to: RoutePoint; via: RoutePoint[] },
): Promise<WalkingRoute> {
  return client.post<WalkingRoute>('/v1/routes/walking', { body });
}

/** Whether the server can draw walking routes (`walking_routes` in client-config); hidden until
 * it says so, since a preview without a provider could only fail. */
export function useWalkingRoutesAvailable(): boolean {
  const info = useQuery({
    queryKey: APP_INFO_KEY,
    queryFn: () => fetchAppInfo(getApiClient()),
    staleTime: 60_000,
  });
  return info.data?.walking_routes === true;
}

/** The `stops` route parameter, checked: places with finite coordinates, at most 25. */
export function parseStops(value: string | string[] | undefined): RouteStop[] {
  if (typeof value !== 'string') return [];
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const stops = raw.filter(
    (stop): stop is RouteStop =>
      typeof stop === 'object' &&
      stop !== null &&
      typeof (stop as RouteStop).id === 'string' &&
      (stop as RouteStop).id.length > 0 &&
      Number.isFinite((stop as RouteStop).lat) &&
      Number.isFinite((stop as RouteStop).lng) &&
      typeof (stop as RouteStop).name === 'string',
  );
  return stops.length === raw.length ? stops.slice(0, MAX_ROUTE_STOPS) : [];
}

/** The route parameter for a list of stops. */
export function stopsParam(stops: readonly RouteStop[]): string {
  return JSON.stringify(
    stops.map(({ id, lat, lng, name }) => ({ id, lat, lng, name: name.slice(0, 120) })),
  );
}

/** "850 m", "2.4 km" (in the reader's number format). */
export function formatDistance(meters: number, t: TFunction, language: string): string {
  if (meters < 1000) {
    return t('map.meters', { value: Math.max(10, Math.round(meters / 10) * 10) });
  }
  const km = (meters / 1000).toLocaleString(language, { maximumFractionDigits: 1 });
  return t('map.kilometers', { value: km });
}

/** "12 min", "1 h 05 min". */
export function formatDuration(seconds: number, t: TFunction): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return t('map.minutes', { count: minutes });
  return t('map.hoursMinutes', {
    hours: Math.floor(minutes / 60),
    minutes: String(minutes % 60).padStart(2, '0'),
  });
}

/** "38.711,-9.140" (a rounded device position) as a point, or null. */
export function parseNear(near: string): GeoPoint | null {
  const [lat, lng] = near.split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat: lat as number, lng: lng as number };
}
