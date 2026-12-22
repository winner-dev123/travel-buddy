// req: GUIDE-003, OFF-001
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Place, PlaceSummary } from '@/features/explore/api';
import { getCoarsePosition } from '@/features/feed/location';
import { PlacesMap } from '@/features/map/PlacesMap';
import {
  formatDistance,
  formatDuration,
  parseStops,
  stopsParam,
} from '@/features/map/walkingRoute';
import type { OfflineRegion } from '@/features/offline/mapRegion';
import { TripMap } from '@/features/trips/TripMap';
import { i18n } from '@/i18n';

import PlaceScreen from '../app/places/[id]';
import RouteScreen from '../app/places/[id]/route';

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
let mockRegions: OfflineRegion[] = [];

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
jest.mock('@/features/offline/mapRegion', () => ({
  ...jest.requireActual('@/features/offline/mapRegion'),
  offlineRegions: jest.fn(async () => mockRegions),
  regionAssets: jest.fn(async () => ({
    script: 'window.maplibregl = {};',
    stylesheet: '.maplibregl-map {}',
    style: { version: 8, sources: {}, layers: [] },
    bounds: [-9.23, 38.69, -9.09, 38.8],
  })),
  readRegion: jest.fn(() => new Uint8Array([104, 105])),
  readGlyphs: jest.fn(async () => null),
}));

const mockWebView = jest.requireMock<{ mockInjected: string[] }>('react-native-webview');
const position = getCoarsePosition as jest.Mock;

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
const stop = (p: PlaceSummary) => ({
  id: p.id,
  lat: p.location!.lat,
  lng: p.location!.lng,
  name: p.name,
});
const route = {
  geometry: {
    type: 'LineString',
    coordinates: [
      [-9.14, 38.72],
      [-9.18, 38.7],
      [-9.216, 38.6916],
    ],
  },
  distance_m: 2400,
  duration_s: 1860,
  profile: 'foot-walking',
  provider: 'openrouteservice',
  attribution: '© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors',
};
let walkingRoutes = true;

function serve(extra: (path: string) => unknown = () => ({})) {
  mockApi.get.mockImplementation(async (path: string) =>
    path === '/v1/client-config' ? { walking_routes: walkingRoutes } : extra(path),
  );
}

