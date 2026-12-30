// req: DM-010, DM-012, GCHAT-002, GCHAT-004, PROV-012
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import {
  applyMention,
  canEditMessage,
  mentionQuery,
  mentionSegments,
  mentionsIn,
  type Conversation,
  type Message,
} from '@/features/messages/api';
import { useOutboxStore } from '@/features/messages/outbox';
import { useRealtimeStore } from '@/features/realtime/store';
import { i18n } from '@/i18n';
import { DEFAULT_CHAT_PREFERENCES, useChatPreferences } from '@/state/chatPreferences';

import Chat from '../app/chat/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => '00000000-0000-4000-8000-000000000001'),
};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 'c1' }),
  // The header's buttons are part of the screen.
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => unknown } }) =>
      options?.headerRight ? options.headerRight() : null,
  },
}));

const user = (id: string, name: string, handle = name.toLowerCase()) => ({
  id,
  handle,
  display_name: name,
  avatar: null,
});
const bo = user('bo', 'Bo');
const ana = user('ana', 'Ana', 'ana.lx');
const meUser = user('u9', 'Me', 'me');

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
} as unknown as Me;

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    kind: 'direct',
    title: null,
    group_id: null,
    counterpart: bo,
    last_message: null,
    last_seq: 2,
    unread_count: 0,
    read_through_seq: 2,
    delivered_through_seq: 2,
    muted_until: null,
    notification_level: 'all',
    can_send: true,
    send_restriction: null,
    created_at: '2026-11-09T09:00:00Z',
    last_message_at: null,
    ...overrides,
  };
}
const group = (extra: Partial<Conversation> = {}) =>
  conversation({
    kind: 'group',
    group_id: 'g1',
    counterpart: null,
    title: 'Supper club',
    ...extra,
  });

function message(
  id: string,
  seq: number,
  sender: typeof bo,
  body: string,
  extra: Partial<Message> = {},
): Message {
  return {
    id,
    conversation_id: 'c1',
    seq,
    sender,
    kind: 'text',
    body,
    attachments: [],
    reply_to: null,
    reactions: [],
    pinned: false,
    moderation_state: 'visible',
    edited_at: null,
    deleted_at: null,
    created_at: '2026-11-09T10:00:00Z',
    ...extra,
  };
}

const page = <T,>(data: T[]) => ({
  data,
  page: { has_more: false, next_cursor: null, oldest_seq: 1, newest_seq: data.length },
});
const membership = (userSummary: typeof bo) => ({
  group_id: 'g1',
  user: userSummary,
  role: 'member',
  status: 'active',
  joined_at: 'x',
  restricted_until: null,
});

function serve(
  conv: Conversation,
  history: Message[],
  options: { permissions?: string[]; providerRole?: string } = {},
) {
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/conversations/c1') return conv;
    if (path === '/v1/conversations/c1/messages') return page(history);
    if (path === '/v1/conversations/c1/pins') return page([]);
    if (path === '/v1/groups/g1')
      return {
        id: 'g1',
        my_membership: {
          role: 'moderator',
          status: 'active',
          permissions: options.permissions ?? [],
          restricted_until: null,
        },
      };
    if (path === '/v1/groups/g1/members') {
      return page([membership(meUser), membership(ana), membership(bo)]);
    }
    if (path === '/v1/providers/p1') {
      return {
        id: 'p1',
        display_name: 'Carioca Walks',
        membership: options.providerRole ? { role: options.providerRole, status: 'active' } : null,
      };
    }
    if (path === '/v1/providers/p1/inquiries') return page([]);
    throw new Error(`unexpected ${path}`);
  });
}

async function renderChat() {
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
      <QueryClientProvider client={client}>
        <Chat />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

let buttons: AlertButton[] = [];
const labels = () => buttons.map((button) => button.text);
/** Choose an option of the open menu (state updates inside act). */
const press = (label: string) =>
  act(async () => {
    buttons.find((button) => button.text === label)?.onPress?.();
  });

beforeEach(async () => {
  for (const fn of [mockApi.get, mockApi.post, mockApi.put, mockApi.patch, mockApi.delete]) {
    fn.mockReset();
  }
  buttons = [];
  mockApi.put.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, given) => {
    buttons = given ?? [];
  });
  useSessionStore.getState().setSignedIn(me);
  useOutboxStore.setState({ items: [] });
  useRealtimeStore.setState({ status: 'idle', typing: {} });
  useChatPreferences.setState({ ...DEFAULT_CHAT_PREFERENCES });
  await i18n.changeLanguage('en');
});

