// req: DM-003, NOTIF-001
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { useBannerStore } from '@/components/InAppBanner';
import type { Conversation } from '@/features/messages/api';
import { InboxWatch, unreadMessages, useMessagesBadge } from '@/features/messages/InboxWatch';
import { i18n } from '@/i18n';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'k'),
};
let mockPath = '/';

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({ push: jest.fn() }),
}));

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
const bo = { id: 'u2', handle: 'bo', display_name: 'Bo', avatar: null };

function chat(seq: number, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    kind: 'direct',
    title: null,
    counterpart: bo,
    last_message: {
      id: `m${seq}`,
      seq,
      sender_id: 'u2',
      kind: 'text',
      snippet: `Message ${seq}`,
      deleted: false,
      created_at: '2026-12-30T10:00:00Z',
    },
    last_seq: seq,
    unread_count: 1,
    read_through_seq: 0,
    delivered_through_seq: 0,
    muted_until: null,
    notification_level: 'all',
    can_send: true,
    send_restriction: null,
    created_at: '2026-12-30T09:00:00Z',
    last_message_at: '2026-12-30T10:00:00Z',
    ...overrides,
  };
}

let conversations: Conversation[] = [];
let inboxUnread = 0;

function client() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
}

function Badge() {
  return <Text testID="badge">{useMessagesBadge()}</Text>;
}

async function renderWatch(queryClient = client()) {
  const view = await render(
    <QueryClientProvider client={queryClient}>
      <InboxWatch />
      <Badge />
    </QueryClientProvider>,
  );
  return { view, queryClient };
}

/** The inbox changed on the server: read it again. */
async function refresh(queryClient: QueryClient) {
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: ['messages', 'inbox'] });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockPath = '/';
  conversations = [];
  inboxUnread = 0;
  useBannerStore.setState({ banner: null });
  useSessionStore.getState().setSignedIn(me);
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/conversations') return { data: conversations, page: {} };
    if (path === '/v1/notifications/unread-count') return { count: inboxUnread };
    throw new Error(`unexpected GET ${path}`);
  });
  await i18n.changeLanguage('en');
});

describe('the Messages badge', () => {
  it('counts unread messages in chats that are not muted', () => {
    expect(
      unreadMessages(
        [
          chat(1, { unread_count: 2 }),
          chat(2, { id: 'c2', unread_count: 5, muted_until: '2999-01-01T00:00:00Z' }),
          chat(3, { id: 'c3', unread_count: 4, notification_level: 'none' }),
          chat(4, { id: 'c4', unread_count: 1, muted_until: '2000-01-01T00:00:00Z' }),
        ],
        Date.parse('2026-12-30T12:00:00Z'),
      ),
    ).toBe(3);
  });

  it('adds unread notifications of the inbox (not new messages) to unread chats', async () => {
    conversations = [chat(1, { unread_count: 2 })];
    inboxUnread = 3;
    const { view } = await renderWatch();
    await waitFor(() => expect(view.getByTestId('badge')).toHaveTextContent('5'));
    expect(mockApi.get).toHaveBeenCalledWith('/v1/notifications/unread-count', {
      query: { exclude_type: ['new_message'] },
    });
  });

  it('is empty for guests, without asking the server', async () => {
    useSessionStore.getState().setSignedOut();
    const { view } = await renderWatch();
    expect(view.getByTestId('badge')).toHaveTextContent('0');
    expect(mockApi.get).not.toHaveBeenCalled();
  });
});

describe('the new-message banner', () => {
  it('slides in for a message that arrives while the app is open, not for old unread ones', async () => {
    conversations = [chat(5)];
    const { queryClient } = await renderWatch();
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/conversations', expect.anything()),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(useBannerStore.getState().banner).toBeNull(); // already unread on opening

    conversations = [chat(6, { unread_count: 2 })];
    await refresh(queryClient);
    await waitFor(() => expect(useBannerStore.getState().banner).not.toBeNull());
    expect(useBannerStore.getState().banner).toMatchObject({
      title: 'Bo',
      body: 'Message 6',
      user: bo,
      href: { pathname: '/chat/[id]', params: { id: 'c1' } },
    });
  });

  it('stays quiet in that chat, on the inbox, for my own messages and muted chats', async () => {
    conversations = [chat(1)];
    const { queryClient } = await renderWatch();
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/conversations', expect.anything()),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    mockPath = '/chat/c1';
    conversations = [chat(2)];
    await refresh(queryClient);
    mockPath = '/messages';
    conversations = [chat(3)];
    await refresh(queryClient);
    mockPath = '/';
    conversations = [chat(4, { muted_until: '2999-01-01T00:00:00Z' })];
    await refresh(queryClient);
    const mine = chat(5);
    conversations = [{ ...mine, last_message: { ...mine.last_message!, sender_id: 'u9' } }];
    await refresh(queryClient);
    expect(useBannerStore.getState().banner).toBeNull();
  });
});
