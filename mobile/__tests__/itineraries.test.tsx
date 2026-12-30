// req: ITIN-001, ITIN-002, ITIN-003, ITIN-004, ITIN-005, ITIN-006
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Trip } from '@/features/explore/api';
import type { Itinerary, ItinerarySummary, ItineraryVisit } from '@/features/itineraries/api';
import { moved, pointFromNear } from '@/features/itineraries/api';
import { stayLength } from '@/features/itineraries/format';
import { parsePlacesMapMessage } from '@/features/map/placesMapPage';
import { i18n } from '@/i18n';

import ItineraryTab from '../app/(tabs)/itinerary';
import ItineraryScreen from '../app/itineraries/[id]';
import NewItineraryScreen from '../app/itineraries/new';
import VisitScreen from '../app/itineraries/visit';
import Paywall from '../app/paywall';
import TripScreen from '../app/trips/[id]';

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
  getCoarsePosition: jest.fn(async () => ({ status: 'granted', near: '38.7223,-9.1393' })),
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
    id: 'u-me',
    email: 'me@example.com',
    email_verified: true,
    status: 'active',
    primary_locale: 'en',
  },
  profile: {
    id: 'u-me',
    handle: 'me',
    display_name: 'Me',
    bio: null,
    account_visibility: 'public',
  },
  preferences: { ui_locale: 'en', time_zone: 'UTC' },
  privacy: { discovery_enabled: false, search_engine_indexing: false },
  roles: [],
  onboarding_completed: true,
};
const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});
const page = <T,>(data: T[]) => ({ data, page: { next_cursor: null, has_more: false } });
const locked = () =>
  new ApiProblem(
    {
      type: 'about:blank',
      title: 'Premium',
      status: 403,
      code: 'entitlement_required',
      entitlement: 'itinerary',
    } as never,
    'req-1',
  );

const lisbon: ItinerarySummary = {
  id: 'it-lisbon',
  owner: person('u-me', 'Me'),
  role: 'owner',
  title: 'Lisbon in spring',
  start_date: '2026-04-02',
  end_date: '2026-04-06',
  privacy: 'private',
  stops: [
    { id: 'v-1', position: 0, name: 'Lisbon', location: { lat: 38.722, lng: -9.139 } },
    { id: 'v-2', position: 1, name: 'Belém Tower', location: { lat: 38.692, lng: -9.216 } },
  ],
  cover: null,
  updated_at: '2026-04-07T10:00:00Z',
};
const porto: ItinerarySummary = {
  ...lisbon,
  id: 'it-porto',
  title: 'Porto weekend',
  start_date: '2025-08-01',
  end_date: '2025-08-03',
  stops: [{ id: 'v-9', position: 0, name: null, location: { lat: 41.149, lng: -8.611 } }],
};

function visit(overrides: Partial<ItineraryVisit> = {}): ItineraryVisit {
  return {
    id: 'v-1',
    position: 0,
    name: 'Lisbon',
    label: null,
    location: { lat: 38.722, lng: -9.139 },
    place: null,
    destination: {
      id: 'd-lisbon',
      kind: 'city',
      slug: 'lisbon',
      path: 'portugal/lisbon',
      name: 'Lisbon',
      country_code: 'PT',
      country_name: 'Portugal',
    },
    arrived_on: '2026-04-02',
    left_on: '2026-04-05',
    nights: 3,
    notes: null,
    photos: [],
    companions: [],
    updated_at: '2026-04-07T10:00:00Z',
    ...overrides,
  };
}

function itinerary(overrides: Partial<Itinerary> = {}): Itinerary {
  return {
    id: 'it-lisbon',
    owner: person('u-me', 'Me'),
    role: 'owner',
    title: 'Lisbon in spring',
    start_date: '2026-04-02',
    end_date: '2026-04-06',
    privacy: 'private',
    source_trip_id: null,
    visits: [
      visit(),
      visit({
        id: 'v-2',
        position: 1,
        name: 'Belém Tower',
        location: { lat: 38.692, lng: -9.216 },
        destination: null,
        arrived_on: null,
        left_on: null,
        nights: null,
      }),
    ],
    version: 4,
    created_at: '2026-04-07T10:00:00Z',
    updated_at: '2026-04-07T10:00:00Z',
    ...overrides,
  };
}

/** Answers GETs by path; the client config says the itineraries flag is on. */
function serve(routes: Record<string, () => unknown>) {
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/client-config') return { feature_flags: { itineraries: true } };
    const answer = routes[path];
    if (!answer) return page([]);
    return answer();
  });
}

