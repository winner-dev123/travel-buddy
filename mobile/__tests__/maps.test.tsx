// req: GUIDE-001, GUIDE-003
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type {
  AIGeneration,
  Place,
  PlacePhoto,
  PlaceSummary,
  ProposedActivity,
  Trip,
  TripItem,
} from '@/features/explore/api';
import { i18n } from '@/i18n';

import Explore from '../app/(tabs)/explore';
import PlaceScreen from '../app/places/[id]';
import TripScreen from '../app/trips/[id]';
import Review from '../app/trips/review';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock('@/features/feed/location', () => ({
  ...jest.requireActual('@/features/feed/location'),
  getCoarsePosition: jest.fn(async () => ({ status: 'granted', near: '38.72,-9.14' })),
}));

const mockWebView = jest.requireMock<{ mockInjected: string[] }>('react-native-webview');

async function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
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

const me: Me = {
  account: {
    id: 'u9',
    email: 'me@example.com',
    email_verified: true,
    status: 'active',
    primary_locale: 'en',
  },
  profile: { id: 'u9', handle: 'me', display_name: 'Me', bio: null, account_visibility: 'public' },
  preferences: { ui_locale: 'en', time_zone: 'UTC' },
  privacy: { discovery_enabled: false, search_engine_indexing: false },
  roles: [],
  onboarding_completed: true,
};
const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};
const spot = (id: string, name: string, lat: number, lng: number): PlaceSummary => ({
  id,
  name,
  category: 'attraction',
  destination_id: 'd-lisbon',
  location: { lat, lng },
});
const tower = spot('p-tower', 'Belém Tower', 38.6916, -9.216);
const monastery = spot('p-jeronimos', 'Jerónimos Monastery', 38.6979, -9.2068);
const castle = spot('p-castle', 'São Jorge Castle', 38.7139, -9.1335);
const page = <T,>(data: T[]) => ({ data, page: { next_cursor: null, has_more: false } });
const photo = (n: number): PlacePhoto => ({
  url: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Tower_${n}.jpg/1280px-Tower_${n}.jpg`,
  thumb_url: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Tower_${n}.jpg/330px-Tower_${n}.jpg`,
  width: 1280,
  height: 960,
  description: `Belém Tower ${n}`,
  attribution: {
    text: 'Ana Souza / Wikimedia Commons',
    license: 'CC BY-SA 4.0',
    url: `https://commons.wikimedia.org/wiki/File:Tower_${n}.jpg`,
  },
});
const towerPhotos = { items: [photo(1), photo(2)] };
const API = 'https://api.test';
process.env.EXPO_PUBLIC_API_BASE_URL = API;

function item(id: string, title: string, place: PlaceSummary | null, time: string | null) {
  const value: TripItem = {
    id,
    kind: 'activity',
    title,
    notes: null,
    start_time: time,
    duration_minutes: 60,
    origin: 'ai',
    unverified: false,
    place,
  };
  return value;
}

function trip(days: Trip['days']): Trip {
  return {
    id: 't1',
    title: 'Trip to Lisbon',
    start_date: '2026-12-04',
    end_date: '2026-12-05',
    status: 'planning',
    origin: 'ai_assisted',
    destinations: [{ destination: lisbon }],
    owner: { id: 'u1', handle: 'ana', display_name: 'Ana', avatar: null },
    visibility: 'private',
    group_id: null,
    collaborators: [],
    days,
    version: 2,
  };
}

type Shown = {
  type: string;
  id?: string | null;
  pins?: { id: string; badge: string | null; title: string; label: string }[];
  lines?: { lat: number; lng: number }[][];
};
const commands = (): Shown[] =>
  mockWebView.mockInjected.map(
    (code) =>
      JSON.parse(
        code.slice(code.indexOf('apply(') + 'apply('.length, code.lastIndexOf(');')),
      ) as Shown,
  );
const lastShow = () =>
  commands()
    .filter((c) => c.type === 'show')
    .at(-1);
const pageSays = async (testID: string, message: object) =>
  fireEvent(screen.getByTestId(testID), 'message', {
    nativeEvent: { data: JSON.stringify(message) },
  });

