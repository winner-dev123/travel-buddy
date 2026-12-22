// req: TRIP-004, NFR-010
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem } from '@/api';
import { endDeviceSession } from '@/auth/deviceSession';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Trip, TripSummary } from '@/features/explore/api';
import {
  forgetCachedTrip,
  hydrateTripCache,
  persistTripCache,
  snapshotTrips,
} from '@/features/trips/tripCache';
import { i18n } from '@/i18n';

import TripScreen from '../app/trips/[id]';
import TripsScreen from '../app/trips/index';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
let mockOnline = true;

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('@/offline/connectivity', () => ({ useIsOnline: () => mockOnline }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({ id: 't1' }),
  Stack: { Screen: () => null },
}));
jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const join = (parts: unknown[]) =>
    parts
      .map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? 'doc')))
      .join('/');
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return [...files.keys()].some((key) => key.startsWith(`${this.uri}/`));
    }
    create() {}
    delete() {
      for (const key of [...files.keys()]) if (key.startsWith(`${this.uri}/`)) files.delete(key);
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    async write(text: string) {
      files.set(this.uri, text);
    }
    writeSync(text: string) {
      files.set(this.uri, text);
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    textSync() {
      return files.get(this.uri) ?? '';
    }
    delete() {
      files.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { document: { uri: 'doc' } }, mockFiles: files };
});

const fs = jest.requireMock<{ mockFiles: Map<string, string> }>('expo-file-system');
const CACHE = 'doc/trip-cache.json';

const me = {
  account: { id: 'u9' },
  profile: { id: 'u9', handle: 'me', display_name: 'Me' },
} as unknown as Me;

const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});
const lisbon = { id: 'd-lisbon', name: 'Lisbon' } as TripSummary['destinations'][number];

function trip(id: string, title: string): Trip {
  return {
    id,
    title,
    start_date: '2026-12-04',
    end_date: '2026-12-05',
    status: 'planning',
    origin: 'manual',
    destinations: [{ destination: lisbon }],
    days: [
      {
        id: `${id}-d1`,
        day_index: 0,
        date: '2026-12-04',
        items: [
          {
            id: `${id}-i1`,
            kind: 'meal',
            title: 'Pastéis at Belém',
            notes: null,
            start_time: '09:00',
            duration_minutes: 45,
            origin: 'user',
            unverified: false,
            place: null,
          },
        ],
      },
    ],
    owner: person('u9', 'Me'),
    visibility: 'private',
    group_id: null,
    collaborators: [],
    version: 2,
  };
}

const summary = (t: Trip): TripSummary => ({
  id: t.id,
  title: t.title,
  start_date: t.start_date,
  end_date: t.end_date,
  status: t.status,
  origin: t.origin,
  destinations: [lisbon],
  role: 'owner',
});

function newClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
}