afterEach(() => jest.restoreAllMocks());

describe('mention helpers', () => {
  it('finds the handle being typed and completes it', () => {
    expect(mentionQuery('Dinner with @an')).toBe('an');
    expect(mentionQuery('@')).toBe('');
    expect(mentionQuery('mail me@x')).toBeNull();
    expect(mentionQuery('Hi @ana ')).toBeNull();
    expect(applyMention('Dinner with @an', 'ana.lx')).toBe('Dinner with @ana.lx ');
  });

  it('sends only people still named in the text, once each', () => {
    const chosen = new Map([
      ['ana.lx', 'ana'],
      ['bo', 'bo'],
    ]);
    expect(mentionsIn('@ana.lx and @ANA.LX, see you.', chosen)).toEqual(['ana']);
    expect(mentionsIn('Thanks @ana.lx.', chosen)).toEqual(['ana']);
    expect(mentionsIn('no one', chosen)).toEqual([]);
  });

  it('splits a body into text and mentions of people the message names', () => {
    const handles = new Map([
      ['ana.lx', 'ana'],
      ['me', 'u9'],
    ]);
    expect(mentionSegments('Hi @ana.lx and @me!', ['ana', 'u9'], handles)).toEqual([
      { text: 'Hi ' },
      { text: '@ana.lx', userId: 'ana' },
      { text: ' and ' },
      { text: '@me', userId: 'u9' },
      { text: '!' },
    ]);
    // A handle the message doesn't mention stays plain text.
    expect(mentionSegments('Hi @me', ['ana'], handles)).toEqual([{ text: 'Hi @me' }]);
  });

  it('allows edits of my own text messages for 15 minutes', () => {
    const now = Date.parse('2026-11-09T10:14:00Z');
    const mine = message('m1', 1, meUser, 'hi');
    expect(canEditMessage(mine, 'u9', now)).toBe(true);
    expect(canEditMessage(mine, 'u9', Date.parse('2026-11-09T10:16:00Z'))).toBe(false);
    expect(canEditMessage(mine, 'bo', now)).toBe(false);
    expect(canEditMessage({ ...mine, kind: 'voice' }, 'u9', now)).toBe(false);
  });
});

describe('editing my messages (DM-010)', () => {
  it('edits a recent message in place and marks it edited', async () => {
    const recent = message('m2', 2, meUser, 'Sure, 8pm', { created_at: new Date().toISOString() });
    serve(conversation(), [message('m1', 1, bo, 'Dinner?'), recent]);
    mockApi.patch.mockResolvedValue({
      ...recent,
      body: 'Sure, 9pm',
      edited_at: new Date().toISOString(),
    });
    await renderChat();
    await fireEvent(await screen.findByTestId('message-m2'), 'longPress');
    expect(labels()).toContain('Edit');
    await press('Edit');
    expect(await screen.findByTestId('chat-editing')).toHaveTextContent(/^Editing message/);
    expect(screen.getByTestId('chat-input').props.value).toBe('Sure, 8pm');
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Sure, 9pm');
    await fireEvent.press(screen.getByTestId('chat-send'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/conversations/c1/messages/m2', {
        body: { body: 'Sure, 9pm' },
      }),
    );
    expect(await screen.findByText('Sure, 9pm')).toBeTruthy();
    expect(screen.getByText('edited')).toBeTruthy();
    expect(screen.queryByTestId('chat-editing')).toBeNull();
    expect(mockApi.post).not.toHaveBeenCalled(); // an edit is not a new message
  });

  it('puts the old text back when the server refuses the edit', async () => {
    const recent = message('m2', 2, meUser, 'Sure, 8pm', { created_at: new Date().toISOString() });
    serve(conversation(), [recent]);
    mockApi.patch.mockRejectedValue(
      new ApiProblem(
        { type: 'x', title: 'Forbidden', status: 403, code: 'message_edit_window_expired' },
        'r',
      ),
    );
    await renderChat();
    await fireEvent(await screen.findByTestId('message-m2'), 'longPress');
    await press('Edit');
    await fireEvent.changeText(await screen.findByTestId('chat-input'), 'Sure, 9pm');
    await fireEvent.press(screen.getByTestId('chat-send'));
    expect(await screen.findByTestId('chat-edit-failed')).toHaveTextContent(
      'Messages can be edited for 15 minutes after sending.',
    );
    expect(screen.getByText('Sure, 8pm')).toBeTruthy();
    expect(screen.queryByText('edited')).toBeNull();
  });

  it('offers no edit once the 15 minutes are over, and can cancel an edit', async () => {
    const old = message('m1', 1, meUser, 'Old news', {
      created_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    });
    const recent = message('m2', 2, meUser, 'Fresh', { created_at: new Date().toISOString() });
    serve(conversation(), [old, recent]);
    await renderChat();
    await fireEvent(await screen.findByTestId('message-m1'), 'longPress');
    expect(labels()).not.toContain('Edit');
    await fireEvent(screen.getByTestId('message-m2'), 'longPress');
    await press('Edit');
    await fireEvent.press(await screen.findByTestId('chat-cancel-edit'));
    expect(screen.queryByTestId('chat-editing')).toBeNull();
    expect(screen.getByTestId('chat-input').props.value).toBe('');
  });
});