type Shown = {
  type: string;
  pins?: { id: string; badge: string | null; title: string }[];
  lines?: { lat: number; lng: number }[][];
};
const shows = (): Shown[] =>
  mockWebView.mockInjected
    .map(
      (code) =>
        JSON.parse(
          code.slice(code.indexOf('apply(') + 'apply('.length, code.lastIndexOf(');')),
        ) as Shown,
    )
    .filter((command) => command.type === 'show');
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

describe('Itinerary tab', () => {
  it('invites guests to sign in instead of asking the API', async () => {
    useSessionStore.getState().setSignedOut();
    serve({});
    await renderUi(<ItineraryTab />);
    expect(await screen.findByTestId('itinerary-signed-out')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('itinerary-sign-in'));
    expect(mockRouter.push).toHaveBeenCalledWith('/sign-in');
    expect(mockApi.get).not.toHaveBeenCalledWith('/v1/itineraries', expect.anything());
  });

  it('shows every place visited as pins, and an itinerary as its route', async () => {
    serve({ '/v1/itineraries': () => page([lisbon, porto]) });
    await renderUi(<ItineraryTab />);
    expect(await screen.findByText('Lisbon in spring')).toBeTruthy();
    expect(screen.getByText('Porto weekend')).toBeTruthy();
    expect(screen.getByTestId('itinerary-map')).toHaveProp(
      'accessibilityLabel',
      'Map of 3 places you visited',
    );
    await pageSays('itinerary-map', { type: 'ready' });
    // Nothing chosen: plain pins, no lines, even when zoomed in.
    expect(shows().at(-1)).toMatchObject({
      pins: [
        { id: 'it-lisbon:v-1', badge: null, title: 'Lisbon' },
        { id: 'it-lisbon:v-2', badge: null, title: 'Belém Tower' },
        { id: 'it-porto:v-9', badge: null, title: 'Pinned place' },
      ],
      lines: [],
    });

    // Choosing an itinerary draws its route: its stops in order, joined by one line.
    await fireEvent.press(screen.getByTestId('itinerary-row-it-lisbon'));
    expect(shows().at(-1)).toMatchObject({
      pins: [
        { id: 'it-lisbon:v-1', badge: '1' },
        { id: 'it-lisbon:v-2', badge: '2' },
      ],
      lines: [
        [
          { lat: 38.722, lng: -9.139 },
          { lat: 38.692, lng: -9.216 },
        ],
      ],
    });
    await fireEvent.press(screen.getByTestId('itinerary-open-it-lisbon'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/itineraries/[id]',
      params: { id: 'it-lisbon' },
    });
    // Back to every place.
    await fireEvent.press(screen.getByTestId('itinerary-show-all'));
    expect(shows().at(-1)?.lines).toEqual([]);
    expect(shows().at(-1)?.pins).toHaveLength(3);

    // A tapped place shows what it was, and opens that visit.
    await pageSays('itinerary-map', { type: 'select', id: 'it-porto:v-9' });
    expect(await screen.findByTestId('itinerary-map-card')).toHaveTextContent(/Porto weekend/);
    await fireEvent.press(screen.getByTestId('itinerary-map-card-open'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/itineraries/visit',
      params: { id: 'it-porto', visit: 'v-9' },
    });
  });

  it('keeps the itineraries locked, not lost, without Premium', async () => {
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/client-config') return { feature_flags: { itineraries: true } };
      if (path === '/v1/itineraries') throw locked();
      return page([]);
    });
    await renderUi(<ItineraryTab />);
    expect(await screen.findByTestId('itinerary-locked')).toHaveTextContent(
      /comes back, just as it was/,
    );
    expect(screen.queryByTestId('itinerary-map')).toBeNull();
    await fireEvent.press(screen.getByTestId('itinerary-locked-premium'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/paywall',
      params: { reason: 'itinerary' },
    });
  });

  it('lists what others share, read only', async () => {
    serve({
      '/v1/itineraries': () => page([]),
      '/v1/itineraries/shared': () =>
        page([{ ...porto, id: 'it-ana', role: 'viewer', owner: person('u-ana', 'Ana') }]),
    });
    await renderUi(<ItineraryTab />);
    expect(await screen.findByTestId('itinerary-empty')).toBeTruthy();
    expect(await screen.findByTestId('itinerary-shared')).toHaveTextContent(/Ana/);
    await fireEvent.press(screen.getByTestId('itinerary-row-it-ana'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/itineraries/[id]',
      params: { id: 'it-ana' },
    });
  });
});

