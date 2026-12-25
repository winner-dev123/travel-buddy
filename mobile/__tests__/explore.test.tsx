// req: DEST-003, AI-002, AI-003, TRIP-001, TRIP-003, LOC-008
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { AIGeneration, Place, Trip } from '@/features/explore/api';
import { i18n } from '@/i18n';

import Explore from '../app/(tabs)/explore';
import GuideScreen from '../app/guides/[id]';
import PlaceScreen from '../app/places/[id]';
import TripScreen from '../app/trips/[id]';
import Trips from '../app/trips/index';
import Plan from '../app/trips/plan';
import Review from '../app/trips/review';

/** The "Where to?" field opens the full-screen search; type, then pick a result (ADR-0035). */
async function pickDestination(testID: string, text: string, slug: string) {
  await fireEvent.press(await screen.findByTestId(testID));
  await fireEvent.changeText(await screen.findByTestId(`${testID}-input`), text);
  await fireEvent.press(await screen.findByTestId(`${testID}-${slug}`));
}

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
  profile: {
    id: 'u9',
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
const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};
const tower = {
  id: 'p-tower',
  name: 'Belém Tower',
  category: 'attraction' as const,
  destination_id: 'd-lisbon',
  location: { lat: 38.69, lng: -9.21 },
};
const other = { ...tower, id: 'p-tiles', name: 'Tile Museum', category: 'museum' as const };
const page = <T,>(data: T[]) => ({ data, page: { next_cursor: null, has_more: false } });

function place(overrides: Partial<Place> = {}): Place {
  return {
    ...tower,
    address: { line1: 'Av. Brasília', locality: 'Lisboa' },
    attributes: { opening_hours: 'Tu-Su 10:00-17:30', secret: 'x' },
    data_freshness_at: '2026-11-01T00:00:00Z',
    data_stale: false,
    attribution: {
      provider: 'osm',
      license: 'ODbL-1.0',
      text: '© OpenStreetMap contributors',
      url: null,
    },
    status: 'active',
    ...overrides,
  };
}

function generation(overrides: Partial<AIGeneration> = {}): AIGeneration {
  return {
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
            theme: 'Old town',
            items: [
              {
                kind: 'activity',
                title: 'Tower visit',
                description: 'Riverside landmark.',
                place_id: 'p-tower',
                unverified: false,
                suggested_start_time: '09:00',
                estimated_duration_minutes: 90,
                confidence: 0.9,
                rationale: 'Iconic.',
                place: tower,
                source_attribution: [{ kind: 'catalog_place' }],
              },
              {
                kind: 'meal',
                title: 'Seafood lunch',
                description: '',
                place_id: null,
                unverified: true,
                suggested_start_time: '12:30',
                estimated_duration_minutes: 60,
                confidence: 0.5,
                rationale: 'Local food.',
                place: null,
                source_attribution: [{ kind: 'ai_general_knowledge' }],
              },
            ],
          },
        ],
      },
      warnings: ['Check opening hours before you go.'],
      disclaimer: 'AI suggestions can be wrong or out of date.',
      confidence: 0.7,
    },
    ...overrides,
  };
}

const trip: Trip = {
  id: 't1',
  title: 'Trip to Lisbon',
  start_date: '2026-12-04',
  end_date: '2026-12-04',
  status: 'planning',
  origin: 'ai_assisted',
  destinations: [{ destination: lisbon }],
  owner: { id: 'u1', handle: 'ana', display_name: 'Ana', avatar: null },
  visibility: 'private',
  group_id: null,
  collaborators: [],
  days: [
    {
      id: 'day-1',
      day_index: 0,
      date: '2026-12-04',
      items: [
        {
          id: 'i1',
          kind: 'activity',
          title: 'Tower visit',
          notes: null,
          start_time: '09:00',
          duration_minutes: 90,
          origin: 'ai',
          unverified: false,
          place: tower,
        },
      ],
    },
  ],
  version: 2,
};

