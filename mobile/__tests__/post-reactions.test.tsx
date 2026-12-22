// req: POST-005, POST-007, POST-001, SCR-024
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { PostCard } from '@/features/feed/PostCard';
import type { Post } from '@/features/feed/types';
import { i18n } from '@/i18n';

import PostDetail from '../app/post/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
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
  useLocalSearchParams: () => ({ id: 'p1' }),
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

function post(overrides: Partial<Post> = {}): Post {
  return {
    id: 'p1',
    author: { id: 'u1', handle: 'ana', display_name: 'Ana Souza', avatar: null },
    kind: 'tip',
    body: 'Story p1',
    language: 'en',
    visibility: 'public',
    primary_destination: lisbon,
    tags: [],
    media: [],
    published_at: '2026-11-09T10:00:00Z',
    edited_at: null,
    counts: {
      reactions: 5,
      comments: 0,
      bookmarks: 0,
      shares: 0,
      reactions_by_type: { like: 3, love: 1, helpful: 1, wow: 0 },
    },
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

beforeEach(async () => {
  jest.clearAllMocks();
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

describe('reactions (POST-005)', () => {
  it('chooses a reaction with a long press, showing the count of each kind', async () => {
    mockApi.post.mockResolvedValue({
      reaction: 'love',
      counts: {
        reactions: 6,
        comments: 0,
        bookmarks: 0,
        shares: 0,
        reactions_by_type: { like: 3, love: 2, helpful: 1, wow: 0 },
      },
    });
    await renderScreen(<PostCard post={post()} onOpen={() => undefined} />);
    const like = screen.getByTestId('post-like-p1');
    expect(like.props.accessibilityHint).toBe('Long press to choose a reaction');

    await fireEvent(like, 'longPress');
    expect(screen.getByTestId('post-reactions-p1')).toBeTruthy();
    expect(screen.getByTestId('post-reactions-p1-like-count')).toHaveTextContent('3');
    expect(screen.getByLabelText('Love, 1 reaction')).toBeTruthy();
    expect(screen.getByLabelText('Wow, 0 reactions')).toBeTruthy();
    expect(screen.queryByTestId('post-reactions-p1-remove')).toBeNull(); // nothing to take back

    await fireEvent.press(screen.getByTestId('post-reactions-p1-love'));
    expect(screen.queryByTestId('post-reactions-p1')).toBeNull();
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/posts/p1/reactions', {
        body: { reaction: 'love' },
      }),
    );
    expect(screen.getByTestId('post-likes-p1')).toHaveTextContent('6');
    expect(screen.getByTestId('post-like-p1')).toHaveAccessibleName('Remove reaction: Love');
  });

  it('marks my reaction, changes it without counting twice, and takes it back', async () => {
    mockApi.post.mockResolvedValue({});
    mockApi.delete.mockResolvedValue(undefined);
    const mine = post({ viewer: { ...post().viewer!, reaction: 'helpful' } });
    await renderScreen(<PostCard post={mine} onOpen={() => undefined} />);
    expect(screen.getByTestId('post-like-p1')).toHaveAccessibleName('Remove reaction: Helpful');

    await fireEvent(screen.getByTestId('post-like-p1'), 'longPress');
    expect(screen.getByTestId('post-reactions-p1-helpful').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('post-reactions-p1-wow'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/posts/p1/reactions', {
        body: { reaction: 'wow' },
      }),
    );
    expect(screen.getByTestId('post-likes-p1')).toHaveTextContent('5'); // replaced, not added

    await fireEvent(screen.getByTestId('post-like-p1'), 'longPress');
    await fireEvent.press(screen.getByTestId('post-reactions-p1-remove'));
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith('/v1/posts/p1/reactions/me'));
    expect(screen.getByTestId('post-likes-p1')).toHaveTextContent('4');
    expect(screen.getByTestId('post-like-p1')).toHaveAccessibleName('Like');
  });

  it('opens the picker from the screen reader action and closes it from the backdrop', async () => {
    await renderScreen(<PostCard post={post()} onOpen={() => undefined} />);
    await fireEvent(screen.getByTestId('post-like-p1'), 'accessibilityAction', {
      nativeEvent: { actionName: 'longpress' },
    });
    expect(screen.getByTestId('post-reactions-p1')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('post-reactions-p1-backdrop'));
    expect(screen.queryByTestId('post-reactions-p1')).toBeNull();
    expect(mockApi.post).not.toHaveBeenCalled();
  });

  it('offers no picker to guests', async () => {
    await renderScreen(
      <PostCard post={post({ viewer: undefined })} interactive={false} onOpen={() => undefined} />,
    );
    await fireEvent(screen.getByTestId('post-like-p1'), 'longPress');
    expect(screen.queryByTestId('post-reactions-p1')).toBeNull();
  });
});

describe('edited stories (POST-007) and reviews', () => {
  it('says "Edited" on a changed story, on the card and on its screen', async () => {
    const edited = post({ edited_at: '2026-11-09T12:00:00Z' });
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/posts/p1') return edited;
      if (path === '/v1/posts/p1/comments') {
        return { data: [], page: { next_cursor: null, has_more: false } };
      }
      throw new Error(`unexpected GET ${path}`);
    });
    await renderScreen(<PostDetail />);
    expect(await screen.findByText(/^@ana · Lisbon · .+ · Edited$/)).toBeTruthy();
  });

  it('shows no label on a story that was never changed', async () => {
    await renderScreen(<PostCard post={post()} onOpen={() => undefined} />);
    expect(screen.queryByText(/Edited/)).toBeNull();
  });

  it("shows a review's stars", async () => {
    await renderScreen(
      <PostCard post={post({ kind: 'review', rating: 4 })} onOpen={() => undefined} />,
    );
    expect(screen.getByTestId('post-rating-p1')).toHaveAccessibleName('Rated 4 stars out of 5');
  });
});

describe('destination link on a story (SCR-024)', () => {
  it("opens the story's destination page", async () => {
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/posts/p1') return post();
      if (path === '/v1/posts/p1/comments') {
        return { data: [], page: { next_cursor: null, has_more: false } };
      }
      throw new Error(`unexpected GET ${path}`);
    });
    await renderScreen(<PostDetail />);
    await fireEvent.press(await screen.findByTestId('post-destination'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/destinations/[id]',
      params: { id: 'd-lisbon' },
    });
  });
});
