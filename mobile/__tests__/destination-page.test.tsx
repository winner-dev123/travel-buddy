// req: SCR-024, SCR-044, FEED-002, GRP-004
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Post } from '@/features/feed/types';
import { i18n } from '@/i18n';

import Explore from '../app/(tabs)/explore';
import Destination from '../app/destinations/[id]/index';
import DestinationGuides from '../app/destinations/[id]/guides';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), navigate: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => ({ id: 'd-lisbon' }),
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
  region_name: 'Lisbon District',
  centroid: { lat: 38.72, lng: -9.14 },
  time_zone: 'Europe/Lisbon',
};

function guide(n: number, entitled = true) {
  return {
    id: `g${n}`,
    destination_id: 'd-lisbon',
    locale: 'en',
    title: `Guide ${n}`,
    summary: `Summary ${n}`,
    tier: entitled ? 'free' : 'premium',
    entitled,
    version: 1,
  };
}

function post(id: string): Post {
  return {
    id,
    author: { id: 'u1', handle: 'ana', display_name: 'Ana Souza', avatar: null },
    kind: 'tip',
    body: `Story ${id}`,
    language: 'en',
    visibility: 'public',
    primary_destination: lisbon,
    tags: [],
    media: [],
    published_at: '2026-11-09T10:00:00Z',
    edited_at: null,
    counts: { reactions: 0, comments: 0, bookmarks: 0, shares: 0 },
    viewer: {
      reaction: null,
      bookmarked: false,
      is_author: false,
      can_comment: true,
      can_delete: false,
    },
  };
}

const feedPage = (posts: Post[]) => ({
  data: posts,
  page: { next_cursor: null, has_more: false, reset: false },
  context: { destination: lisbon, source: 'selected', radius_km: null },
});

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

const notFound = () =>
  new ApiProblem({ type: 'x', title: 'Not found', status: 404, code: 'not_found' }, 'r');

let guides = [guide(1), guide(2), guide(3, false), guide(4)];
let browse: unknown = null;

beforeEach(async () => {
  jest.clearAllMocks();
  guides = [guide(1), guide(2), guide(3, false), guide(4)];
  browse = null;
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/destinations/d-lisbon') return lisbon;
    if (path === '/v1/destinations/d-lisbon/photos') return { items: [] };
    if (path === '/v1/destinations/d-lisbon/guides') return { data: guides };
    if (path === '/v1/users/me/browse-destination') {
      if (browse) return browse;
      throw notFound();
    }
    if (path === '/v1/feed' || path === '/v1/public/posts') return feedPage([post('s1')]);
    throw new Error(`unexpected GET ${path}`);
  });
});

describe('the destination page (SCR-024)', () => {
  it('shows the destination, its stories and its first guides', async () => {
    await renderScreen(<Destination />);
    expect(await screen.findByTestId('destination-header')).toHaveTextContent(
      /Lisbon.*Lisbon District, Portugal/,
    );
    expect(await screen.findByText('Story s1')).toBeTruthy();
    expect(mockApi.get).toHaveBeenCalledWith('/v1/feed', {
      query: { tab: 'for_you', cursor: undefined, limit: 20, destination_id: 'd-lisbon' },
    });
    expect(await screen.findByTestId('destination-guide-g1')).toBeTruthy();
    expect(screen.getByTestId('destination-guide-g3')).toHaveAccessibleName(
      'Guide 3, Premium guide',
    );
    expect(screen.queryByTestId('destination-guide-g4')).toBeNull(); // on the full list
    await fireEvent.press(screen.getByTestId('destination-all-guides'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/destinations/[id]/guides',
      params: { id: 'd-lisbon' },
    });
    await fireEvent.press(screen.getByTestId('destination-guide-g1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/guides/[id]',
      params: { id: 'g1' },
    });
  });

  it('follows the destination in the Destinations tab, and stops', async () => {
    mockApi.put.mockImplementation(async () => {
      browse = { destination: lisbon, selected_at: '2026-12-22T10:00:00Z' };
      return browse;
    });
    mockApi.delete.mockImplementation(async () => {
      browse = null;
    });
    await renderScreen(<Destination />);
    const follow = await screen.findByTestId('destination-follow');
    await waitFor(() => expect(follow).toBeEnabled());
    expect(follow).toHaveTextContent('Follow in my feed');
    await fireEvent.press(follow);
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/users/me/browse-destination', {
        body: { destination_id: 'd-lisbon' },
      }),
    );
    expect(await screen.findByText('Following in my feed')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('destination-follow'));
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/users/me/browse-destination'),
    );
    expect(await screen.findByText('Follow in my feed')).toBeTruthy();
  });

  it('opens Explore on the destination', async () => {
    await renderScreen(<Destination />);
    await fireEvent.press(await screen.findByTestId('destination-explore'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/explore',
      params: { destination: expect.stringContaining('"id":"d-lisbon"'), at: expect.any(String) },
    });
  });

  it('shows guests its public stories, without following', async () => {
    useSessionStore.getState().setSignedOut();
    await renderScreen(<Destination />);
    expect(await screen.findByText('Story s1')).toBeTruthy();
    expect(mockApi.get).toHaveBeenCalledWith('/v1/public/posts', {
      query: { cursor: undefined, limit: 20, destination_id: 'd-lisbon' },
    });
    expect(screen.queryByTestId('destination-follow')).toBeNull();
  });

  it('says when the destination does not exist', async () => {
    mockApi.get.mockImplementation(async () => {
      throw notFound();
    });
    await renderScreen(<Destination />);
    expect(await screen.findByTestId('destination-error')).toHaveTextContent(
      "This destination isn't available.",
    );
    expect(screen.queryByTestId('destination-retry')).toBeNull();
  });
});