beforeEach(async () => {
  jest.clearAllMocks();
  for (const fn of [mockApi.get, mockApi.post, mockApi.put, mockApi.patch, mockApi.delete]) {
    fn.mockReset(); // drop unconsumed one-off responses too
  }
  mockParams = {};
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

describe('explore', () => {
  it('asks guests to sign in before planning', async () => {
    useSessionStore.getState().setSignedOut();
    await renderUi(<Explore />);
    expect(screen.getByText('Sign in to plan trips and see places.')).toBeTruthy();
    expect(screen.queryByTestId('explore-plan')).toBeNull();
  });

  it('lists places in a chosen destination, searches them and opens one', async () => {
    mockApi.get.mockImplementation(async (path: string, options?: { query?: { q?: string } }) => {
      if (path === '/v1/destinations/suggest')
        return page([{ type: 'destination', destination: lisbon }]);
      if (path === '/v1/destinations/d-lisbon')
        return { ...lisbon, centroid: { lat: 38.7223, lng: -9.1393 }, time_zone: 'Europe/Lisbon' };
      if (path === '/v1/places/nearby') return page([tower]);
      if (path === '/v1/places/search') return page(options?.query?.q === 'zzz' ? [] : [tower]);
      if (path === '/v1/destinations/d-lisbon/guides')
        return {
          data: [
            {
              id: 'g1',
              destination_id: 'd-lisbon',
              locale: 'en',
              title: 'Lisbon essentials',
              summary: 'How the city fits together.',
              tier: 'free',
              entitled: true,
              version: 1,
            },
          ],
        };
      if (path === '/v1/destinations/d-lisbon/audio-tours')
        return {
          data: [
            { id: 'at1', title: 'Alfama by ear' },
            { id: 'at2', title: 'Belém' },
          ],
        };
      throw new Error(path);
    });
    await renderUi(<Explore />);
    await pickDestination('explore-destination', 'lis', 'lisbon-pt');
    expect(await screen.findByText('Belém Tower')).toBeTruthy();
    expect(screen.getByText('Attraction')).toBeTruthy();
    await fireEvent.press(await screen.findByTestId('guide-g1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/guides/[id]',
      params: { id: 'g1' },
    });
    expect(screen.getByText('2 narrated walks')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('explore-tours'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/tours',
      params: { destinationId: 'd-lisbon', name: 'Lisbon' },
    });
    expect(mockApi.get).toHaveBeenCalledWith('/v1/places/nearby', {
      query: { near: '38.722,-9.139', radius_m: 5000, limit: 30 },
    });

    await fireEvent.changeText(screen.getByTestId('explore-search'), 'zzz');
    expect(await screen.findByText('No places found here yet.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('explore-search'), 'bel');
    await fireEvent.press(await screen.findByTestId('place-p-tower'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]',
      params: { id: 'p-tower' },
    });
    await fireEvent.press(screen.getByTestId('explore-plan'));
    expect(mockRouter.push).toHaveBeenCalledWith('/trips/plan');
  });

  it('offers trips and downloads as shortcuts beside each other', async () => {
    mockApi.get.mockResolvedValue(page([]));
    await renderUi(<Explore />);
    expect(screen.getByLabelText('My trips')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('explore-trips'));
    expect(mockRouter.push).toHaveBeenCalledWith('/trips');
    await fireEvent.press(screen.getByTestId('explore-downloads'));
    expect(mockRouter.push).toHaveBeenCalledWith('/downloads');
  });

  it('starts from featured destinations and narrows to a neighbourhood', async () => {
    const alfama = {
      ...lisbon,
      id: 'd-alfama',
      kind: 'neighborhood',
      slug: 'alfama-lisbon-pt',
      name: 'Alfama',
    };
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/destinations/featured') return page([lisbon]);
      if (path === '/v1/destinations/d-lisbon/children') return page([alfama]);
      if (path === '/v1/destinations/d-lisbon' || path === '/v1/destinations/d-alfama')
        return { ...lisbon, centroid: { lat: 38.7223, lng: -9.1393 }, time_zone: 'Europe/Lisbon' };
      return page([]);
    });
    await renderUi(<Explore />);
    await fireEvent.press(await screen.findByTestId('explore-featured-lisbon-pt'));
    expect(await screen.findByText('Neighborhoods in Lisbon')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('explore-child-alfama-lisbon-pt'));
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/destinations/d-alfama', { anonymous: true }),
    );
    expect(screen.queryByTestId('explore-featured')).toBeNull(); // a destination is chosen
  });

  it("shows each featured destination's own photo with its credit", async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.test';
    const paris = { ...lisbon, id: 'd-paris', slug: 'paris-fr', name: 'Paris', country_code: 'FR' };
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/destinations/featured') return page([lisbon, paris]);
      if (path === '/v1/destinations/d-lisbon/photos')
        return {
          items: [
            {
              url: 'https://thumb.wikimedia.org/x/1280px-Lisboa837.png',
              thumb_url: 'https://thumb.wikimedia.org/x/330px-Lisboa837.png',
              width: 1280,
              height: 786,
              description: null,
              attribution: {
                text: 'Lacobrigo / Wikimedia Commons',
                license: 'CC BY-SA 4.0',
                url: 'https://commons.wikimedia.org/wiki/File:Lisboa837.png',
              },
            },
          ],
        };
      if (path === '/v1/destinations/d-paris/photos') return { items: [] };
      return page([]);
    });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderUi(<Explore />);

    const photo = await screen.findByTestId('explore-featured-lisbon-pt-photo');
    // Loaded through the API, which fetches it from Commons (ADR-0038).
    expect(photo.props.source).toEqual({
      uri: 'https://api.test/v1/destinations/d-lisbon/photos/0?size=medium',
    });
    expect(screen.getByText('Photo: Lacobrigo / Wikimedia Commons · CC BY-SA 4.0')).toBeTruthy();
    // Light theme (the default) too: the name sits on the photo, in dark text on a light fade.
    expect(screen.getByTestId('explore-featured-lisbon-pt-scrim')).toBeTruthy();
    expect(screen.getByText('Lisbon')).toHaveStyle({ color: '#1C1714' });
    expect(screen.queryByTestId('explore-featured-paris-fr-scrim')).toBeNull();
    await fireEvent.press(screen.getByTestId('explore-featured-lisbon-pt-credit'));
    expect(openURL).toHaveBeenCalledWith('https://commons.wikimedia.org/wiki/File:Lisboa837.png');
    // Paris has none: its card keeps the faint logo, with nothing standing in for a photo.
    expect(screen.getByTestId('explore-featured-paris-fr')).toBeTruthy();
    expect(screen.queryByTestId('explore-featured-paris-fr-photo')).toBeNull();
    expect(screen.queryByTestId('explore-featured-paris-fr-credit')).toBeNull();
    openURL.mockRestore();
  });

  it('shows places near the device position', async () => {
    // Only the nearby list returns the tower: other lists on the screen must not show it twice.
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/nearby' ? page([tower]) : page([]),
    );
    await renderUi(<Explore />);
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    expect(await screen.findByText('Belém Tower')).toBeTruthy();
    expect(mockApi.get).toHaveBeenCalledWith('/v1/places/nearby', {
      query: { near: '38.72,-9.14', radius_m: 5000, limit: 30 },
    });
    expect(screen.queryByTestId('explore-approximate')).toBeNull();
  });

  it('tells a refused permission apart from a device that has no fix', async () => {
    const located = jest.requireMock<{ getCoarsePosition: jest.Mock }>('@/features/feed/location');
    located.getCoarsePosition.mockResolvedValueOnce({ status: 'unavailable' });
    mockApi.get.mockResolvedValue(page([]));
    await renderUi(<Explore />);
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    expect(await screen.findByTestId('explore-location-unavailable')).toHaveTextContent(
      /couldn't get your location/,
    );
    located.getCoarsePosition.mockResolvedValueOnce({ status: 'denied' });
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    expect(await screen.findByTestId('explore-location-denied')).toHaveTextContent(
      /Allow location access/,
    );
  });

  it('explains an approximate position and opens the settings to make it precise', async () => {
    const fix = { near: '38.722,-9.139', capturedAt: new Date().toISOString(), accuracyM: 3000 };
    jest
      .requireMock<{ getCoarsePosition: jest.Mock }>('@/features/feed/location')
      .getCoarsePosition.mockResolvedValueOnce({ status: 'granted', near: fix.near, fix });
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mockApi.get.mockResolvedValue(page([tower]));
    await renderUi(<Explore />);
    await fireEvent.press(screen.getByTestId('explore-near-me'));
    expect(await screen.findByText(/only an approximate location/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('explore-open-settings'));
    expect(openSettings).toHaveBeenCalled();
    openSettings.mockRestore();
  });
});