describe('blocking from the chat (DM-012)', () => {
  it('blocks the other person after confirming', async () => {
    serve(conversation(), [message('m1', 1, bo, 'hi')]);
    await renderChat();
    await screen.findByTestId('message-m1');
    await fireEvent.press(await screen.findByTestId('chat-more'));
    expect(labels()).toEqual(['Block Bo', 'Cancel']);
    await press('Block Bo');
    expect(labels()).toEqual(['Cancel', 'Block']);
    await press('Block');
    await waitFor(() => expect(mockApi.put).toHaveBeenCalledWith('/v1/users/bo/block'));
  });

  it("doesn't offer blocking again in a blocked chat", async () => {
    serve(conversation({ can_send: false, send_restriction: 'blocked' }), []);
    await renderChat();
    await screen.findByTestId('chat-restricted');
    expect(screen.queryByTestId('chat-more')).toBeNull();
  });
});

describe('group chat mentions and notifications (GCHAT-002)', () => {
  it('suggests members while typing @ and sends who was mentioned', async () => {
    serve(group(), [message('m1', 1, bo, 'hi')]);
    mockApi.post.mockResolvedValue(
      message('m2', 2, meUser, 'Hi @ana.lx see you', { mentions: ['ana'] }),
    );
    await renderChat();
    await screen.findByTestId('message-m1');
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/groups/g1/members', expect.anything()),
    );
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Hi @an');
    expect(await screen.findByTestId('mention-option-ana')).toHaveTextContent(/Ana.*@ana\.lx/);
    expect(screen.queryByTestId('mention-option-u9')).toBeNull(); // not myself
    expect(screen.queryByTestId('mention-option-bo')).toBeNull(); // doesn't match
    await fireEvent.press(screen.getByTestId('mention-option-ana'));
    expect(screen.getByTestId('chat-input').props.value).toBe('Hi @ana.lx ');
    expect(screen.queryByTestId('chat-mention-list')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Hi @ana.lx see you');
    await fireEvent.press(screen.getByTestId('chat-send'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/conversations/c1/messages', {
        idempotencyKey: '00000000-0000-4000-8000-000000000001',
        body: {
          client_message_id: '00000000-0000-4000-8000-000000000001',
          body: 'Hi @ana.lx see you',
          mentions: ['ana'],
        },
      }),
    );
  });

  it('highlights mentions, mine most strongly', async () => {
    serve(group(), [
      message('m1', 1, bo, 'Table for @me and @ana.lx?', { mentions: ['u9', 'ana'] }),
    ]);
    await renderChat();
    const mine = await screen.findByTestId('mention-m1-u9');
    expect(mine).toHaveTextContent('@me');
    expect(mine.props.accessibilityLabel).toBe('@me, mentions you');
    expect(screen.getByTestId('mention-m1-ana')).toHaveTextContent('@ana.lx');
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(3).filter(Boolean));
    expect(flat(mine.props.style).backgroundColor).toBeDefined();
    expect(flat(screen.getByTestId('mention-m1-ana').props.style).backgroundColor).toBeUndefined();
  });

  it("shows each sender's face next to their messages, which opens their profile", async () => {
    serve(group(), [message('m1', 1, bo, 'Who is in?'), message('m2', 2, meUser, 'Me!')]);
    await renderChat();
    expect(await screen.findByText('Who is in?')).toBeTruthy();
    const face = screen.getByTestId('message-avatar-m1');
    expect(face).toHaveProp('accessibilityLabel', bo.display_name);
    expect(screen.queryByTestId('message-avatar-m2')).toBeNull(); // never on my own
    await fireEvent.press(face);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/user/[id]', params: { id: bo.id } });
  });

  it('keeps direct chats without faces on each message', async () => {
    serve(conversation(), [message('m1', 1, bo, 'Hi there')]);
    await renderChat();
    expect(await screen.findByText('Hi there')).toBeTruthy();
    expect(screen.queryByTestId('message-avatar-m1')).toBeNull();
  });

  it('sets how much this chat notifies, keeping the mute', async () => {
    const until = '2099-01-01T00:00:00.000Z';
    serve(group({ muted_until: until }), [message('m1', 1, bo, 'hi')]);
    mockApi.put.mockImplementation(async (path: string) =>
      path === '/v1/conversations/c1/mute'
        ? group({ muted_until: until, notification_level: 'mentions' })
        : undefined,
    );
    await renderChat();
    await screen.findByTestId('message-m1');
    await fireEvent.press(await screen.findByTestId('chat-more'));
    expect(labels()).toEqual(['Notifications', 'Cancel']);
    await press('Notifications');
    expect(labels()).toEqual(['✓ All messages', "Only when I'm @mentioned", 'None', 'Cancel']);
    await press("Only when I'm @mentioned");
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/conversations/c1/mute', {
        body: { muted_until: until, notification_level: 'mentions' },
      }),
    );
    // The saved level is ticked the next time the menu opens.
    await waitFor(async () => {
      await fireEvent.press(screen.getByTestId('chat-more'));
      await press('Notifications');
      expect(labels()).toContain("✓ Only when I'm @mentioned");
    });
  });
});

