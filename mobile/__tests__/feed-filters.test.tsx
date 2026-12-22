// req: FEED-002, FEED-003, POST-009
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { useFeedFilters } from '@/features/feed/filters';
import { PostCard } from '@/features/feed/PostCard';
import type { FeedPage, FeedSource, Post } from '@/features/feed/types';
import { i18n } from '@/i18n';

import Home from '../app/(tabs)/index';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), navigate: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getLastKnownPositionAsync: jest.fn(async () => ({
    coords: { latitude: 38.72231, longitude: -9.13934, accuracy: 1200 },
    timestamp: Date.now(),
  })),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Low: 2 },
}));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  // PostCard navigates with the imperative router (it has no screen of its own).
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));

async function renderScreen(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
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

const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};

function post(id: string, overrides: Partial<Post> = {}): Post {
  return {
    id,
    author: { id: 'u1', handle: 'ana', display_name: 'Ana Souza', avatar: null },
    kind: 'tip',
    body: `Story ${id}`,
    language: 'en',
    visibility: 'public',
    primary_destination: lisbon,
    tags: ['street food'],
    media: [],
    published_at: '2026-11-09T10:00:00Z',
    edited_at: null,
    counts: { reactions: 2, comments: 1, bookmarks: 0, shares: 0 },
    viewer: {
      reaction: null,
      bookmarked: false,
      is_author: false,
      can_comment: true,
      can_delete: false,
    },
    ...overrides,
  };
}

function page(posts: Post[], source: FeedSource = 'selected'): FeedPage {
  return {
    data: posts,
    page: { next_cursor: null, has_more: false, reset: false },
    context: {
      destination: source === 'selected' || source === 'upcoming_trip' ? lisbon : null,
      source,
      radius_km: null,
    },
  };
}

const me = {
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
} as Me;

type FeedQuery = Record<string, unknown> & { tab: string };
const feedCalls = (): FeedQuery[] =>
  mockApi.get.mock.calls
    .filter(([path]) => path === '/v1/feed')
    .map(([, options]) => (options as { query: FeedQuery }).query);
const lastFeedQuery = () => feedCalls().at(-1);

beforeEach(async () => {
  jest.clearAllMocks();
  useFeedFilters.getState().resetAll();
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
  mockApi.get.mockImplementation(async (path: string, options?: { query?: FeedQuery }) => {
    if (path === '/v1/feed') {
      return options?.query?.tab === 'destinations'
        ? page([post('g1', { body: 'Popular everywhere' })], 'global')
        : page([post('p1')]);
    }
    if (path === '/v1/destinations/suggest') {
      return {
        data: [{ type: 'destination', destination: lisbon }],
        page: { next_cursor: null, has_more: false },
      };
    }
    throw new Error(`unexpected GET ${path}`);
  });
});

describe('the Destinations tab (FEED-002)', () => {
  it('asks the feed for the followed destinations and points to Explore without any', async () => {
    await renderScreen(<Home />);
    await screen.findByText('Story p1');
    await fireEvent.press(screen.getByTestId('feed-tab-destinations'));
    expect(await screen.findByText('Popular everywhere')).toBeTruthy();
    expect(lastFeedQuery()).toEqual({ tab: 'destinations', cursor: undefined, limit: 20 });
    expect(screen.getByTestId('feed-destinations-none')).toHaveTextContent(
      /Follow a destination to see its stories here/,
    );
    await fireEvent.press(screen.getByTestId('feed-destinations-explore'));
    expect(mockRouter.push).toHaveBeenCalledWith('/explore');
  });

  it('shows the followed destination without the hint, and its own empty state', async () => {
    mockApi.get.mockImplementation(async () => page([], 'upcoming_trip'));
    await renderScreen(<Home />);
    await fireEvent.press(await screen.findByTestId('feed-tab-destinations'));
    expect(await screen.findByTestId('feed-empty')).toHaveTextContent(
      'No stories from your destinations yet.',
    );
    expect(screen.getByTestId('feed-context')).toHaveTextContent('Stories for your trip to Lisbon');
    expect(screen.queryByTestId('feed-destinations-none')).toBeNull();
  });
});