describe('place detail', () => {
  const towerHours = {
    opening_hours: 'Mo off; Tu-Su 10:00-17:30; PH off',
    week: ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'].map((day) => ({
      day,
      intervals: day === 'mo' ? [] : [{ opens: '10:00', closes: '17:30' }],
    })),
    holidays_vary: true,
    time_zone: 'Europe/Lisbon',
    website: 'https://example.org/tower',
    phone: '+351 21 000 0000',
    checked_at: '2026-12-20T10:00:00Z',
    attribution: {
      provider: 'osm',
      license: 'ODbL-1.0',
      text: '© OpenStreetMap contributors',
      url: 'https://www.openstreetmap.org/copyright',
    },
  };
  let openUrl: jest.SpyInstance;
  beforeEach(() => {
    openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });
  afterEach(() => openUrl.mockRestore());

  it('shows licensed details with source and freshness, and saves the place', async () => {
    mockParams = { id: 'p-tower' };
    let saved = false;
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/p-tower'
        ? place({ data_stale: true })
        : path === '/v1/places/p-tower/opening-hours'
          ? towerHours
          : page(
              saved
                ? [
                    {
                      place: tower,
                      collection: 'Rainy day',
                      note: 'Go at opening',
                      created_at: 'x',
                    },
                  ]
                : [{ place: other, collection: 'Lisbon', note: null, created_at: 'x' }],
            ),
    );
    mockApi.put.mockImplementation(async () => {
      saved = true;
      return {};
    });
    mockApi.delete.mockImplementation(async () => {
      saved = false;
    });
    await renderUi(<PlaceScreen />);
    // DEST-003: the week from OpenStreetMap in the place's time zone, with its source.
    expect(await screen.findByTestId('place-hours-week')).toBeTruthy();
    expect(screen.getByTestId('place-hours-mo')).toHaveTextContent('MondayClosed');
    expect(screen.getByTestId('place-hours-tu')).toHaveTextContent(/Tuesday10:00\sAM–5:30\sPM/);
    expect(screen.getByTestId('place-hours-status')).toHaveTextContent(/^(Open now|Closed now)/);
    expect(screen.getByText('Hours may differ on holidays and some dates.')).toBeTruthy();
    expect(screen.getByTestId('place-hours-source')).toHaveTextContent(
      /^Source: © OpenStreetMap contributors · checked /,
    );
    await fireEvent.press(screen.getByTestId('place-website'));
    expect(openUrl).toHaveBeenCalledWith('https://example.org/tower');
    await fireEvent.press(screen.getByTestId('place-call'));
    expect(openUrl).toHaveBeenCalledWith('tel:+351210000000');
    expect(screen.queryByText(/secret/)).toBeNull(); // only known attributes are shown
    expect(screen.getByText('© OpenStreetMap contributors')).toBeTruthy();
    expect(screen.getByLabelText('Data source: © OpenStreetMap contributors')).toBeTruthy();
    expect(screen.getByLabelText(/^Freshness: .+, May be out of date$/)).toBeTruthy();
    expect(screen.getByText('These details may be out of date. Check before you go.')).toBeTruthy();
    expect(screen.getByText('Av. Brasília, Lisboa')).toBeTruthy();

    await waitFor(() => expect(screen.getByTestId('place-save')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('place-save'));
    // TRIP-003: pick one of my collections or name a new one, and add a note.
    expect(await screen.findByTestId('save-place-sheet')).toBeTruthy();
    expect(screen.getByTestId('save-place-collection-default')).toHaveTextContent('Saved');
    expect(screen.getByTestId('save-place-collection-Lisbon')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('save-place-collection-Lisbon'));
    await fireEvent.changeText(screen.getByTestId('save-place-new-collection'), 'Rainy day');
    await fireEvent.changeText(screen.getByTestId('save-place-note'), ' Go at opening ');
    await fireEvent.press(screen.getByTestId('save-place-confirm'));
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/users/me/saved-places/p-tower', {
        body: { collection: 'Rainy day', note: 'Go at opening' },
      }),
    );
    expect(await screen.findByText('Saved in Rainy day')).toBeTruthy();
    expect(screen.getByLabelText('Your note: Go at opening')).toBeTruthy();
    expect(screen.queryByTestId('save-place-sheet')).toBeNull();
    await fireEvent.press(screen.getByText('Remove from saved'));
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/users/me/saved-places/p-tower', {
        query: { collection: 'Rainy day' },
      }),
    );
  });

  it('saves into the default collection without a note', async () => {
    mockParams = { id: 'p-tower' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/places/p-tower' ? place() : page([]),
    );
    mockApi.put.mockResolvedValue({});
    await renderUi(<PlaceScreen />);
    await waitFor(() => expect(screen.getByTestId('place-save')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('place-save'));
    await fireEvent.press(await screen.findByTestId('save-place-confirm'));
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/users/me/saved-places/p-tower', {
        body: { collection: 'default' },
      }),
    );
  });
});