type Shown = { type: string; route?: [number, number][] | null; pins?: { id: string }[] };
const commands = (): Shown[] =>
  mockWebView.mockInjected
    .filter((code) => code.includes('apply('))
    .map(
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
const problem = (code: string, status: number) =>
  new ApiProblem({ type: `https://errors/${code}`, title: code, status, code }, 'req-1');

beforeEach(async () => {
  jest.clearAllMocks();
  for (const fn of [mockApi.get, mockApi.post]) fn.mockReset();
  mockWebView.mockInjected.splice(0);
  mockParams = {};
  mockRegions = [];
  walkingRoutes = true;
  position.mockImplementation(async () => ({ status: 'granted', near: '38.72,-9.14' }));
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

describe('walking route preview (SCR-047)', () => {
  it('draws the route from where the traveller is, with its length and time', async () => {
    serve();
    mockApi.post.mockResolvedValue(route);
    mockParams = { id: 'p-tower', stops: stopsParam([stop(tower)]) };
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderUi(<RouteScreen />);

    expect(await screen.findByTestId('route-summary')).toHaveTextContent('2.4 km · 31 min');
    expect(mockApi.post).toHaveBeenCalledWith('/v1/routes/walking', {
      body: { from: { lat: 38.72, lng: -9.14 }, via: [], to: { place_id: 'p-tower' } },
    });
    expect(screen.getByText('From where you are')).toBeTruthy();
    expect(screen.getByTestId('route-summary')).toHaveProp(
      'accessibilityLabel',
      'Walking route: 2.4 km · 31 min',
    );
    expect(screen.getByTestId('route-attribution')).toHaveTextContent(/openrouteservice\.org/);
    expect(screen.getByTestId('route-map')).toHaveProp(
      'accessibilityLabel',
      'Map of the walking route: 2.4 km · 31 min',
    );

    await pageSays('route-map', { type: 'ready' });
    expect(lastShow()).toMatchObject({
      route: route.geometry.coordinates,
      pins: [{ id: 'start' }, { id: 'p-tower' }],
    });

    await fireEvent.press(screen.getByTestId('route-open-in-maps'));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(expect.stringContaining('38.691600,-9.216000')),
    );
    open.mockRestore();
  });

  it("walks a trip day's stops in order, from its first stop", async () => {
    serve();
    mockApi.post.mockResolvedValue({ ...route, distance_m: 640, duration_s: 4000 });
    mockParams = {
      id: 'p-castle',
      day: '2',
      stops: stopsParam([stop(tower), stop(monastery), stop(castle)]),
    };
    await renderUi(<RouteScreen />);

    expect(await screen.findByTestId('route-summary')).toHaveTextContent('640 m · 1 h 07 min');
    expect(mockApi.post).toHaveBeenCalledWith('/v1/routes/walking', {
      body: {
        from: { place_id: 'p-tower' },
        via: [{ place_id: 'p-jeronimos' }],
        to: { place_id: 'p-castle' },
      },
    });
    expect(position).not.toHaveBeenCalled(); // the traveller's position isn't needed
    expect(screen.getByText('3 stops')).toBeTruthy();
    expect(screen.getByText('Belém Tower → Jerónimos Monastery → São Jorge Castle')).toBeTruthy();
    await pageSays('route-map', { type: 'ready' });
    expect(lastShow()?.pins?.map((pin) => pin.id)).toEqual(['p-tower', 'p-jeronimos', 'p-castle']);
  });

  it('asks again for the location when it was refused', async () => {
    serve();
    mockApi.post.mockResolvedValue(route);
    position.mockResolvedValueOnce({ status: 'denied' });
    mockParams = { id: 'p-tower', stops: stopsParam([stop(tower)]) };
    await renderUi(<RouteScreen />);

    expect(await screen.findByTestId('route-no-location')).toHaveTextContent(
      'Allow location to draw the route from where you are.',
    );
    expect(mockApi.post).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('route-retry-location'));
    expect(await screen.findByTestId('route-summary')).toBeTruthy();
    expect(screen.queryByTestId('route-no-location')).toBeNull();
  });

  it('says when there is no route, and tries again on request', async () => {
    serve();
    mockApi.post.mockRejectedValueOnce(problem('route_not_found', 422));
    mockApi.post.mockResolvedValueOnce(route);
    mockParams = { id: 'p-castle', stops: stopsParam([stop(tower), stop(castle)]) };
    await renderUi(<RouteScreen />);

    expect(await screen.findByTestId('route-error')).toHaveTextContent(
      "There's no walking route between these places.",
    );
    // Directions in the maps app stay available.
    expect(screen.getByTestId('route-open-in-maps')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('route-retry'));
    expect(await screen.findByTestId('route-summary')).toBeTruthy();
    expect(mockApi.post).toHaveBeenCalledTimes(2);
  });

  it('explains when the server has no routing provider', async () => {
    serve();
    mockApi.post.mockRejectedValue(problem('routing_unavailable', 503));
    mockParams = { id: 'p-castle', stops: stopsParam([stop(tower), stop(castle)]) };
    await renderUi(<RouteScreen />);
    expect(await screen.findByTestId('route-error')).toHaveTextContent(
      "Walking route previews aren't available right now.",
    );
  });

  it('asks for nothing while previews are off', async () => {
    walkingRoutes = false;
    serve();
    mockParams = { id: 'p-tower', stops: stopsParam([stop(tower)]) };
    await renderUi(<RouteScreen />);
    expect(await screen.findByTestId('route-unavailable')).toBeTruthy();
    expect(position).not.toHaveBeenCalled();
    expect(mockApi.post).not.toHaveBeenCalled();
  });
});

describe('route entry points', () => {
  const place: Place = {
    ...tower,
    address: null,
    attributes: {},
    data_freshness_at: '2026-11-01T00:00:00Z',
    data_stale: false,
    attribution: { provider: 'osm', license: 'ODbL-1.0', text: '© OSM', url: null },
    status: 'active',
  };

  it('offers a route preview on place detail when the server can draw one', async () => {
    mockParams = { id: 'p-tower' };
    serve((path) =>
      path === '/v1/places/p-tower' ? place : { items: [], data: [], page: { has_more: false } },
    );
    await renderUi(<PlaceScreen />);
    await fireEvent.press(await screen.findByTestId('place-route-preview'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]/route',
      params: { id: 'p-tower', stops: stopsParam([stop(tower)]) },
    });
  });

  it('hides it while previews are off', async () => {
    walkingRoutes = false;
    mockParams = { id: 'p-tower' };
    serve((path) =>
      path === '/v1/places/p-tower' ? place : { items: [], data: [], page: { has_more: false } },
    );
    await renderUi(<PlaceScreen />);
    expect(await screen.findByTestId('place-directions')).toBeTruthy();
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/client-config', expect.anything()),
    );
    expect(screen.queryByTestId('place-route-preview')).toBeNull();
  });

  it("offers one day's walking route on the trip map", async () => {
    serve();
    const item = (id: string, p: PlaceSummary | null) => ({
      id,
      title: p?.name ?? 'Lunch',
      start_time: null,
      place: p,
    });
    const days = [
      {
        id: 'day-1',
        day_index: 0,
        items: [item('i1', tower), item('i2', null), item('i3', monastery)],
      },
      { id: 'day-2', day_index: 1, items: [item('i4', castle)] },
    ];
    await renderUi(<TripMap days={days} />);
    await pageSays('trip-map', { type: 'ready' });
    // Two days at once: no single route.
    expect(screen.queryByTestId('trip-map-route')).toBeNull();
    await fireEvent.press(screen.getByTestId('trip-map-day-0'));
    await fireEvent.press(await screen.findByTestId('trip-map-route'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]/route',
      params: {
        id: 'p-jeronimos',
        day: '1',
        stops: stopsParam([stop(tower), stop(monastery)]),
      },
    });
    // A day with one stop has no route.
    await fireEvent.press(screen.getByTestId('trip-map-day-1'));
    expect(screen.queryByTestId('trip-map-route')).toBeNull();
  });
});