describe('New itinerary', () => {
  it('creates a private itinerary once and opens it', async () => {
    serve({});
    mockApi.post.mockResolvedValue(itinerary({ visits: [] }));
    await renderUi(<NewItineraryScreen />);
    await fireEvent.changeText(await screen.findByTestId('itinerary-form-title'), ' Lisbon ');
    await fireEvent.changeText(screen.getByTestId('itinerary-form-start'), '2026-04-06');
    await fireEvent.changeText(screen.getByTestId('itinerary-form-end'), '2026-04-02');
    expect(screen.getByTestId('itinerary-form-dates-invalid')).toBeTruthy();
    expect(screen.getByTestId('itinerary-form-save')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('itinerary-form-end'), '2026-04-08');
    await fireEvent.press(screen.getByTestId('itinerary-form-save'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/itineraries', {
        body: {
          title: 'Lisbon',
          start_date: '2026-04-06',
          end_date: '2026-04-08',
          privacy: 'private',
        },
        idempotencyKey: 'key-1',
      }),
    );
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: '/itineraries/[id]',
        params: { id: 'it-lisbon' },
      }),
    );
  });
});

describe('Itinerary detail', () => {
  it('lets the owner reorder visits and add one with a dropped pin', async () => {
    mockParams = { id: 'it-lisbon' };
    serve({ '/v1/itineraries/it-lisbon': () => itinerary() });
    mockApi.put.mockResolvedValue(itinerary({ version: 5 }));
    await renderUi(<ItineraryScreen />);
    expect(await screen.findByText('Lisbon in spring')).toBeTruthy();
    expect(screen.getByTestId('itinerary-visit-v-1')).toHaveTextContent(/3 nights/);

    await fireEvent.press(screen.getByTestId('itinerary-visit-down-v-1'));
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/itineraries/it-lisbon/visits/order', {
        body: { visit_ids: ['v-2', 'v-1'] },
        ifMatchVersion: 4,
      }),
    );

    const added = itinerary({
      version: 6,
      visits: [
        ...itinerary().visits,
        visit({ id: 'v-3', position: 2, name: 'Our picnic spot', label: 'Our picnic spot' }),
      ],
    });
    mockApi.post.mockResolvedValue(added);
    await fireEvent.press(screen.getByTestId('itinerary-add'));
    await fireEvent.press(screen.getByTestId('itinerary-where-pin'));
    expect(screen.getByTestId('itinerary-where-pin-sheet-use')).toBeDisabled();
    await pageSays('itinerary-where-pin-sheet-map', {
      type: 'point',
      lat: 38.6912345,
      lng: -9.2156789,
    });
    expect(screen.getByTestId('itinerary-where-pin-sheet-point')).toHaveTextContent(
      'Pin at 38.691, -9.216',
    );
    await fireEvent.changeText(
      screen.getByTestId('itinerary-where-pin-sheet-label'),
      'Our picnic spot',
    );
    await fireEvent.press(screen.getByTestId('itinerary-where-pin-sheet-use'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/itineraries/it-lisbon/visits', {
        body: { location: { lat: 38.691, lng: -9.216 }, label: 'Our picnic spot' },
        ifMatchVersion: 5,
      }),
    );
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/itineraries/visit',
        params: { id: 'it-lisbon', visit: 'v-3' },
      }),
    );
  });

  it('adds where I am now, rounded to about 110 m', async () => {
    mockParams = { id: 'it-lisbon' };
    serve({ '/v1/itineraries/it-lisbon': () => itinerary() });
    mockApi.post.mockResolvedValue(itinerary({ version: 5 }));
    await renderUi(<ItineraryScreen />);
    await fireEvent.press(await screen.findByTestId('itinerary-add'));
    await fireEvent.press(screen.getByTestId('itinerary-where-here'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/itineraries/it-lisbon/visits', {
        body: { location: { lat: 38.722, lng: -9.139 } },
        ifMatchVersion: 4,
      }),
    );
  });

  it('asks before deleting', async () => {
    mockParams = { id: 'it-lisbon' };
    serve({ '/v1/itineraries/it-lisbon': () => itinerary() });
    mockApi.delete.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    await renderUi(<ItineraryScreen />);
    await fireEvent.press(await screen.findByTestId('itinerary-delete'));
    expect(alert).toHaveBeenCalledWith(
      'Delete this itinerary?',
      expect.any(String),
      expect.any(Array),
    );
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith('/v1/itineraries/it-lisbon'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    alert.mockRestore();
  });

  it('lets viewers only read', async () => {
    mockParams = { id: 'it-lisbon' };
    serve({
      '/v1/itineraries/it-lisbon': () =>
        itinerary({ role: 'viewer', owner: person('u-ana', 'Ana'), privacy: 'connections' }),
    });
    await renderUi(<ItineraryScreen />);
    expect(await screen.findByText(/Ana · /)).toBeTruthy();
    expect(screen.queryByTestId('itinerary-edit')).toBeNull();
    expect(screen.queryByTestId('itinerary-delete')).toBeNull();
    expect(screen.queryByTestId('itinerary-visit-up-v-2')).toBeNull();
  });
});

