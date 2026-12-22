// req: AI-006, AI-004, AI-007, AI-009
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import type {
  AssistantConversation,
  AssistantMessage,
  AssistantTurn,
} from '@/features/assistant/api';
import { i18n } from '@/i18n';

import ChatScreen from '../app/assistant/[id]';
import AssistantScreen from '../app/assistant/index';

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

async function renderUi(ui: ReactElement) {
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

function problem(status: number, code: string): ApiProblem {
  return new ApiProblem({ type: `https://errors/${code}`, title: code, status, code }, 'req-1');
}

const lisbon = {
  id: 'd1',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
};

function message(overrides: Partial<AssistantMessage>): AssistantMessage {
  return {
    id: 'm1',
    role: 'user',
    status: 'succeeded',
    text: 'Where should I watch the sunset?',
    places: [],
    suggestions: [],
    error: null,
    created_at: '2026-12-22T10:00:00Z',
    completed_at: '2026-12-22T10:00:00Z',
    ...overrides,
  };
}

function conversation(overrides: Partial<AssistantConversation> = {}): AssistantConversation {
  return {
    id: 'c1',
    title: null,
    destination: lisbon,
    created_at: '2026-12-22T10:00:00Z',
    updated_at: '2026-12-22T10:00:00Z',
    messages: [],
    disclaimer: 'AI answers can be wrong. Check hours and prices before you go.',
    quota: { limit: 10, used: 0, resets_at: '2026-12-23T00:00:00Z' },
    ...overrides,
  };
}

const question = message({});
const pendingReply = message({
  id: 'm2',
  role: 'assistant',
  status: 'pending',
  text: null,
  completed_at: null,
});
const reply = message({
  id: 'm2',
  role: 'assistant',
  text: 'Try the viewpoint at Senhora do Monte.',
  places: [
    {
      id: 'p1',
      name: 'Miradouro da Senhora do Monte',
      category: 'viewpoint',
      destination_id: 'd1',
      location: { lat: 38.72, lng: -9.13 },
    },
  ],
  suggestions: ['What about dinner nearby?'],
});

/** Routes GETs: client config (all flags on) and the conversation responses in order. */
function serveConversation(...responses: AssistantConversation[]) {
  const queue = [...responses];
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/client-config') return { feature_flags: { ai_assistant: true } };
    if (path === '/v1/ai/assistant/conversations') return { data: [] };
    return queue.length > 1 ? queue.shift() : queue[0];
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  for (const fn of [mockApi.get, mockApi.post, mockApi.put, mockApi.patch, mockApi.delete]) {
    fn.mockReset();
  }
  mockParams = {};
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await i18n.changeLanguage('en');
});

describe('assistant conversations', () => {
  it('lists conversations and starts one about the chosen destination', async () => {
    mockParams = { destination: 'd1', destinationName: 'Lisbon' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/client-config'
        ? { feature_flags: {} }
        : {
            data: [
              {
                id: 'c0',
                title: 'Rainy day ideas',
                destination: lisbon,
                created_at: '2026-12-20T10:00:00Z',
                updated_at: '2026-12-20T10:00:00Z',
              },
            ],
          },
    );
    mockApi.post.mockResolvedValue(conversation());
    await renderUi(<AssistantScreen />);

    expect(await screen.findByText('Rainy day ideas')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-conversation-c0'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/assistant/[id]',
      params: { id: 'c0' },
    });

    await fireEvent.press(screen.getByText('Ask about Lisbon'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/ai/assistant/conversations', {
        body: { destination_id: 'd1' },
      }),
    );
    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith({
        pathname: '/assistant/[id]',
        params: { id: 'c1' },
      }),
    );
  });

  it('shows the unavailable state when the assistant is off', async () => {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/client-config' ? { feature_flags: {} } : { data: [] },
    );
    mockApi.post.mockRejectedValue(problem(503, 'ai_unavailable'));
    await renderUi(<AssistantScreen />);
    expect(await screen.findByTestId('assistant-empty')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-new'));
    expect(await screen.findByTestId('assistant-unavailable')).toBeTruthy();
  });
});

