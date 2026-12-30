import { ApiProblem, type ApiClient } from '@/api';
import type { PlaceSummary } from '@/features/explore/api';
import type { DestinationSummary, MediaRef, Page, UserSummary } from '@/features/feed/types';

/**
 * Travel itinerary (ADR-0043; ITIN-001..008): a Premium record of trips taken and the places
 * visited, with photos and the people who were there. Without Premium every route answers
 * `403 entitlement_required` (`entitlement: itinerary`): the data is kept and comes back with it.
 */

/** Who besides the owner can read an itinerary. There is no public itinerary. */
export type ItineraryPrivacy = 'private' | 'companions' | 'connections';
export const ITINERARY_PRIVACY: readonly ItineraryPrivacy[] = [
  'private',
  'companions',
  'connections',
];

export const MAX_VISIT_PHOTOS = 10;
export const MAX_COMPANIONS = 20;
export const COMPANION_NAME_MAX = 20;
export const VISIT_LABEL_MAX = 80;
export const VISIT_NOTES_MAX = 2000;
export const TITLE_MAX = 100;

export interface VisitPoint {
  lat: number;
  lng: number;
}

/** Contract `TravelItineraryCompanion`: a connection on the app, or a typed name. */
export interface ItineraryCompanion {
  user: UserSummary | null;
  name: string | null;
}

/** Contract `TravelItineraryVisit`. */
export interface ItineraryVisit {
  id: string;
  position: number;
  /** The traveller's label, else the place's or destination's name; null for an unnamed pin. */
  name: string | null;
  label: string | null;
  location: VisitPoint;
  place: PlaceSummary | null;
  destination: DestinationSummary | null;
  arrived_on: string | null;
  left_on: string | null;
  /** Nights between arriving and leaving (0: a day visit); null without both days. */
  nights: number | null;
  notes: string | null;
  photos: MediaRef[];
  companions: ItineraryCompanion[];
  updated_at: string;
}

/** Contract `TravelItinerary`. */
export interface Itinerary {
  id: string;
  owner: UserSummary;
  role: 'owner' | 'viewer';
  title: string;
  start_date: string | null;
  end_date: string | null;
  privacy: ItineraryPrivacy;
  source_trip_id: string | null;
  visits: ItineraryVisit[];
  version: number;
  created_at: string;
  updated_at: string;
}

/** Contract `TravelItineraryStop`: a visit as the overview map shows it. */
export interface ItineraryStop {
  id: string;
  position: number;
  name: string | null;
  location: VisitPoint;
}

/** Contract `TravelItinerarySummary`. */
export interface ItinerarySummary {
  id: string;
  owner: UserSummary;
  role: 'owner' | 'viewer';
  title: string;
  start_date: string | null;
  end_date: string | null;
  privacy: ItineraryPrivacy;
  stops: ItineraryStop[];
  cover: MediaRef | null;
  updated_at: string;
}

export interface NewItinerary {
  title: string;
  start_date?: string | null;
  end_date?: string | null;
  privacy?: ItineraryPrivacy;
}

export type ItineraryPatch = Partial<{
  title: string;
  start_date: string | null;
  end_date: string | null;
  privacy: ItineraryPrivacy;
}>;

/** Where a visit was: a catalog place, a destination, or a point (a dropped pin, "I'm here"). */
export type VisitWhere =
  | { place_id: string; destination_id?: string }
  | { destination_id: string }
  | { location: VisitPoint };

export type CompanionInput = { user_id: string } | { name: string };

export type VisitPatch = Partial<{
  place_id: string | null;
  destination_id: string | null;
  location: VisitPoint | null;
  label: string | null;
  arrived_on: string | null;
  left_on: string | null;
  notes: string | null;
  photo_ids: string[];
  companions: CompanionInput[];
}>;

export const itineraryKeys = {
  all: ['itineraries'] as const,
  mine: ['itineraries', 'mine'] as const,
  shared: ['itineraries', 'shared'] as const,
  detail: (id: string) => ['itineraries', 'detail', id] as const,
};