describe('Visit', () => {
  it('tags connections and typed names, and explains who can be tagged', async () => {
    mockParams = { id: 'it-lisbon', visit: 'v-1' };
    serve({
      '/v1/itineraries/it-lisbon': () => itinerary(),
      '/v1/connections': () =>
        page([{ user: person('u-bea', 'Bea'), connected_at: '2026-01-01T00:00:00Z' }]),
    });
    await renderUi(<VisitScreen />);
    expect(await screen.findByTestId('itinerary-visit-days')).toHaveTextContent(/3 nights/);
    expect(screen.getByTestId('itinerary-visit-where')).toHaveTextContent('Lisbon, Portugal');

    mockApi.patch.mockResolvedValueOnce(
      itinerary({
        version: 5,
        visits: [
          visit({ companions: [{ user: person('u-bea', 'Bea'), name: null }] }),
          itinerary().visits[1]!,
        ],
      }),
    );
    await fireEvent.press(await screen.findByTestId('itinerary-companion-add-u-bea'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/itineraries/it-lisbon/visits/v-1', {
        body: { companions: [{ user_id: 'u-bea' }] },
        ifMatchVersion: 4,
      }),
    );
    // Bea is tagged now, so only a name can be added.
    await waitFor(() => expect(screen.queryByTestId('itinerary-companion-add-u-bea')).toBeNull());

    mockApi.patch.mockRejectedValueOnce(
      new ApiProblem(
        { type: 'about:blank', title: 'No', status: 403, code: 'connection_required' },
        'req-2',
      ),
    );
    await fireEvent.changeText(screen.getByTestId('itinerary-companion-name'), 'Grandma Rosa');
    await fireEvent.press(screen.getByTestId('itinerary-companion-add-name'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenLastCalledWith('/v1/itineraries/it-lisbon/visits/v-1', {
        body: { companions: [{ user_id: 'u-bea' }, { name: 'Grandma Rosa' }] },
        ifMatchVersion: 5,
      }),
    );
    expect(await screen.findByTestId('itinerary-visit-error')).toHaveTextContent(
      'Only your connections can be added. Type a name for anyone else.',
    );
  });

  it('changes the days and notes, sending only what changed', async () => {
    mockParams = { id: 'it-lisbon', visit: 'v-1' };
    serve({ '/v1/itineraries/it-lisbon': () => itinerary() });
    mockApi.patch.mockResolvedValue(itinerary({ version: 5 }));
    await renderUi(<VisitScreen />);
    await fireEvent.press(await screen.findByTestId('itinerary-visit-edit'));
    await fireEvent.changeText(screen.getByTestId('itinerary-visit-left'), '2026-04-01');
    expect(screen.getByTestId('itinerary-visit-dates-invalid')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('itinerary-visit-left'), '2026-04-06');
    await fireEvent.changeText(
      screen.getByTestId('itinerary-visit-notes-input'),
      'Pastéis at 8 am',
    );
    await fireEvent.press(screen.getByTestId('itinerary-visit-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/itineraries/it-lisbon/visits/v-1', {
        body: { left_on: '2026-04-06', notes: 'Pastéis at 8 am' },
        ifMatchVersion: 4,
      }),
    );
  });

  it('shows up to ten photos and lets the owner take one off', async () => {
    mockParams = { id: 'it-lisbon', visit: 'v-1' };
    const photo = (n: number) => ({
      id: `m-${n}`,
      kind: 'image' as const,
      status: 'ready' as const,
      url: `https://media.test/private/m-${n}.webp?sig=x`,
      url_expires_at: '2026-04-07T10:05:00Z',
    });
    const full = itinerary({
      visits: [
        visit({ photos: Array.from({ length: 10 }, (_, n) => photo(n)) }),
        itinerary().visits[1]!,
      ],
    });
    serve({ '/v1/itineraries/it-lisbon': () => full });
    mockApi.patch.mockResolvedValue(full);
    await renderUi(<VisitScreen />);
    expect(await screen.findByText('PHOTOS (10/10)')).toBeTruthy();
    expect(screen.queryByTestId('itinerary-add-photos')).toBeNull(); // at the limit
    await fireEvent.press(screen.getByTestId('itinerary-photo-remove-m-3'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/itineraries/it-lisbon/visits/v-1', {
        body: { photo_ids: ['m-0', 'm-1', 'm-2', 'm-4', 'm-5', 'm-6', 'm-7', 'm-8', 'm-9'] },
        ifMatchVersion: 4,
      }),
    );
  });
});