describe('the filter sheet (FEED-003)', () => {
  it('applies the order, language, type and a destination, then resets them', async () => {
    await renderScreen(<Home />);
    await screen.findByText('Story p1');
    expect(screen.getByTestId('feed-filters-open')).toHaveTextContent('Filters');
    expect(screen.queryByTestId('feed-filters-active')).toBeNull();

    await fireEvent.press(screen.getByTestId('feed-filters-open'));
    expect(screen.getByTestId('feed-filter-sheet')).toBeTruthy();
    // For you takes a destination; the radius is only for Nearby.
    expect(screen.queryByTestId('feed-filter-radius-25')).toBeNull();
    await fireEvent.press(screen.getByTestId('feed-filter-sort-recent'));
    await fireEvent.press(screen.getByTestId('feed-filter-language-pt'));
    await fireEvent.press(screen.getByTestId('feed-filter-type-review'));
    await fireEvent.press(screen.getByTestId('feed-filter-destination'));
    await fireEvent.changeText(await screen.findByTestId('feed-filter-destination-input'), 'lis');
    await fireEvent.press(await screen.findByTestId('feed-filter-destination-lisbon-pt'));
    await fireEvent.changeText(screen.getByTestId('feed-filter-tag'), '#Street  Food');
    await fireEvent.press(screen.getByTestId('feed-filter-apply'));

    expect(screen.queryByTestId('feed-filter-sheet')).toBeNull();
    await waitFor(() =>
      expect(lastFeedQuery()).toEqual({
        tab: 'for_you',
        cursor: undefined,
        limit: 20,
        category: ['review'],
        destination_id: 'd-lisbon',
        sort: 'recent',
        language: 'pt',
        tag: 'street food',
      }),
    );
    expect(screen.getByTestId('feed-filters-open')).toHaveTextContent('Filters · 5');
    expect(screen.getByTestId('feed-filters-summary')).toHaveTextContent(
      'Lisbon · Most recent · Portuguese · Review · #street food',
    );

    await fireEvent.press(screen.getByTestId('feed-filters-reset'));
    await waitFor(() =>
      expect(lastFeedQuery()).toEqual({ tab: 'for_you', cursor: undefined, limit: 20 }),
    );
    expect(screen.queryByTestId('feed-filters-active')).toBeNull();
  });

  it('keeps each tab its own filters, and offers the radius on Nearby', async () => {
    await renderScreen(<Home />);
    await screen.findByText('Story p1');
    await fireEvent.press(screen.getByTestId('feed-filters-open'));
    await fireEvent.press(screen.getByTestId('feed-filter-sort-popular'));
    await fireEvent.press(screen.getByTestId('feed-filter-apply'));
    await waitFor(() => expect(lastFeedQuery()).toMatchObject({ sort: 'popular' }));

    await fireEvent.press(screen.getByTestId('feed-tab-nearby'));
    await waitFor(() => expect(lastFeedQuery()).toMatchObject({ tab: 'nearby', radius_km: 10 }));
    expect(lastFeedQuery()).not.toHaveProperty('sort');
    await fireEvent.press(screen.getByTestId('feed-filters-open'));
    expect(screen.queryByTestId('feed-filter-destination')).toBeNull();
    await fireEvent.press(screen.getByTestId('feed-filter-radius-25'));
    await fireEvent.press(screen.getByTestId('feed-filter-apply'));
    await waitFor(() => expect(lastFeedQuery()).toMatchObject({ tab: 'nearby', radius_km: 25 }));
    expect(screen.getByTestId('feed-filters-summary')).toHaveTextContent('25 km');

    // Back on For you, its own order is still chosen.
    await fireEvent.press(screen.getByTestId('feed-tab-for_you'));
    expect(screen.getByTestId('feed-filters-summary')).toHaveTextContent('Most popular');
    expect(useFeedFilters.getState().filters.nearby?.radiusKm).toBe(25);
  });

  it('closes without changing anything, and the sheet resets its draft', async () => {
    await renderScreen(<Home />);
    await screen.findByText('Story p1');
    const calls = feedCalls().length;
    await fireEvent.press(screen.getByTestId('feed-filters-open'));
    await fireEvent.press(screen.getByTestId('feed-filter-sort-recent'));
    await fireEvent.press(screen.getByTestId('feed-filter-close'));
    expect(screen.queryByTestId('feed-filter-sheet')).toBeNull();
    expect(feedCalls()).toHaveLength(calls);

    await fireEvent.press(screen.getByTestId('feed-filter-tip')); // the quick chips
    await fireEvent.press(screen.getByTestId('feed-filters-open'));
    expect(screen.getByTestId('feed-filter-type-tip').props.accessibilityState).toEqual({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('feed-filter-sheet-reset'));
    await fireEvent.press(screen.getByTestId('feed-filter-apply'));
    await waitFor(() =>
      expect(lastFeedQuery()).toEqual({ tab: 'for_you', cursor: undefined, limit: 20 }),
    );
  });
});

describe('tags on stories (POST-009)', () => {
  it('opens For you filtered by a tapped tag', async () => {
    await renderScreen(<Home />);
    await screen.findByText('Story p1');
    await fireEvent.press(screen.getByTestId('feed-tab-following'));
    await fireEvent.press(await screen.findByTestId('post-tag-p1-street food'));
    expect(mockRouter.navigate).toHaveBeenCalledWith('/');
    expect(screen.getByTestId('feed-tab-for_you').props.accessibilityState).toEqual({
      selected: true,
    });
    await waitFor(() =>
      expect(lastFeedQuery()).toEqual({
        tab: 'for_you',
        cursor: undefined,
        limit: 20,
        tag: 'street food',
      }),
    );
    expect(screen.getByTestId('feed-filters-summary')).toHaveTextContent('#street food');
  });

  it('labels tags as links for screen readers', async () => {
    await renderScreen(<PostCard post={post('p1')} onOpen={() => undefined} />);
    expect(screen.getByLabelText('Stories tagged street food')).toBeTruthy();
  });

  it('shows tags without links to guests', async () => {
    await renderScreen(<PostCard post={post('p1', { viewer: undefined })} interactive={false} />);
    expect(screen.getByText('#street food')).toBeTruthy();
    expect(screen.queryByTestId('post-tag-p1-street food')).toBeNull();
  });
});