beforeEach(async () => {
  jest.clearAllMocks();
  for (const fn of [mockApi.get, mockApi.post, mockApi.put, mockApi.patch, mockApi.delete]) {
    fn.mockReset();
  }
  mockWebView.mockInjected.splice(0);
  mockParams = {};
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

describe('explore map', () => {
  it('shows the places on a map, and a tapped pin opens its place', async () => {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/nearby' ? page([tower, monastery]) : page([]),
    );
    await renderUi(<Explore />);
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    expect(await screen.findByText('Belém Tower')).toBeTruthy();
    expect(screen.queryByTestId('explore-map')).toBeNull(); // the list comes first

    await fireEvent.press(screen.getByTestId('explore-view-map'));
    expect(screen.getByTestId('explore-map')).toHaveProp('accessibilityLabel', 'Map of 2 places');
    expect(screen.queryByTestId('place-p-tower')).toBeNull();
    await pageSays('explore-map', { type: 'ready' });
    expect(lastShow()).toMatchObject({
      pins: [
        {
          id: 'p-tower',
          badge: null,
          icon: 'star', // an attraction
          title: 'Belém Tower',
          label: 'Belém Tower, Attraction',
        },
        { id: 'p-jeronimos', badge: null, title: 'Jerónimos Monastery' },
      ],
      lines: [],
    });

    await pageSays('explore-map', { type: 'select', id: 'p-nowhere' }); // not on the map
    expect(screen.queryByTestId('explore-map-card')).toBeNull();
    await pageSays('explore-map', { type: 'select', id: 'p-tower' });
    expect(screen.getByTestId('explore-map-card')).toHaveTextContent(/Belém Tower/);
    await fireEvent.press(screen.getByTestId('explore-map-card-open'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]',
      params: { id: 'p-tower' },
    });
    await fireEvent.press(screen.getByTestId('explore-map-card-close'));
    expect(screen.queryByTestId('explore-map-card')).toBeNull();
    expect(commands().at(-1)).toEqual({ type: 'select', id: null });

    await fireEvent.press(screen.getByTestId('explore-view-list'));
    expect(screen.getByTestId('place-p-tower')).toBeTruthy();
  });

  it("opens the photos of a tapped pin's place from its card", async () => {
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/places/nearby') return page([tower, monastery]);
      if (path === '/v1/places/p-tower/photos') return towerPhotos;
      if (path === '/v1/places/p-jeronimos/photos') return { items: [] };
      return page([]);
    });
    await renderUi(<Explore />);
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    await fireEvent.press(await screen.findByTestId('explore-view-map'));
    await pageSays('explore-map', { type: 'ready' });

    await pageSays('explore-map', { type: 'select', id: 'p-jeronimos' });
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/places/p-jeronimos/photos', {
        anonymous: true,
      }),
    );
    expect(screen.queryByTestId('explore-map-card-photos')).toBeNull(); // none on Commons

    await pageSays('explore-map', { type: 'select', id: 'p-tower' });
    const thumb = await screen.findByTestId('explore-map-card-photos');
    expect(thumb).toHaveProp('accessibilityLabel', '2 photos of Belém Tower. Open');
    // Loaded through the API, which fetches it from Commons.
    expect(screen.getByTestId('explore-map-card-photo')).toHaveProp('source', {
      uri: `${API}/v1/places/p-tower/photos/0?size=small`,
    });
    await fireEvent.press(thumb);
    expect(screen.getByTestId('photo-viewer-count')).toHaveTextContent('1 of 2');
    expect(screen.getAllByTestId('photo-viewer-credit')[0]).toHaveTextContent(
      'Photo: Ana Souza / Wikimedia Commons · CC BY-SA 4.0',
    );
    await fireEvent.press(screen.getByTestId('photo-viewer-close'));
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
  });

  it("says when the map can't load", async () => {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/nearby' ? page([tower]) : page([]),
    );
    await renderUi(<Explore />);
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    await fireEvent.press(await screen.findByTestId('explore-view-map'));
    await pageSays('explore-map', { type: 'error', reason: 'timeout' });
    expect(screen.getByTestId('explore-map-unavailable')).toHaveTextContent(
      /The map couldn't load/,
    );
  });
});