/** The owner's itineraries are locked: Premium ended (or never started). Nothing was deleted. */
export function isItineraryLocked(error: unknown): boolean {
  return error instanceof ApiProblem && error.code === 'entitlement_required';
}

export function listMyItineraries(client: ApiClient): Promise<Page<ItinerarySummary>> {
  return client.get<Page<ItinerarySummary>>('/v1/itineraries', { query: { limit: 50 } });
}

export function listSharedItineraries(client: ApiClient): Promise<Page<ItinerarySummary>> {
  return client.get<Page<ItinerarySummary>>('/v1/itineraries/shared', { query: { limit: 50 } });
}

export function getItinerary(client: ApiClient, id: string): Promise<Itinerary> {
  return client.get<Itinerary>(`/v1/itineraries/${id}`);
}

export function createItinerary(
  client: ApiClient,
  body: NewItinerary,
  idempotencyKey: string,
): Promise<Itinerary> {
  return client.post<Itinerary>('/v1/itineraries', { body, idempotencyKey });
}

/** "Add to my itinerary" on a trip I planned: its title, dates and places, privately. */
export function itineraryFromTrip(
  client: ApiClient,
  tripId: string,
  idempotencyKey: string,
): Promise<Itinerary> {
  return client.post<Itinerary>('/v1/itineraries/from-trip', {
    body: { trip_id: tripId },
    idempotencyKey,
  });
}

export function updateItinerary(
  client: ApiClient,
  itinerary: Pick<Itinerary, 'id' | 'version'>,
  patch: ItineraryPatch,
): Promise<Itinerary> {
  return client.patch<Itinerary>(`/v1/itineraries/${itinerary.id}`, {
    body: patch,
    ifMatchVersion: itinerary.version,
  });
}

export function deleteItinerary(client: ApiClient, id: string): Promise<void> {
  return client.delete(`/v1/itineraries/${id}`);
}

/** A new visit, last unless `position` says where (0: first). */
export function addVisit(
  client: ApiClient,
  itinerary: Pick<Itinerary, 'id' | 'version'>,
  where: VisitWhere,
  extra: { label?: string; position?: number } = {},
): Promise<Itinerary> {
  return client.post<Itinerary>(`/v1/itineraries/${itinerary.id}/visits`, {
    body: { ...where, ...extra },
    ifMatchVersion: itinerary.version,
  });
}

export function updateVisit(
  client: ApiClient,
  itinerary: Pick<Itinerary, 'id' | 'version'>,
  visitId: string,
  patch: VisitPatch,
): Promise<Itinerary> {
  return client.patch<Itinerary>(`/v1/itineraries/${itinerary.id}/visits/${visitId}`, {
    body: patch,
    ifMatchVersion: itinerary.version,
  });
}

export function deleteVisit(
  client: ApiClient,
  itinerary: Pick<Itinerary, 'id' | 'version'>,
  visitId: string,
): Promise<Itinerary> {
  return client.delete<Itinerary>(`/v1/itineraries/${itinerary.id}/visits/${visitId}`, {
    ifMatchVersion: itinerary.version,
  });
}

export function reorderVisits(
  client: ApiClient,
  itinerary: Pick<Itinerary, 'id' | 'version'>,
  visitIds: string[],
): Promise<Itinerary> {
  return client.put<Itinerary>(`/v1/itineraries/${itinerary.id}/visits/order`, {
    body: { visit_ids: visitIds },
    ifMatchVersion: itinerary.version,
  });
}

/** The visit ids with one moved a step up or down; null when it can't move that way. */
export function moved(ids: readonly string[], id: string, step: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next[from] = ids[to]!;
  next[to] = id;
  return next;
}

/** A point as it leaves the device: 3 decimals, about 110 m (LOC-003). */
export function roundedPoint(point: VisitPoint): VisitPoint {
  return { lat: Math.round(point.lat * 1000) / 1000, lng: Math.round(point.lng * 1000) / 1000 };
}

/** "38.722,-9.139" (a coarse device position) as a point; null when it isn't one. */
export function pointFromNear(near: string): VisitPoint | null {
  const [lat, lng] = near.split(',').map(Number);
  if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return roundedPoint({ lat, lng });
}