describe('AI planner', () => {
  async function fill() {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/destinations/suggest'
        ? page([{ type: 'destination', destination: lisbon }])
        : page([lisbon]),
    );
    await renderUi(<Plan />);
    await pickDestination('plan-destination', 'lis', 'lisbon-pt');
    await fireEvent.changeText(screen.getByTestId('plan-start'), '2026-12-04');
    await fireEvent.changeText(screen.getByTestId('plan-end'), '2026-12-06');
    await fireEvent.changeText(screen.getByTestId('plan-interests'), 'food, viewpoints, food');
    await fireEvent.press(screen.getByTestId('plan-pace-relaxed'));
  }

  it('sends trip parameters only and opens the review', async () => {
    mockApi.post.mockResolvedValue(generation({ status: 'pending', result: null }));
    await fill();
    await fireEvent.press(screen.getByTestId('plan-generate'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/ai/itineraries/generate', {
        idempotencyKey: 'key-1',
        body: {
          destination_id: 'd-lisbon',
          start_date: '2026-12-04',
          end_date: '2026-12-06',
          pace: 'relaxed',
          interests: ['food', 'viewpoints'],
        },
      }),
    );
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/trips/review',
      params: { generation: 'gen-1' },
    });
  });

  it('explains an exhausted monthly quota and rejects bad dates', async () => {
    mockApi.post.mockRejectedValue(
      new ApiProblem(
        { status: 409, code: 'quota_exceeded', title: 'Conflict', type: 'x' },
        'req-1',
      ),
    );
    await fill();
    await fireEvent.press(screen.getByTestId('plan-generate'));
    expect(
      await screen.findByText("You've used this month's AI plans. Premium includes more."),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('plan-end'), '2026-12-01');
    expect(screen.getByTestId('plan-generate')).toBeDisabled();
  });
});