describe('downloaded map regions (ADR-0041)', () => {
  const region: OfflineRegion = {
    packageId: 'pkg-map',
    destinationId: 'd-lisbon',
    bbox: [-9.23, 38.69, -9.09, 38.8],
    maxZoom: 15,
    parts: ['region.pmtiles.000'],
    partBytes: 4194304,
    totalBytes: 1000,
    styles: { dark: 'style-dark.json', light: 'style-light.json' },
    glyphs: [],
    renderer: { script: 'maplibre-gl.js', stylesheet: 'maplibre-gl.css' },
    attribution: 'Protomaps © OpenStreetMap contributors',
  };
  const pins = [
    { id: 'p-tower', lat: 38.6916, lng: -9.216, title: 'Belém Tower', badge: null, label: 'x' },
  ];
  const html = () => (screen.getByTestId('m').props as { source: { html: string } }).source.html;

  it('draws the region from the device and answers its byte requests', async () => {
    mockRegions = [region];
    await renderUi(<PlacesMap pins={pins} height={200} accessibilityLabel="Map" testID="m" />);
    await waitFor(() => expect(html()).toContain("connect-src 'none'"));
    await pageSays('m', { type: 'read', id: 7, offset: 0, length: 2 });
    expect(mockWebView.mockInjected.at(-1)).toContain('tbMap.bytes(7,"aGk=")');
    await pageSays('m', { type: 'glyphs', id: 8, font: 'Noto Sans Regular', range: '0-255' });
    await waitFor(() => expect(mockWebView.mockInjected.at(-1)).toContain('tbMap.bytes(8,null)'));
  });

  it('stays online when a place lies outside every region', async () => {
    mockRegions = [region];
    const porto = [{ ...pins[0]!, id: 'p-porto', lat: 41.14, lng: -8.61 }];
    await renderUi(<PlacesMap pins={porto} height={200} accessibilityLabel="Map" testID="m" />);
    await waitFor(() => expect(html()).toContain('https://tiles.openfreemap.org'));
    await pageSays('m', { type: 'read', id: 7, offset: 0, length: 2 });
    expect(mockWebView.mockInjected.at(-1)).toContain('tbMap.bytes(7,null)');
  });
});

describe('route helpers', () => {
  const t = i18n.t.bind(i18n);

  it('formats distance and time in the reader language', async () => {
    expect(formatDistance(4, t, 'en')).toBe('10 m');
    expect(formatDistance(846, t, 'en')).toBe('850 m');
    expect(formatDistance(12345, t, 'en')).toBe('12.3 km');
    expect(formatDuration(20, t)).toBe('1 min');
    expect(formatDuration(3600, t)).toBe('1 h 00 min');
    await i18n.changeLanguage('de');
    expect(formatDistance(2400, i18n.t.bind(i18n), 'de')).toBe('2,4 km');
  });

  it('accepts only well-formed stops', () => {
    expect(parseStops(stopsParam([stop(tower)]))).toEqual([stop(tower)]);
    expect(parseStops('[{"id":"p","lat":"x","lng":1,"name":"n"}]')).toEqual([]);
    expect(parseStops('not json')).toEqual([]);
    expect(parseStops(undefined)).toEqual([]);
    const many = Array.from({ length: 30 }, (_, i) => ({ ...stop(tower), id: `p${i}` }));
    expect(parseStops(JSON.stringify(many))).toHaveLength(25);
  });
});