describe('public groups on the destination page (GRP-004)', () => {
  const groupCard = {
    id: 'grp1',
    name: 'Alfama supper club',
    description: null,
    cover: null,
    primary_destination: lisbon,
    start_date: '2027-05-01',
    end_date: null,
    visibility: 'public',
    join_policy: 'request_to_join',
    member_count: 3,
    member_capacity: 8,
    interests: [],
    status: 'active',
    is_member: false,
    my_join_request: null,
  };

  function serveGroups(groups: unknown[], flags: Record<string, boolean> = {}) {
    const base = mockApi.get.getMockImplementation()!;
    mockApi.get.mockImplementation(async (path: string, options?: unknown) => {
      if (path === '/v1/destinations/d-lisbon/groups') {
        return { data: groups, page: { next_cursor: null, has_more: false } };
      }
      if (path === '/v1/client-config') return { feature_flags: flags };
      return base(path, options);
    });
  }

  it('lists public groups and opens one', async () => {
    serveGroups([groupCard]);
    await renderScreen(<Destination />);
    expect(await screen.findByTestId('destination-group-grp1')).toHaveTextContent(
      /Alfama supper club.*3 members · up to 8.*Open to requests/,
    );
    expect(mockApi.get).toHaveBeenCalledWith('/v1/destinations/d-lisbon/groups', {
      query: { limit: 10 },
    });
    await fireEvent.press(screen.getByTestId('destination-group-grp1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/groups/[id]',
      params: { id: 'grp1' },
    });
  });

  it('shows nothing when there are no groups or the flag is off', async () => {
    serveGroups([]);
    const view = await renderScreen(<Destination />);
    await screen.findByTestId('destination-header');
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/destinations/d-lisbon/groups', {
        query: { limit: 10 },
      }),
    );
    expect(screen.queryByTestId('destination-groups')).toBeNull();
    await view.unmount();

    mockApi.get.mockClear();
    serveGroups([groupCard], { group_public_visibility: false });
    await renderScreen(<Destination />);
    await screen.findByTestId('destination-header');
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/client-config', expect.anything()),
    );
    await waitFor(() => expect(screen.queryByTestId('destination-groups')).toBeNull());
  });
});

describe('the guides list (SCR-044)', () => {
  it('lists every guide of the destination and opens one', async () => {
    await renderScreen(<DestinationGuides />);
    expect(await screen.findByTestId('guides-list-g4')).toBeTruthy();
    expect(screen.getAllByText('Guides to Lisbon').length).toBeGreaterThan(0);
    expect(screen.getByTestId('guides-list-g3')).toHaveTextContent(/Premium guide/);
    await fireEvent.press(screen.getByTestId('guides-list-g2'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/guides/[id]',
      params: { id: 'g2' },
    });
  });

  it('says when there are none', async () => {
    guides = [];
    await renderScreen(<DestinationGuides />);
    expect(await screen.findByTestId('guides-list-empty')).toHaveTextContent(
      'No guides for this destination yet.',
    );
  });
});

describe('Explore', () => {
  it('links the chosen destination to its page', async () => {
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/destinations/suggest') {
        return {
          data: [{ type: 'destination', destination: lisbon }],
          page: { next_cursor: null, has_more: false },
        };
      }
      if (path === '/v1/destinations/featured') return { data: [] };
      if (path === '/v1/destinations/d-lisbon') return lisbon;
      if (path.startsWith('/v1/destinations/d-lisbon/')) return { data: [], items: [] };
      if (path === '/v1/places/nearby') return { data: [], page: { has_more: false } };
      return { data: [], page: { next_cursor: null, has_more: false } };
    });
    await renderScreen(<Explore />);
    expect(screen.queryByTestId('explore-destination-page')).toBeNull();
    await fireEvent.press(screen.getByTestId('explore-destination'));
    await fireEvent.changeText(await screen.findByTestId('explore-destination-input'), 'lis');
    await fireEvent.press(await screen.findByTestId('explore-destination-lisbon-pt'));
    await fireEvent.press(await screen.findByTestId('explore-destination-page'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/destinations/[id]',
      params: { id: 'd-lisbon' },
    });
  });
});