describe('place map', () => {
  const place: Place = {
    ...tower,
    address: null,
    attributes: {},
    data_freshness_at: '2026-11-01T00:00:00Z',
    data_stale: false,
    attribution: { provider: 'osm', license: 'ODbL-1.0', text: '© OSM', url: null },
    status: 'active',
  };

  it('shows where the place is and opens walking directions in the maps app', async () => {
    mockParams = { id: 'p-tower' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/p-tower' ? place : page([]),
    );
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderUi(<PlaceScreen />);
    const map = await screen.findByTestId('place-map');
    expect(map).toHaveProp('accessibilityLabel', 'Map showing Belém Tower');
    expect((map.props as { source: { html: string } }).source.html).toContain(
      '"interactive":false',
    );
    await pageSays('place-map', { type: 'ready' });
    expect(lastShow()).toMatchObject({ pins: [{ id: 'p-tower' }], selectedId: 'p-tower' });

    await fireEvent.press(screen.getByTestId('place-directions'));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(expect.stringContaining('38.691600,-9.216000')),
    );
    expect(screen.queryByText('No maps app could open the directions.')).toBeNull();
    open.mockRejectedValueOnce(new Error('no app'));
    await fireEvent.press(screen.getByTestId('place-directions'));
    expect(await screen.findByText('No maps app could open the directions.')).toBeTruthy();
    open.mockRestore();
  });

  it('opens the place photos when the map is tapped, each with its credit', async () => {
    mockParams = { id: 'p-tower' };
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/places/p-tower') return place;
      if (path === '/v1/places/p-tower/photos') return towerPhotos;
      return page([]);
    });
    await renderUi(<PlaceScreen />);
    const open = await screen.findByTestId('place-map-photos');
    expect(open).toHaveTextContent('2 photos');
    expect(open).toHaveProp('accessibilityLabel', '2 photos of Belém Tower. Open');

    await fireEvent.press(open);
    expect(screen.getByTestId('photo-viewer-count')).toHaveTextContent('1 of 2');
    const credits = screen.getAllByTestId('photo-viewer-credit');
    expect(credits[0]).toHaveTextContent('Photo: Ana Souza / Wikimedia Commons · CC BY-SA 4.0');
    expect(screen.getByLabelText('Belém Tower 1')).toHaveProp('source', {
      uri: `${API}/v1/places/p-tower/photos/0?size=large`,
    });
  });

  it('has nothing to open when the place has no photos', async () => {
    mockParams = { id: 'p-tower' };
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/places/p-tower') return place;
      if (path === '/v1/places/p-tower/photos') return { items: [] };
      return page([]);
    });
    await renderUi(<PlaceScreen />);
    expect(await screen.findByTestId('place-map')).toBeTruthy();
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/places/p-tower/photos', { anonymous: true }),
    );
    expect(screen.queryByTestId('place-map-photos')).toBeNull();
  });

  it('offers no directions to a place that has closed', async () => {
    mockParams = { id: 'p-tower' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/p-tower' ? { ...place, status: 'closed_permanently' } : page([]),
    );
    await renderUi(<PlaceScreen />);
    expect(await screen.findByTestId('place-map')).toBeTruthy();
    expect(screen.queryByTestId('place-directions')).toBeNull();
  });
});

