import type { QueryClient } from '@tanstack/react-query';
import { Directory, File, Paths } from 'expo-file-system';

import { ApiProblem } from '@/api/errors';
import { onSessionEnded } from '@/auth/deviceSession';
import { useSessionStore } from '@/auth/sessionStore';
import { exploreKeys, type Trip, type TripSummary } from '@/features/explore/api';

/**
 * Trips kept on the device (TRIP-004, NFR-010), so the trips list and every trip opened before
 * open without a network, including right after a restart. Same pattern as the chat cache: written
 * a moment after the cached trips change, read once at startup, deleted when the session ends.
 * The copy is marked as old as it is, so screens refresh it as soon as a connection allows.
 * Pending edits stay in their own files (`editor.ts`) and are applied on top as before.
 */

const MAX_TRIPS = 30;
const WRITE_DELAY_MS = 2_000;

interface SavedTrips {
  version: 1;
  account: string;
  savedAt: number;
  list: TripSummary[] | null;
  /** Newest first. */
  trips: Record<string, Trip>;
}

const cacheFile = () => new File(Paths.document, 'trip-cache.json');

// Nobody else's trips, or edits waiting to be sent for them, stay on the device.
onSessionEnded(() => {
  const file = cacheFile();
  if (file.exists) file.delete();
  const edits = new Directory(Paths.document, 'trip-edits');
  if (edits.exists) edits.delete();
});

/** The trip is gone for me: deleted, or no longer shared with me. */
export function isGone(error: unknown): boolean {
  return error instanceof ApiProblem && (error.status === 404 || error.status === 403);
}

function readSaved(): SavedTrips | null {
  try {
    const file = cacheFile();
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync()) as SavedTrips;
    return saved?.version === 1 ? saved : null;
  } catch {
    return null;
  }
}

function write(snapshot: SavedTrips): void {
  try {
    cacheFile().writeSync(JSON.stringify(snapshot));
  } catch {
    // Nothing kept this time; the next change tries again.
  }
}

/**
 * What would be written now (null when nobody is signed in): the trips list and the trips in
 * memory, newest first, then those saved before that are no longer in memory.
 */
export function snapshotTrips(
  queryClient: QueryClient,
  previous: SavedTrips | null = null,
  now: number = Date.now(),
): SavedTrips | null {
  const account = useSessionStore.getState().me?.account.id;
  if (!account) return null;
  const earlier = previous?.account === account ? previous : null;
  // Trips the server says are gone for me (deleted, or no longer shared) are not kept.
  const gone = new Set<string>();
  const details = queryClient
    .getQueriesData<Trip>({ queryKey: exploreKeys.trips })
    .filter(([key, data]) => key.length === 2 && data)
    .map(([key, data]) => {
      const state = queryClient.getQueryState(key);
      if (isGone(state?.error)) gone.add(String(key[1]));
      return { trip: data as Trip, at: state?.dataUpdatedAt ?? 0 };
    })
    .filter(({ trip }) => !gone.has(trip.id))
    .sort((a, b) => b.at - a.at);
  const trips: Record<string, Trip> = {};
  for (const { trip } of details.slice(0, MAX_TRIPS)) trips[trip.id] = trip;
  for (const [id, trip] of Object.entries(earlier?.trips ?? {})) {
    if (Object.keys(trips).length >= MAX_TRIPS) break;
    if (!gone.has(id)) trips[id] ??= trip;
  }
  return {
    version: 1,
    account,
    savedAt: now,
    list: queryClient.getQueryData<TripSummary[]>(exploreKeys.trips) ?? earlier?.list ?? null,
    trips,
  };
}

/** Put the trips saved by the last run back into the query cache (call once at startup). */
export function hydrateTripCache(queryClient: QueryClient): void {
  try {
    const saved = readSaved();
    if (!saved) return;
    const options = { updatedAt: saved.savedAt };
    if (saved.list) queryClient.setQueryData(exploreKeys.trips, saved.list, options);
    for (const [id, trip] of Object.entries(saved.trips ?? {})) {
      queryClient.setQueryData(exploreKeys.trip(id), trip, options);
    }
  } catch {
    // Unreadable cache: trips load from the network as usual.
  }
}

/**
 * Save trips a moment after they change while signed in, and drop them from memory when the
 * session ends. Returns the unsubscribe function.
 */
export function persistTripCache(queryClient: QueryClient): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const snapshot = snapshotTrips(queryClient, readSaved());
    if (!snapshot || useSessionStore.getState().status !== 'signed_in') return;
    write(snapshot);
  };
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryKey[0] !== exploreKeys.trips[0] || timer) {
      return;
    }
    timer = setTimeout(flush, WRITE_DELAY_MS);
  });
  const stopSession = useSessionStore.subscribe((state, previous) => {
    if (state.status === 'signed_out' && previous.status !== 'signed_out') {
      forgetCachedTrips(queryClient);
    }
  });
  return () => {
    unsubscribe();
    stopSession();
    if (timer) clearTimeout(timer);
  };
}

/** A trip deleted, or no longer shared with me: gone from memory and from the device. */
export function forgetCachedTrip(queryClient: QueryClient, tripId: string): void {
  queryClient.removeQueries({ queryKey: exploreKeys.trip(tripId), exact: true });
  const saved = readSaved();
  if (!saved) return;
  const trips = { ...saved.trips };
  delete trips[tripId];
  write({
    ...saved,
    trips,
    list: saved.list?.filter((trip) => trip.id !== tripId) ?? null,
  });
}

/** Signed out (or the saved session turned out to be gone): no one else's trips stay in memory. */
export function forgetCachedTrips(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: exploreKeys.trips });
}