describe('itinerary review', () => {
  it('shows the plan with its disclaimer and saves it as a trip', async () => {
    mockParams = { generation: 'gen-1' };
    mockApi.get.mockResolvedValue(generation());
    mockApi.post.mockImplementation(async (path: string) =>
      path === '/v1/trips' ? { ...trip, version: 1 } : trip,
    );
    await renderUi(<Review />);
    expect(await screen.findByText('AI suggestions can be wrong or out of date.')).toBeTruthy();
    expect(screen.getByText('DAY 1')).toBeTruthy();
    expect(screen.getByText('Old town')).toBeTruthy();
    expect(screen.getByText('09:00')).toBeTruthy();
    expect(screen.getByText('Tower visit')).toBeTruthy();
    expect(screen.getByText('1 h 30 min')).toBeTruthy();
    // A day folds away and opens again.
    await fireEvent.press(screen.getByTestId('review-day-0'));
    expect(screen.queryByText('Tower visit')).toBeNull();
    await fireEvent.press(screen.getByTestId('review-day-0'));
    expect(screen.getByText('Belém Tower')).toBeTruthy();
    expect(screen.getByText('Unverified suggestion')).toBeTruthy();
    expect(screen.getByText('Check opening hours before you go.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('review-save'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/trips/t1/apply-itinerary', {
        body: { generation_id: 'gen-1', mode: 'replace' },
        ifMatchVersion: 1,
      }),
    );
    expect(mockApi.post).toHaveBeenCalledWith('/v1/trips', {
      idempotencyKey: 'key-1',
      body: {
        title: 'Trip to Lisbon',
        start_date: '2026-12-04',
        end_date: '2026-12-04',
        destination_ids: ['d-lisbon'],
      },
    });
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/trips/[id]',
      params: { id: 't1' },
    });
  });

  it('waits while the plan is being made', async () => {
    mockParams = { generation: 'gen-1' };
    mockApi.get.mockResolvedValue(generation({ status: 'pending', result: null }));
    await renderUi(<Review />);
    expect(await screen.findByText('Planning your trip… This can take a minute.')).toBeTruthy();
  });

  it('explains a failed plan', async () => {
    mockParams = { generation: 'gen-1' };
    mockApi.get.mockResolvedValue(
      generation({ status: 'failed', result: null, error: { code: 'ai_unavailable' } }),
    );
    await renderUi(<Review />);
    expect(
      await screen.findByText("The travel assistant isn't available right now. Try again later."),
    ).toBeTruthy();
  });
});