describe('trip map', () => {
  const twoDays = trip([
    {
      id: 'day-1',
      day_index: 0,
      date: '2026-12-04',
      items: [
        item('i1', 'Tower visit', tower, '09:00'),
        item('i2', 'Coffee break', null, '11:00'),
        item('i3', 'Monastery', monastery, '12:00'),
      ],
    },
    { id: 'day-2', day_index: 1, date: '2026-12-05', items: [item('i4', 'Castle', castle, null)] },
  ]);

  it("numbers each day's stops, joins them in order and opens a stop's place", async () => {
    mockParams = { id: 't1' };
    mockApi.get.mockResolvedValue(twoDays);
    await renderUi(<TripScreen />);
    expect(await screen.findByTestId('trip-map')).toHaveProp(
      'accessibilityLabel',
      'Map of 3 stops',
    );
    expect(screen.getByText(/They aren't walking routes/)).toBeTruthy();
    await pageSays('trip-map', { type: 'ready' });
    // All days: each pin carries its day's number; a line per day (items without a place skipped).
    expect(lastShow()).toMatchObject({
      pins: [
        { id: 'i1', badge: '1', label: 'Day 1, stop 1: Tower visit' },
        { id: 'i3', badge: '1', label: 'Day 1, stop 2: Monastery' },
        { id: 'i4', badge: '2', label: 'Day 2, stop 1: Castle' },
      ],
      lines: [[tower.location, monastery.location], [castle.location]],
    });

    await fireEvent.press(screen.getByTestId('trip-map-day-0'));
    expect(lastShow()).toMatchObject({
      pins: [
        { id: 'i1', badge: '1' },
        { id: 'i3', badge: '2' },
      ],
      lines: [[tower.location, monastery.location]],
    });
    await pageSays('trip-map', { type: 'select', id: 'i3' });
    const card = screen.getByTestId('trip-map-card');
    expect(card).toHaveTextContent(/Day 1 · Stop 2 · 12:00/i);
    expect(card).toHaveTextContent(/Jerónimos Monastery/);
    await fireEvent.press(screen.getByTestId('trip-map-card-open'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]',
      params: { id: 'p-jeronimos' },
    });
  });

  it('numbers the stops of a trip whose places are all on one day', async () => {
    mockParams = { id: 't1' };
    mockApi.get.mockResolvedValue(
      trip([
        {
          id: 'day-1',
          day_index: 0,
          date: '2026-12-04',
          items: [
            item('i1', 'Tower visit', tower, '09:00'),
            item('i3', 'Monastery', monastery, null),
          ],
        },
        { id: 'day-2', day_index: 1, date: '2026-12-05', items: [] },
      ]),
    );
    await renderUi(<TripScreen />);
    expect(await screen.findByTestId('trip-map')).toBeTruthy();
    await pageSays('trip-map', { type: 'ready' });
    expect(screen.queryByTestId('trip-map-day-all')).toBeNull(); // nothing to choose between
    expect(lastShow()?.pins?.map((pin) => pin.badge)).toEqual(['1', '2']);
  });

  it('is left out when no item has a place', async () => {
    mockParams = { id: 't1' };
    mockApi.get.mockResolvedValue(
      trip([
        {
          id: 'day-1',
          day_index: 0,
          date: '2026-12-04',
          items: [item('i2', 'Coffee break', null, '11:00')],
        },
      ]),
    );
    await renderUi(<TripScreen />);
    expect(await screen.findByText('Coffee break')).toBeTruthy();
    expect(screen.queryByTestId('trip-map-section')).toBeNull();
  });
});

describe('plan review map', () => {
  const activity = (title: string, place: PlaceSummary | null): ProposedActivity => ({
    kind: 'activity',
    title,
    description: '',
    place_id: place?.id ?? null,
    unverified: place === null,
    suggested_start_time: '10:00',
    estimated_duration_minutes: 60,
    confidence: 0.8,
    rationale: '',
    place,
    source_attribution: [],
  });
  const proposal: AIGeneration = {
    id: 'gen-1',
    feature: 'itinerary_generate',
    status: 'succeeded',
    created_at: '2026-11-10T00:00:00Z',
    completed_at: '2026-11-10T00:01:00Z',
    error: null,
    quota: { limit: 5, used: 1, resets_at: null },
    result: {
      itinerary: {
        destination: lisbon,
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        time_zone: 'Europe/Lisbon',
        sources: [],
        days: [
          {
            day_index: 0,
            date: '2026-12-04',
            theme: 'Belém',
            items: [
              activity('Tower visit', tower),
              activity('Pastries', null),
              activity('Monastery', monastery),
            ],
          },
        ],
      },
      warnings: [],
      disclaimer: 'AI suggestions can be wrong or out of date.',
      confidence: 0.7,
    },
  };

  it('shows the proposed stops that have a place before the plan is saved', async () => {
    mockParams = { generation: 'gen-1' };
    mockApi.get.mockResolvedValue(proposal);
    await renderUi(<Review />);
    expect(await screen.findByTestId('review-map')).toHaveProp(
      'accessibilityLabel',
      'Map of 2 stops',
    );
    await pageSays('review-map', { type: 'ready' });
    expect(lastShow()).toMatchObject({
      pins: [
        { id: '0-0', badge: '1', title: 'Tower visit' },
        { id: '0-2', badge: '2', title: 'Monastery' },
      ],
      lines: [[tower.location, monastery.location]],
    });
    await pageSays('review-map', { type: 'select', id: '0-2' });
    expect(screen.getByTestId('review-map-card')).toHaveTextContent(/Stop 2 · 10:00/);
  });
});