describe('Add to my itinerary', () => {
  const trip: Trip = {
    id: 't1',
    title: 'Lisbon weekend',
    start_date: '2026-12-04',
    end_date: '2026-12-05',
    status: 'planning',
    origin: 'manual',
    destinations: [],
    days: [],
    owner: person('u-me', 'Me'),
    visibility: 'private',
    group_id: null,
    collaborators: [],
    version: 3,
  };

  it('records a trip I planned and opens it', async () => {
    mockParams = { id: 't1' };
    serve({ '/v1/trips/t1': () => trip });
    mockApi.post.mockResolvedValue(itinerary({ id: 'it-new', source_trip_id: 't1' }));
    await renderUi(<TripScreen />);
    await fireEvent.press(await screen.findByTestId('trip-add-itinerary'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/itineraries/from-trip', {
        body: { trip_id: 't1' },
        idempotencyKey: 'key-1',
      }),
    );
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/itineraries/[id]',
        params: { id: 'it-new' },
      }),
    );
  });

  it('opens Premium when the itinerary is locked', async () => {
    mockParams = { id: 't1' };
    serve({ '/v1/trips/t1': () => trip });
    mockApi.post.mockRejectedValue(locked());
    await renderUi(<TripScreen />);
    await fireEvent.press(await screen.findByTestId('trip-add-itinerary'));
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/paywall',
        params: { reason: 'itinerary' },
      }),
    );
  });

  it('is not offered while the itineraries flag is off', async () => {
    mockParams = { id: 't1' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/client-config'
        ? { feature_flags: { itineraries: false } }
        : path === '/v1/trips/t1'
          ? trip
          : page([]),
    );
    await renderUi(<TripScreen />);
    expect(await screen.findByTestId('trip-share-post')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('trip-add-itinerary')).toBeNull());
  });
});

describe('Premium paywall', () => {
  it('says why it opened for the itinerary', async () => {
    mockParams = { reason: 'itinerary' };
    mockApi.get.mockResolvedValue(page([]));
    await renderUi(<Paywall />);
    expect(await screen.findByText('Keeping a travel itinerary is part of Premium.')).toBeTruthy();
  });
});

describe('itinerary helpers', () => {
  it('reads a pin from the map page only when it is a real point', () => {
    expect(parsePlacesMapMessage(JSON.stringify({ type: 'point', lat: 38.7, lng: -9.1 }))).toEqual({
      type: 'point',
      lat: 38.7,
      lng: -9.1,
    });
    for (const bad of [
      { type: 'point', lat: 91, lng: 0 },
      { type: 'point', lat: 0, lng: 181 },
      { type: 'point', lat: '38', lng: 0 },
      { type: 'point', lat: null, lng: 0 },
    ]) {
      expect(parsePlacesMapMessage(JSON.stringify(bad))).toBeNull();
    }
  });

  it('rounds positions, moves visits and words a stay', () => {
    expect(pointFromNear('38.72249,-9.13951')).toEqual({ lat: 38.722, lng: -9.14 });
    expect(pointFromNear('nonsense')).toBeNull();
    expect(moved(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 'c', 1)).toBeNull();
    const t = i18n.t.bind(i18n);
    expect(stayLength({ nights: 0 }, t)).toBe('A day visit');
    expect(stayLength({ nights: 1 }, t)).toBe('1 night');
    expect(stayLength({ nights: null }, t)).toBeNull();
  });
});
