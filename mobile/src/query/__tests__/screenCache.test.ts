import { QueryClient } from '@tanstack/react-query';

import { endDeviceSession } from '@/auth/deviceSession';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';

import { onQueryDataChanged } from '../dataChanges';
import {
  hydrateScreenCache,
  isKeptScreen,
  persistScreenCache,
  snapshotScreens,
} from '../screenCache';

jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const name = (part: unknown) => (typeof part === 'string' ? part : 'doc');
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = parts.map(name).join('/');
    }
    get exists() {
      return files.has(this.uri);
    }
    textSync() {
      return files.get(this.uri) ?? '';
    }
    writeSync(text: string) {
      files.set(this.uri, text);
    }
    delete() {
      files.delete(this.uri);
    }
  }
  return { File, Paths: { document: {} }, mockFiles: files };
});

const fs = jest.requireMock<{ mockFiles: Map<string, string> }>('expo-file-system');
const CACHE = 'doc/screen-cache.json';
const ME_FILE = 'doc/session-me.json';

const me = {
  account: { id: 'u9' },
  profile: { id: 'u9', handle: 'me', display_name: 'Me' },
} as unknown as Me;

const feedPage = (n: number) => ({ data: [{ id: `p${n}` }], page: { has_more: true } });

function client() {
  return new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
}

beforeEach(() => {
  jest.useRealTimers();
  fs.mockFiles.clear();
  useSessionStore.getState().setSignedIn(me);
  fs.mockFiles.set(ME_FILE, JSON.stringify(me)); // kept signed in for the next launch
});

it('keeps the catalogue, the configuration and feeds, but no position or search', () => {
  expect(isKeptScreen(['destinations', 'featured'])).toBe(true);
  expect(isKeptScreen(['destinations', 'd1', 'photos'])).toBe(true);
  expect(isKeptScreen(['client-config', 'app-info'])).toBe(true);
  expect(isKeptScreen(['feed', 'for_you', null, 'k'])).toBe(true);
  expect(isKeptScreen(['feed', 'nearby', '38.7,-9.1', 'k'])).toBe(false);
  expect(isKeptScreen(['destinations', 'suggest', 'lis'])).toBe(false);
  expect(isKeptScreen(['messages', 'inbox'])).toBe(false);
});

it('puts the first page of the feed and Explore back after a restart, as data to refresh', () => {
  const before = client();
  before.setQueryData(['destinations', 'featured'], [{ id: 'lisbon' }]);
  before.setQueryData(['feed', 'for_you', undefined, 'k'], {
    pages: [feedPage(1), feedPage(2)],
    pageParams: [undefined, 'c2'],
  });
  before.setQueryData(['feed', 'nearby', '38.7,-9.1', 'k'], {
    pages: [feedPage(9)],
    pageParams: [],
  });
  before.setQueryData(['places', 'search', 'd1', 'cafe'], []);
  fs.mockFiles.set(CACHE, JSON.stringify(snapshotScreens(before, 1_000)));

  const after = client();
  hydrateScreenCache(after, 2_000);
  expect(after.getQueryData(['destinations', 'featured'])).toEqual([{ id: 'lisbon' }]);
  expect(after.getQueryData(['feed', 'for_you', null, 'k'])).toEqual({
    pages: [feedPage(1)],
    pageParams: [null],
  });
  expect(after.getQueryData(['feed', 'nearby', '38.7,-9.1', 'k'])).toBeUndefined();
  expect(after.getQueryData(['places', 'search', 'd1', 'cafe'])).toBeUndefined();
  expect(after.getQueryState(['destinations', 'featured'])?.isInvalidated).toBe(false);
  expect(after.getQueryState(['destinations', 'featured'])?.dataUpdatedAt).toBe(0); // stale
});

it("never shows another account's feed, an old copy, or anything after the session ends", () => {
  const before = client();
  before.setQueryData(['feed', 'for_you'], { pages: [feedPage(1)], pageParams: [null] });
  fs.mockFiles.set(CACHE, JSON.stringify(snapshotScreens(before, 1_000)));

  // Opened as someone else.
  const saved = fs.mockFiles.get(ME_FILE) as string;
  fs.mockFiles.set(ME_FILE, saved.replace(/"u9"/g, '"u1"'));
  const other = client();
  hydrateScreenCache(other, 2_000);
  expect(other.getQueryData(['feed', 'for_you'])).toBeUndefined();
  fs.mockFiles.set(ME_FILE, saved);

  // Older than a week.
  const later = client();
  hydrateScreenCache(later, 1_000 + 8 * 24 * 60 * 60 * 1000);
  expect(later.getQueryData(['feed', 'for_you'])).toBeUndefined();

  const same = client();
  hydrateScreenCache(same, 2_000);
  expect(same.getQueryData(['feed', 'for_you'])).toBeDefined();
  endDeviceSession();
  expect(fs.mockFiles.has(CACHE)).toBe(false);
  expect(same.getQueryData(['feed', 'for_you'])).toBeUndefined();
});

it('is written a moment after kept data changes, and not again for an unchanged poll', () => {
  jest.useFakeTimers();
  const queryClient = client();
  const stop = persistScreenCache(queryClient);
  queryClient.setQueryData(['destinations', 'featured'], [{ id: 'lisbon' }]);
  expect(fs.mockFiles.has(CACHE)).toBe(false);
  jest.advanceTimersByTime(3_000);
  expect(JSON.parse(fs.mockFiles.get(CACHE) as string).queries).toHaveLength(1);

  fs.mockFiles.delete(CACHE);
  const same = queryClient.getQueryData(['destinations', 'featured']);
  queryClient.setQueryData(['destinations', 'featured'], same); // what a 304 or equal poll gives
  jest.advanceTimersByTime(3_000);
  expect(fs.mockFiles.has(CACHE)).toBe(false);
  stop();
});

it('reports only real data changes', () => {
  const queryClient = client();
  const changed = jest.fn();
  const stop = onQueryDataChanged(queryClient, (key) => key[0] === 'a', changed);
  const value = { n: 1 };
  queryClient.setQueryData(['a'], value);
  queryClient.setQueryData(['a'], value);
  queryClient.setQueryData(['b'], { n: 2 });
  queryClient.setQueryData(['a'], { n: 3 });
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
});