describe('moderators remove messages (GCHAT-004)', () => {
  it('removes someone else’s message with a reason', async () => {
    serve(group(), [message('m1', 1, bo, 'buy followers here')], {
      permissions: ['messages.remove'],
    });
    mockApi.delete.mockResolvedValue(undefined);
    await renderChat();
    await screen.findByTestId('message-m1');
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/v1/groups/g1'));
    await waitFor(async () => {
      await fireEvent(screen.getByTestId('message-m1'), 'longPress');
      expect(labels()).toContain('Remove message');
    });
    await press('Remove message');
    expect(labels()).toEqual([
      'Spam',
      'Harassment or bullying',
      'Hate speech',
      'Sexual content',
      'Violence or threats',
      'Scam or fraud',
      'Shares private information',
      'Something else',
      'Cancel',
    ]);
    await press('Spam');
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/conversations/c1/messages/m1', {
        query: { reason_code: 'spam' },
      }),
    );
  });
});

describe('provider chats (PROV-012)', () => {
  const providerChat = (extra: Partial<Conversation> = {}) =>
    conversation({ kind: 'provider', provider_id: 'p1', title: 'Carioca Walks', ...extra });

  it('lets a manager block the traveler', async () => {
    serve(providerChat(), [message('m1', 1, bo, 'Is Sunday free?')], { providerRole: 'manager' });
    await renderChat();
    await fireEvent.press(await screen.findByTestId('chat-more'));
    expect(labels()).toEqual(['Block traveler', 'Cancel']);
    await press('Block traveler');
    await press('Block traveler'); // the confirmation
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/providers/p1/blocked-travelers/bo'),
    );
  });

  it('unblocks a blocked traveler', async () => {
    serve(providerChat({ can_send: false, send_restriction: 'blocked' }), [], {
      providerRole: 'owner',
    });
    mockApi.delete.mockResolvedValue(undefined);
    await renderChat();
    await fireEvent.press(await screen.findByTestId('chat-more'));
    await press('Unblock traveler');
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/providers/p1/blocked-travelers/bo'),
    );
  });

  it('offers agents no block', async () => {
    serve(providerChat(), [message('m1', 1, bo, 'hi')], { providerRole: 'agent' });
    await renderChat();
    await screen.findByTestId('message-m1');
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/v1/providers/p1'));
    expect(screen.queryByTestId('chat-more')).toBeNull();
  });
});