describe('assistant chat', () => {
  it('sends a question, shows the pending reply, then the answer with place chips', async () => {
    mockParams = { id: 'c1' };
    serveConversation(
      conversation(),
      conversation({ messages: [question, pendingReply] }),
      conversation({ title: 'Where should I watch', messages: [question, reply] }),
    );
    const turn: AssistantTurn = {
      conversation_id: 'c1',
      message: question,
      reply: pendingReply,
      quota: { limit: 10, used: 1, resets_at: '2026-12-23T00:00:00Z' },
    };
    mockApi.post.mockResolvedValueOnce(turn).mockResolvedValueOnce({
      ...turn,
      message: message({ id: 'm3', text: 'What about dinner nearby?' }),
      reply: { ...pendingReply, id: 'm4' },
    });
    await renderUi(<ChatScreen />);

    expect(await screen.findByTestId('assistant-welcome')).toBeTruthy();
    expect(screen.getByTestId('assistant-disclaimer')).toHaveTextContent(
      'AI answers can be wrong. Check hours and prices before you go.',
    );
    expect(screen.getByTestId('assistant-context')).toHaveTextContent('About Lisbon');

    await fireEvent.changeText(
      screen.getByTestId('assistant-input'),
      '  Where should I watch the sunset?  ',
    );
    await fireEvent.press(screen.getByTestId('assistant-send'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/ai/assistant/conversations/c1/messages', {
        body: { text: 'Where should I watch the sunset?' },
        idempotencyKey: 'key-1',
      }),
    );
    expect(await screen.findByTestId('assistant-typing')).toBeTruthy();
    expect(screen.getByTestId('assistant-input').props.value).toBe('');

    // The screen polls while the reply is pending.
    expect(
      await screen.findByText('Try the viewpoint at Senhora do Monte.', {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.queryByTestId('assistant-typing')).toBeNull();
    await fireEvent.press(screen.getByTestId('assistant-place-p1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/places/[id]',
      params: { id: 'p1' },
    });

    await fireEvent.press(screen.getByTestId('assistant-suggestion-0'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenLastCalledWith('/v1/ai/assistant/conversations/c1/messages', {
        body: { text: 'What about dinner nearby?' },
        idempotencyKey: 'key-1',
      }),
    );
  }, 15_000);

  it('shows guide chips that open the guide, with a premium label when locked', async () => {
    mockParams = { id: 'c1' };
    const guide = {
      id: 'g1',
      destination_id: 'd1',
      locale: 'en',
      title: 'Lisbon essentials',
      summary: 'Neighbourhoods, trams and food.',
      tier: 'free' as const,
      entitled: true,
      version: 2,
    };
    const locked = { ...guide, id: 'g2', title: 'Lisbon insider', tier: 'premium' as const };
    serveConversation(
      conversation({
        messages: [question, { ...reply, guides: [guide, { ...locked, entitled: false }] }],
      }),
    );
    await renderUi(<ChatScreen />);

    const chip = await screen.findByTestId('assistant-guide-g1');
    expect(chip).toHaveTextContent('Lisbon essentials');
    expect(chip.props.accessibilityLabel).toBe('Open guide: Lisbon essentials');
    expect(screen.getByTestId('assistant-guide-g2').props.accessibilityLabel).toBe(
      'Premium guide: Lisbon insider. Opens the guide and its unlock options',
    );
    await fireEvent.press(chip);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/guides/[id]',
      params: { id: 'g1' },
    });
    expect(screen.queryByTestId('assistant-guides-m1')).toBeNull(); // not on the traveller's own
  });

  it('shows the quota-reached state with a link to Premium', async () => {
    mockParams = { id: 'c1' };
    serveConversation(conversation({ messages: [question, reply] }));
    mockApi.post.mockRejectedValue(problem(409, 'quota_exceeded'));
    await renderUi(<ChatScreen />);

    await fireEvent.changeText(await screen.findByTestId('assistant-input'), 'One more?');
    await fireEvent.press(screen.getByTestId('assistant-send'));
    expect(await screen.findByTestId('assistant-quota')).toBeTruthy();
    expect(screen.getByText(/today's 10 questions/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('assistant-paywall'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/paywall',
      params: { reason: 'ai.assistant_messages' },
    });
  });

  it('blocks the composer when the day is used up and shows a failed reply', async () => {
    mockParams = { id: 'c1' };
    const failed = message({
      id: 'm2',
      role: 'assistant',
      status: 'failed',
      text: null,
      error: { code: 'ai_output_invalid' },
    });
    serveConversation(
      conversation({
        messages: [question, failed],
        quota: { limit: 10, used: 10, resets_at: '2026-12-23T00:00:00Z' },
      }),
    );
    await renderUi(<ChatScreen />);

    expect(await screen.findByTestId('assistant-failed-m2')).toHaveTextContent(
      "The assistant couldn't answer that. Try asking another way.",
    );
    expect(screen.getByTestId('assistant-quota')).toBeTruthy();
    expect(screen.getByTestId('assistant-send')).toBeDisabled();
  });

  it('explains when the assistant is unavailable', async () => {
    mockParams = { id: 'c1' };
    serveConversation(conversation());
    mockApi.post.mockRejectedValue(problem(503, 'ai_unavailable'));
    await renderUi(<ChatScreen />);

    await fireEvent.changeText(await screen.findByTestId('assistant-input'), 'Hello?');
    await fireEvent.press(screen.getByTestId('assistant-send'));
    expect(await screen.findByTestId('assistant-unavailable')).toHaveTextContent(
      "The travel assistant isn't available right now. Try again later.",
    );
  });

  it('deletes the conversation after confirming', async () => {
    mockParams = { id: 'c1' };
    serveConversation(conversation({ messages: [question, reply] }));
    mockApi.delete.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    await renderUi(<ChatScreen />);

    await fireEvent.press(await screen.findByTestId('assistant-delete'));
    expect(alert).toHaveBeenCalledWith(
      'Delete this conversation?',
      expect.any(String),
      expect.any(Array),
    );
    alert.mockRestore();
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/ai/assistant/conversations/c1'),
    );
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  });
});