describe('trips', () => {
  it('lists trips and shows a trip with its places', async () => {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/trips'
        ? page([
            {
              id: 't1',
              title: 'Trip to Lisbon',
              start_date: '2026-12-04',
              end_date: '2026-12-04',
              status: 'planning',
              origin: 'ai_assisted',
              destinations: [lisbon],
              role: 'owner',
            },
          ])
        : trip,
    );
    await renderUi(<Trips />);
    await fireEvent.press(await screen.findByTestId('trip-t1'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/trips/[id]', params: { id: 't1' } });

    mockParams = { id: 't1' };
    await renderUi(<TripScreen />);
    expect(await screen.findByText('Belém Tower')).toBeTruthy();
    expect(screen.getByText('AI suggestion')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('trip-item-i1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]',
      params: { id: 'p-tower' },
    });
  });
});

describe('replanning a trip', () => {
  it('offers premium travellers to change chosen days and opens the review', async () => {
    useSessionStore.getState().setSignedIn({
      ...me,
      entitlements: { plan: 'premium', features: { 'ai.trip_replan': true } },
    });
    mockParams = { id: 't1' };
    mockApi.get.mockResolvedValue(trip);
    mockApi.post.mockResolvedValue(generation({ id: 'gen-2', status: 'pending', result: null }));
    await renderUi(<TripScreen />);
    await fireEvent.changeText(
      await screen.findByTestId('trip-replan-instruction'),
      'Rain all day, indoor ideas please',
    );
    await fireEvent.press(screen.getByTestId('trip-replan-day-0'));
    await fireEvent.press(screen.getByTestId('trip-replan-submit'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/ai/trips/t1/replan', {
        idempotencyKey: 'key-1',
        body: {
          instruction: 'Rain all day, indoor ideas please',
          base_version: 2,
          day_indexes: [0],
        },
      }),
    );
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/trips/review',
      params: { generation: 'gen-2', trip: 't1' },
    });
  });

  it('shows the premium note to free travellers', async () => {
    mockParams = { id: 't1' };
    mockApi.get.mockResolvedValue(trip);
    await renderUi(<TripScreen />);
    expect(await screen.findByText('Changing a trip with AI is part of Premium.')).toBeTruthy();
    expect(screen.queryByTestId('trip-replan-submit')).toBeNull();
  });

  it('applies a reviewed replan to the existing trip at its current version', async () => {
    mockParams = { generation: 'gen-1', trip: 't1' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/trips/t1' ? { ...trip, version: 5 } : generation(),
    );
    mockApi.post.mockResolvedValue(trip);
    await renderUi(<Review />);
    await fireEvent.press(await screen.findByText('Apply to my trip'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/trips/t1/apply-itinerary', {
        body: { generation_id: 'gen-1', mode: 'replace', day_indexes: [0] },
        ifMatchVersion: 5,
      }),
    );
    expect(mockApi.post).not.toHaveBeenCalledWith('/v1/trips', expect.anything());
  });
});

describe('guide reader', () => {
  it('renders prose, bullet lists and FAQs with the content source', async () => {
    mockParams = { id: 'g1' };
    mockApi.get.mockResolvedValue({
      id: 'g1',
      destination: lisbon,
      locale: 'en',
      title: 'Lisbon essentials',
      summary: 'How the city fits together.',
      tier: 'free',
      version: 1,
      content_license: 'travelbuddy-editorial',
      attribution: 'Travel Buddy editorial team',
      sections: [
        {
          id: 'hoods',
          heading: 'Neighbourhoods',
          body_markdown: 'Hills everywhere.\n\n- **Alfama** is the oldest quarter.',
          place_ids: [],
        },
        {
          id: 'faq',
          kind: 'faq',
          heading: 'FAQ',
          body_markdown: '',
          place_ids: [],
          faq_items: [{ question: 'Is it walkable?', answer_markdown: 'Yes, with *hills*.' }],
        },
      ],
    });
    await renderUi(<GuideScreen />);
    expect(await screen.findByText('•  Alfama is the oldest quarter.')).toBeTruthy();
    expect(screen.getByText('Is it walkable?')).toBeTruthy();
    expect(screen.getByText('Yes, with hills.')).toBeTruthy();
    expect(screen.getByText('Source: Travel Buddy editorial team')).toBeTruthy();
  });

  it('explains premium guides', async () => {
    mockParams = { id: 'g2' };
    mockApi.get.mockRejectedValue(
      new ApiProblem(
        { status: 403, code: 'entitlement_required', title: 'Forbidden', type: 'x' },
        'req-1',
      ),
    );
    await renderUi(<GuideScreen />);
    expect(await screen.findByText('This guide is part of Premium.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('guide-see-premium'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/paywall',
      params: { reason: 'guides.premium' },
    });
  });
});