async function renderWith(client: QueryClient, ui: ReactElement) {
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

/** A previous run that listed the trips and opened Lisbon, saved on the device. */
function savedByLastRun(at = 1_000) {
  const before = newClient();
  const lisbonTrip = trip('t1', 'Lisbon weekend');
  before.setQueryData(['trips'], [summary(lisbonTrip), summary(trip('t2', 'Porto'))]);
  before.setQueryData(['trips', 't1'], lisbonTrip);
  fs.mockFiles.set(CACHE, JSON.stringify(snapshotTrips(before, null, at)));
}

beforeEach(async () => {
  jest.useRealTimers();
  fs.mockFiles.clear();
  mockOnline = true;
  onlineManager.setOnline(true);
  for (const fn of [mockApi.get, mockApi.post, mockApi.delete]) fn.mockReset();
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

afterAll(() => onlineManager.setOnline(true));

describe('trips kept on the device', () => {
  it('puts the trips list and opened trips back after a restart, as stale data', () => {
    savedByLastRun();
    const after = newClient();
    hydrateTripCache(after);
    expect(after.getQueryData<TripSummary[]>(['trips'])?.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(after.getQueryData<Trip>(['trips', 't1'])?.title).toBe('Lisbon weekend');
    expect(after.getQueryData(['trips', 't2'])).toBeUndefined(); // never opened
    expect(after.getQueryState(['trips', 't1'])?.dataUpdatedAt).toBe(1_000);
  });

  it('keeps trips saved earlier that are no longer in memory, and not those of someone else', () => {
    savedByLastRun();
    const now = newClient();
    now.setQueryData(['trips', 't3'], trip('t3', 'Sintra'));
    const saved = JSON.parse(fs.mockFiles.get(CACHE)!);
    expect(Object.keys(snapshotTrips(now, saved, 2_000)!.trips)).toEqual(['t3', 't1']);
    expect(Object.keys(snapshotTrips(now, { ...saved, account: 'other' }, 2_000)!.trips)).toEqual([
      't3',
    ]);
  });

  it('saves a moment after trips change, only while signed in', () => {
    jest.useFakeTimers();
    const client = newClient();
    const stop = persistTripCache(client);
    client.setQueryData(['trips', 't1'], trip('t1', 'Lisbon weekend'));
    expect(fs.mockFiles.has(CACHE)).toBe(false);
    jest.advanceTimersByTime(2_000);
    expect(JSON.parse(fs.mockFiles.get(CACHE)!).trips.t1.title).toBe('Lisbon weekend');
    fs.mockFiles.delete(CACHE);
    useSessionStore.getState().setSignedOut();
    client.setQueryData(['trips', 't2'], trip('t2', 'Porto'));
    jest.advanceTimersByTime(2_000);
    expect(fs.mockFiles.has(CACHE)).toBe(false);
    stop();
  });

  it('forgets trips when the session ends, edits waiting to be sent included', () => {
    savedByLastRun();
    fs.mockFiles.set('doc/trip-edits/t1.json', '[]');
    const client = newClient();
    hydrateTripCache(client);
    const stop = persistTripCache(client);
    endDeviceSession();
    useSessionStore.getState().setSignedOut();
    expect(fs.mockFiles.has(CACHE)).toBe(false);
    expect(fs.mockFiles.has('doc/trip-edits/t1.json')).toBe(false);
    expect(client.getQueryData(['trips'])).toBeUndefined();
    expect(client.getQueryData(['trips', 't1'])).toBeUndefined();
    stop();
  });

  it('drops a deleted trip from the device', () => {
    savedByLastRun();
    const client = newClient();
    hydrateTripCache(client);
    forgetCachedTrip(client, 't1');
    const saved = JSON.parse(fs.mockFiles.get(CACHE)!);
    expect(saved.trips.t1).toBeUndefined();
    expect(saved.list.map((t: TripSummary) => t.id)).toEqual(['t2']);
    expect(client.getQueryData(['trips', 't1'])).toBeUndefined();
  });
});

describe('opening trips offline after a cold start', () => {
  beforeEach(() => {
    savedByLastRun();
    mockOnline = false;
    onlineManager.setOnline(false);
    mockApi.get.mockRejectedValue(new ApiNetworkError('offline', 'req-1'));
  });

  it('lists the trips from the copy on the device', async () => {
    const client = newClient();
    hydrateTripCache(client);
    await renderWith(client, <TripsScreen />);
    expect(await screen.findByText('Lisbon weekend')).toBeTruthy();
    expect(screen.getByText('Porto')).toBeTruthy();
    expect(screen.getByTestId('trips-offline-copy')).toHaveTextContent(
      'Offline: this is the copy saved on this device.',
    );
    expect(screen.queryByText("Trips couldn't be loaded. Try again.")).toBeNull();
  });

  it('opens a trip with its days and plans', async () => {
    const client = newClient();
    hydrateTripCache(client);
    await renderWith(client, <TripScreen />);
    expect(await screen.findByText('Pastéis at Belém')).toBeTruthy();
    expect(screen.getByText('Day 1')).toBeTruthy();
    expect(screen.getByTestId('trip-offline-copy')).toBeTruthy();
    expect(screen.queryByText("This trip isn't available.")).toBeNull();
  });

  it('keeps showing the copy when a refresh fails for lack of a network', async () => {
    mockOnline = true;
    onlineManager.setOnline(true);
    const client = newClient();
    hydrateTripCache(client);
    await renderWith(client, <TripScreen />);
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/v1/trips/t1'));
    expect(await screen.findByTestId('trip-offline-copy')).toBeTruthy();
    expect(screen.getByText('Pastéis at Belém')).toBeTruthy();
  });
});

it('stops showing, and keeping, a trip that is no longer mine', async () => {
  savedByLastRun();
  mockApi.get.mockRejectedValue(
    new ApiProblem({ type: 'about:blank', title: 'Gone', status: 404, code: 'not_found' }, 'r'),
  );
  const client = newClient();
  hydrateTripCache(client);
  await renderWith(client, <TripScreen />);
  expect(await screen.findByText("This trip isn't available.")).toBeTruthy();
  expect(screen.queryByText('Pastéis at Belém')).toBeNull();
  // Not written back from memory, nor carried over from the copy saved before.
  expect(snapshotTrips(client, JSON.parse(fs.mockFiles.get(CACHE)!))!.trips.t1).toBeUndefined();
});
