// req: POST-002, FEED-020
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { PostCard } from '@/features/feed/PostCard';
import { timeAgo } from '@/features/feed/time';
import type { MediaRef, Post } from '@/features/feed/types';
import { i18n } from '@/i18n';
import { useSettingsStore } from '@/state/settingsStore';

const mockApi = { get: jest.fn(), put: jest.fn(), delete: jest.fn(), post: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const photo = (id: string, status: MediaRef['status'] = 'ready'): MediaRef => ({
  id,
  kind: 'image',
  status,
  url: status === 'ready' ? `https://cdn.test/${id}.webp` : null,
  width: 1200,
  height: 800,
  alt_text: null,
});

function post(media: MediaRef[]): Post {
  return {
    id: 'p1',
    author: { id: 'u1', handle: 'ana', display_name: 'Ana', avatar: null },
    kind: 'tip',
    body: 'Sunset from the viewpoint',
    language: 'en',
    visibility: 'public',
    primary_destination: {
      id: 'd1',
      kind: 'city',
      slug: 'rio',
      path: 'brazil/rio',
      name: 'Rio de Janeiro',
      country_code: 'BR',
    },
    place: { id: 'pl1', name: 'Vista Chinesa', category: 'viewpoint', destination_id: 'd1' },
    tags: [],
    media,
    published_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    edited_at: null,
    counts: { reactions: 3, comments: 1, bookmarks: 0, shares: 0 },
    viewer: {
      reaction: null,
      bookmarked: false,
      is_author: false,
      can_comment: true,
      can_delete: false,
    },
  } as Post;
}

async function renderCard(value: Post) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <PostCard post={value} onOpen={jest.fn()} />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(async () => {
  for (const fn of Object.values(mockApi)) fn.mockReset();
  // The story-over-the-photo card is the dark theme's; the light one is tested at the end.
  useSettingsStore.setState({ themePreference: 'dark' });
  await i18n.changeLanguage('en');
});

it('tells a story with a ready photo over the photo, with its place and age', async () => {
  mockApi.put.mockResolvedValueOnce(undefined);
  await renderCard(post([photo('a'), photo('b')]));
  expect(screen.getByTestId('post-cover-p1')).toBeTruthy();
  expect(screen.getByTestId('post-place-p1')).toHaveTextContent('Vista Chinesa');
  expect(screen.getByText('Rio de Janeiro · 2 h ago')).toBeTruthy();
  expect(screen.getByTestId('post-photo-count-p1')).toHaveTextContent('+1');
  expect(screen.getByText('Sunset from the viewpoint')).toBeTruthy();

  // The actions still work on the photo.
  await fireEvent.press(screen.getByTestId('post-like-p1'));
  await waitFor(() => expect(screen.getByTestId('post-likes-p1')).toHaveTextContent('4'));
  expect(screen.getByTestId('post-save-p1')).toBeTruthy();
});

it('credits a third-party cover photo on the card', async () => {
  const credited: MediaRef = {
    ...photo('a'),
    attribution: {
      text: 'Jane Doe / Wikimedia Commons',
      license: 'CC BY-SA 4.0',
      url: 'https://commons.wikimedia.org/wiki/File:Example.jpg',
    },
  };
  await renderCard(post([credited]));
  expect(screen.getByTestId('post-cover-credit-p1')).toHaveTextContent(
    'Photo: Jane Doe / Wikimedia Commons · CC BY-SA 4.0',
  );
});

it('shows no credit on a traveller’s own photo', async () => {
  await renderCard(post([photo('a')]));
  expect(screen.queryByTestId('post-cover-credit-p1')).toBeNull();
});

it('keeps the plain card while the cover photo is still processing', async () => {
  await renderCard(post([photo('a', 'processing')]));
  expect(screen.queryByTestId('post-cover-p1')).toBeNull();
  expect(screen.getByTestId('post-photos')).toBeTruthy();
});

it('keeps the photo bright on top in the light theme, the story below it', async () => {
  useSettingsStore.setState({ themePreference: 'light' });
  const credited: MediaRef = {
    ...photo('a'),
    attribution: { text: 'Jane Doe / Wikimedia Commons', license: 'CC BY-SA 4.0', url: null },
  };
  await renderCard(post([credited, photo('b')]));
  expect(screen.queryByTestId('post-cover-p1')).toBeNull();
  expect(screen.getByTestId('post-photos')).toBeTruthy();
  expect(screen.getByTestId('post-photo-place')).toHaveTextContent('Vista Chinesa');
  expect(screen.queryByTestId('post-photo-scrim')).toBeNull();
  expect(screen.getByTestId('post-photo-credit-0')).toHaveTextContent(
    'Photo: Jane Doe / Wikimedia Commons · CC BY-SA 4.0',
  );
  expect(screen.getByText('Sunset from the viewpoint')).toBeTruthy();
});

describe('timeAgo', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  const at = (ms: number) => new Date(now - ms).toISOString();

  it('counts minutes, hours and days, then shows the date', () => {
    const t = i18n.t.bind(i18n);
    expect(timeAgo(at(20_000), t, 'en', now)).toBe('just now');
    expect(timeAgo(at(5 * 60_000), t, 'en', now)).toBe('5 min ago');
    expect(timeAgo(at(3 * 3600_000), t, 'en', now)).toBe('3 h ago');
    expect(timeAgo(at(2 * 86_400_000), t, 'en', now)).toBe('2 d ago');
    expect(timeAgo('2026-11-02T10:00:00Z', t, 'en', now)).toBe('Nov 2');
    expect(timeAgo('2025-11-02T10:00:00Z', t, 'en', now)).toBe('Nov 2, 2025');
    expect(timeAgo('not a date', t, 'en', now)).toBe('');
  });

  it('speaks the reader’s language', async () => {
    await i18n.changeLanguage('pt-BR');
    expect(timeAgo(at(3 * 3600_000), i18n.t.bind(i18n), 'pt-BR', now)).toBe('há 3 h');
  });
});
