import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import { File, Paths } from 'expo-file-system';

import { onSessionEnded, readCachedMe } from '@/auth/deviceSession';
import { useSessionStore } from '@/auth/sessionStore';

import { onQueryDataChanged } from './dataChanges';

/**
 * The first screens' data from the last run, so the app opens with the feed and Explore already
 * drawn instead of spinners while the network answers. Same pattern as the chat and trip caches:
 * written a moment after the kept data changes, read once at startup, deleted when the session
 * ends. The copy is marked as old, so every screen refreshes it at once; it only fills the wait.
 *
 * Kept: the destination catalogue (the same for everyone), the app's configuration, and the first
 * page of the feeds last seen. Never the Nearby feed, whose key holds the device's position, nor
 * anything typed into search.
 */

const WRITE_DELAY_MS = 3_000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FEEDS = 3;
const GUEST = 'guest';

interface SavedScreens {
  version: 1;
  account: string;
  savedAt: number;
  queries: { key: QueryKey; data: unknown }[];
}

const cacheFile = () => new File(Paths.document, 'screen-cache.json');

let hydratedInto: QueryClient | null = null;

onSessionEnded(() => {
  const file = cacheFile();
  if (file.exists) file.delete();
  // A feed shown from the copy must not outlive the account it belonged to.
  hydratedInto?.removeQueries({ queryKey: ['feed'] });
});

/** Whether a query is kept on the device (see the module comment). */
export function isKeptScreen(key: readonly unknown[]): boolean {
  const [root, second] = key;
  if (root === 'client-config') return true;
  if (root === 'destinations') return second !== 'suggest';
  if (root === 'feed') return second !== 'nearby';
  return false;
}

function firstPageOnly(data: unknown): unknown {
  if (data && typeof data === 'object' && 'pages' in data && 'pageParams' in data) {
    const infinite = data as InfiniteData<unknown>;
    return { pages: infinite.pages.slice(0, 1), pageParams: infinite.pageParams.slice(0, 1) };
  }
  return data;
}

/** What would be written now: kept queries with data, at most MAX_FEEDS feeds, newest first. */
export function snapshotScreens(queryClient: QueryClient, now: number = Date.now()): SavedScreens {
  const account = useSessionStore.getState().me?.account.id ?? GUEST;
  const queries = queryClient
    .getQueryCache()
    .findAll({ predicate: (query) => isKeptScreen(query.queryKey) })
    .filter((query) => query.state.status === 'success' && query.state.data !== undefined)
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  let feeds = 0;
  const kept: SavedScreens['queries'] = [];
  for (const query of queries) {
    if (query.queryKey[0] === 'feed' && ++feeds > MAX_FEEDS) continue;
    kept.push({ key: query.queryKey, data: firstPageOnly(query.state.data) });
  }
  return { version: 1, account, savedAt: now, queries: kept };
}

function readSaved(): SavedScreens | null {
  try {
    const file = cacheFile();
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync()) as SavedScreens;
    return saved?.version === 1 && Array.isArray(saved.queries) ? saved : null;
  } catch {
    return null;
  }
}

/** Put the last run's screens back into the query cache (call once at startup). */
export function hydrateScreenCache(queryClient: QueryClient, now: number = Date.now()): void {
  hydratedInto = queryClient;
  const saved = readSaved();
  if (!saved || now - saved.savedAt > MAX_AGE_MS) return;
  // Only for whoever this device opens as: the traveller kept signed in, or a guest.
  const account = readCachedMe()?.account.id ?? GUEST;
  if (saved.account !== account) return;
  for (const { key, data } of saved.queries) {
    if (!isKeptScreen(key) || queryClient.getQueryData(key) !== undefined) continue;
    // Old on purpose: shown at once, and refreshed as soon as a screen uses it.
    queryClient.setQueryData(key, data, { updatedAt: 0 });
  }
}

/** Save the kept screens a moment after their data changes. Returns the unsubscribe function. */
export function persistScreenCache(queryClient: QueryClient): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const write = () => {
    timer = null;
    if (useSessionStore.getState().status === 'restoring') return;
    try {
      cacheFile().writeSync(JSON.stringify(snapshotScreens(queryClient)));
    } catch {
      // Nothing kept this time; the next change tries again.
    }
  };
  const unsubscribe = onQueryDataChanged(queryClient, isKeptScreen, (query) => {
    if (query.state.dataUpdatedAt === 0) return; // the copy just read back
    timer ??= setTimeout(write, WRITE_DELAY_MS);
  });
  return () => {
    unsubscribe();
    if (timer) clearTimeout(timer);
  };
}
