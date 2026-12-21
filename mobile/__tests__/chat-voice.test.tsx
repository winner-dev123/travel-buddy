// req: DM-017
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { act, useState, type ReactElement } from 'react';
import { AccessibilityInfo } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSessionStore } from '@/auth/sessionStore';
import { SilentClipError } from '@/features/media/upload';
import type { Me } from '@/auth/types';
import type { Conversation, Message } from '@/features/messages/api';
import { useOutboxStore } from '@/features/messages/outbox';
import { realtimeHandle } from '@/features/realtime/handle';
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
  newIdempotencyKey: jest.fn(() => 'client-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 'c1' }),
  Stack: { Screen: () => null },
}));

/** A stand-in for expo-audio: one recorder and one player that record what they're asked. */
const mockRecorder = {
  prepareToRecordAsync: jest.fn(async () => undefined),
  record: jest.fn(),
  stop: jest.fn(async () => undefined),
  uri: 'file:///cache/clip.m4a' as string | null,
  isRecording: false,
};
const mockRecorderState: {
  durationMillis: number;
  isRecording: boolean;
  canRecord: boolean;
  metering?: number;
} = { durationMillis: 4200, isRecording: true, canRecord: true };
// A new reading from the recorder, as its poll would deliver one.
let mockPushRecorderState: ((state: typeof mockRecorderState) => void) | null = null;
const mockPlayer = {
  play: jest.fn(),
  pause: jest.fn(),
  seekTo: jest.fn(async () => undefined),
  replace: jest.fn(),
  setPlaybackRate: jest.fn(),
};
const mockPlayerStatus = { playing: false, currentTime: 0, duration: 7.25, didJustFinish: false };
const mockAudio = {
  RecordingPresets: { HIGH_QUALITY: { extension: '.m4a', bitRate: 128000 } },
  useAudioRecorder: jest.fn(() => mockRecorder),
  useAudioRecorderState: () => {
    const [state, setState] = useState(mockRecorderState);
    mockPushRecorderState = setState;
    return state;
  },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => undefined),
  useAudioPlayer: jest.fn(() => mockPlayer),
  useAudioPlayerStatus: () => mockPlayerStatus,
};
let mockAudioAvailable = true;
jest.mock('@/features/messages/voice', () => ({
  ...jest.requireActual('@/features/messages/voice'),
  loadAudio: () => (mockAudioAvailable ? mockAudio : null),
}));
const mockUploadVoiceClip = jest.fn(async (..._args: unknown[]) => 'clip-1');
jest.mock('@/features/media/upload', () => ({
  ...jest.requireActual('@/features/media/upload'),
  uploadVoiceClip: (...args: unknown[]) => mockUploadVoiceClip(...args),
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
const meSummary = { id: 'u9', handle: 'me', display_name: 'Me', avatar: null };

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    kind: 'direct',
    title: null,
    counterpart: bo,
    last_message: null,
    last_seq: 1,
    unread_count: 0,
    read_through_seq: 1,
    delivered_through_seq: 1,
    peer_read_through_seq: 0,
    peer_delivered_through_seq: 0,
    muted_until: null,
    notification_level: 'all',
    can_send: true,
    send_restriction: null,
    created_at: '2026-11-09T09:00:00Z',
    last_message_at: null,
    ...overrides,
  };
}

function message(id: string, seq: number, sender: typeof bo, overrides: Partial<Message> = {}) {
  return {
    id,
    conversation_id: 'c1',
    seq,
    sender,
    kind: 'text',
    body: 'Hi!',
    gift: null,
    attachments: [],
    reply_to: null,
    reactions: [],
    pinned: false,
    moderation_state: 'visible',
    edited_at: null,
    deleted_at: null,
    created_at: '2026-11-09T10:00:00Z',
    ...overrides,
  } satisfies Message as Message;
}

function voice(id: string, seq: number, sender: typeof bo, overrides: Partial<Message> = {}) {
  return message(id, seq, sender, {
    kind: 'voice',
    body: null,
    attachments: [
      {
        id: `clip-${id}`,
        kind: 'audio',
        status: 'ready',
        url: `https://media.example.test/${id}.m4a?sig=1`,
        url_expires_at: '2099-01-01T00:00:00Z',
        duration_ms: 7250,
      },
    ],
    ...overrides,
  });
}

function serve(convo: Conversation, messages: Message[]) {
  mockApi.get.mockImplementation(async (path: string) =>
    path === '/v1/conversations/c1'
      ? convo
      : path === '/v1/conversations/c1/pins'
        ? { data: [] }
        : {
            data: messages,
            page: {
              has_more: false,
              oldest_seq: messages[0]?.seq ?? null,
              newest_seq: messages.at(-1)?.seq ?? null,
            },
          },
  );
}

function testClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
}

async function renderUi(ui: ReactElement, client: QueryClient = testClient()) {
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

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  useSessionStore.getState().setSignedIn(me);
  useOutboxStore.setState({ items: [] });
  useRealtimeStore.setState({ status: 'idle', typing: {} });
  useChatPreferences.setState({ ...DEFAULT_CHAT_PREFERENCES });
  realtimeHandle.current = null;
  mockAudioAvailable = true;
  mockRecorder.uri = 'file:///cache/clip.m4a';
  mockRecorderState.durationMillis = 4200;
  mockPlayerStatus.playing = false;
  mockPlayerStatus.currentTime = 0;
  delete mockRecorderState.metering;
  mockAudio.requestRecordingPermissionsAsync.mockResolvedValue({ granted: true });
  mockApi.put.mockResolvedValue({});
  await i18n.changeLanguage('en');
});

describe('recording a voice message', () => {
  it('records, then uploads the clip and sends it as a voice message', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    mockApi.post.mockImplementation(async (path: string) =>
      path === '/v1/conversations/c1/messages' ? voice('m2', 2, meSummary) : {},
    );
    await renderUi(<Chat />);
    await screen.findByText('Hi!');

    // With nothing typed, the send button is the microphone.
    expect(screen.queryByTestId('chat-send')).toBeNull();
    await fireEvent.press(screen.getByTestId('chat-voice'));
    expect(await screen.findByTestId('voice-recorder')).toBeTruthy();
    await waitFor(() => expect(mockRecorder.record).toHaveBeenCalled());
    expect(mockAudio.requestRecordingPermissionsAsync).toHaveBeenCalled();
    // Mono AAC at 64 kbit/s: about 1.4 MB for the longest clip.
    expect(mockAudio.useAudioRecorder).toHaveBeenCalledWith(
      expect.objectContaining({ numberOfChannels: 1, bitRate: 64000, extension: '.m4a' }),
    );
    expect(screen.getByTestId('voice-timer')).toHaveProp('accessibilityLabel', 'Recording, 0:04');

    await fireEvent.press(screen.getByTestId('voice-send'));
    await waitFor(() => expect(mockRecorder.stop).toHaveBeenCalled());
    await waitFor(() =>
      expect(mockUploadVoiceClip).toHaveBeenCalledWith(mockApi, 'file:///cache/clip.m4a', 4200),
    );
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/conversations/c1/messages', {
        idempotencyKey: 'client-1',
        body: { client_message_id: 'client-1', kind: 'voice', attachment_media_ids: ['clip-1'] },
      }),
    );
    // The bar comes back, and the clip is in the chat.
    expect(await screen.findByTestId('chat-voice')).toBeTruthy();
    expect(await screen.findByTestId('message-voice-m2')).toBeTruthy();
  });

  it('shows the send button again as soon as something is typed', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'On my way');
    expect(screen.getByTestId('chat-send')).toBeEnabled();
    expect(screen.queryByTestId('chat-voice')).toBeNull();
  });

  it('throws a recording away without sending anything', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.press(screen.getByTestId('chat-voice'));
    await waitFor(() => expect(mockRecorder.record).toHaveBeenCalled());
    await fireEvent.press(screen.getByTestId('voice-discard'));
    expect(await screen.findByTestId('chat-voice')).toBeTruthy();
    expect(mockUploadVoiceClip).not.toHaveBeenCalled();
    expect(mockApi.post).not.toHaveBeenCalledWith(
      '/v1/conversations/c1/messages',
      expect.anything(),
    );
  });

  it('explains a refused microphone, and a clip too short to send', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    mockAudio.requestRecordingPermissionsAsync.mockResolvedValueOnce({ granted: false });
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.press(screen.getByTestId('chat-voice'));
    expect(await screen.findByTestId('chat-voice-notice')).toHaveTextContent(
      "To record voice messages, allow Travel Buddy to use the microphone in your phone's settings.",
    );
    expect(mockRecorder.record).not.toHaveBeenCalled();

    mockRecorderState.durationMillis = 300;
    await fireEvent.press(screen.getByTestId('chat-voice'));
    await waitFor(() => expect(mockRecorder.record).toHaveBeenCalled());
    await fireEvent.press(screen.getByTestId('voice-send'));
    expect(await screen.findByTestId('chat-voice-notice')).toHaveTextContent(
      'Too short to send. Tap the microphone and talk.',
    );
    expect(mockUploadVoiceClip).not.toHaveBeenCalled();
  });

  it('says so when the microphone recorded no sound', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    mockUploadVoiceClip.mockRejectedValueOnce(new SilentClipError());
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.press(screen.getByTestId('chat-voice'));
    await waitFor(() => expect(mockRecorder.record).toHaveBeenCalled());
    await fireEvent.press(screen.getByTestId('voice-send'));
    expect(await screen.findByTestId('chat-voice-notice')).toHaveTextContent(
      'No sound was recorded. Check that your microphone works, then try again.',
    );
    // Nothing to retry: the recorder closes, and no "wasn't sent" error is shown.
    expect(screen.getByTestId('chat-voice')).toBeTruthy();
    expect(screen.queryByTestId('chat-voice-failed')).toBeNull();
  });

  it('keeps a clip that failed to send, ready to send again', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    mockUploadVoiceClip.mockRejectedValueOnce(new Error('offline'));
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.press(screen.getByTestId('chat-voice'));
    await waitFor(() => expect(mockRecorder.record).toHaveBeenCalled());
    await fireEvent.press(screen.getByTestId('voice-send'));
    expect(await screen.findByTestId('chat-voice-failed')).toHaveTextContent(
      "Your voice message wasn't sent. Try again.",
    );
    // Stopped by the send, not by the three-minute limit.
    expect(screen.getByText('Recorded: send it or delete it')).toBeTruthy();
    expect(screen.queryByText('3 minutes reached: send it or delete it')).toBeNull();
    expect(screen.getByTestId('voice-timer')).toHaveProp(
      'accessibilityLabel',
      expect.stringContaining('0:04'),
    );

    await fireEvent.press(screen.getByTestId('voice-send'));
    await waitFor(() => expect(mockUploadVoiceClip).toHaveBeenCalledTimes(2));
    expect(mockRecorder.stop).toHaveBeenCalledTimes(1);
  });

  it('shows the microphone level, and warns when it hears nothing at all', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.press(screen.getByTestId('chat-voice'));
    await waitFor(() => expect(mockRecorder.record).toHaveBeenCalled());
    // Until the first reading, the limit.
    expect(screen.getByTestId('voice-hint')).toHaveTextContent('Recording · up to 3:00');

    const reading = (durationMillis: number, metering: number) =>
      act(() => mockPushRecorderState?.({ ...mockRecorderState, durationMillis, metering }));
    await reading(4350, -12);
    expect(screen.getByTestId('voice-meter')).toBeTruthy();

    // Three seconds of exact silence: the microphone isn't delivering sound.
    for (let step = 1; step <= 19; step += 1) await reading(4350 + step * 150, -160);
    expect(screen.queryByTestId('voice-meter')).toBeTruthy();
    await reading(7350, -160);
    expect(screen.getByTestId('voice-hint')).toHaveTextContent('No sound: check your microphone');
    // Any sound clears it.
    await reading(7650, -30);
    expect(screen.getByTestId('voice-meter')).toBeTruthy();

    // Near the limit: the time left.
    await reading(170_000, -30);
    expect(screen.getByTestId('voice-hint')).toHaveTextContent('0:10 left');
  });

  it('clears a voice tip once something is typed', async () => {
    serve(conversation(), [message('m1', 1, bo)]);
    mockAudio.requestRecordingPermissionsAsync.mockResolvedValueOnce({ granted: false });
    await renderUi(<Chat />);
    await screen.findByText('Hi!');
    await fireEvent.press(screen.getByTestId('chat-voice'));
    expect(await screen.findByTestId('chat-voice-notice')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Fine, I will write');
    expect(screen.queryByTestId('chat-voice-notice')).toBeNull();
  });

  it('offers no microphone where the app has no audio module (an older build)', async () => {
    mockAudioAvailable = false;
    serve(conversation(), [voice('m1', 1, bo)]);
    await renderUi(<Chat />);
    expect(await screen.findByText('Update the app to play it.')).toBeTruthy();
    expect(screen.queryByTestId('chat-voice')).toBeNull();
    expect(screen.getByTestId('chat-send')).toBeTruthy();
  });
});

describe('playing a voice message', () => {
  it('shows its length and plays it', async () => {
    serve(conversation(), [voice('m1', 1, bo)]);
    await renderUi(<Chat />);
    const play = await screen.findByTestId('message-voice-m1-play');
    expect(play).toHaveProp('accessibilityLabel', 'Play voice message, 0:07');
    expect(screen.getByTestId('message-voice-m1-time')).toHaveTextContent('0:07');
    expect(mockAudio.useAudioPlayer).toHaveBeenCalledWith(
      'https://media.example.test/m1.m4a?sig=1',
    );
    await fireEvent.press(play);
    expect(mockPlayer.play).toHaveBeenCalled();
    expect(mockPlayer.replace).not.toHaveBeenCalled(); // its link is still good
  });

  it('pauses a voice message that is playing', async () => {
    mockPlayerStatus.playing = true;
    serve(conversation(), [voice('m1', 1, bo)]);
    await renderUi(<Chat />);
    const pause = await screen.findByTestId('message-voice-m1-play');
    expect(pause).toHaveProp('accessibilityLabel', 'Pause voice message');
    await fireEvent.press(pause);
    expect(mockPlayer.pause).toHaveBeenCalled();
  });

  it('keeps its place when paused, and changes speed', async () => {
    mockPlayerStatus.currentTime = 2.1;
    serve(conversation(), [voice('m1', 1, bo)]);
    await renderUi(<Chat />);
    // Paused at 0:02 of 0:07: the bar and the time stay there.
    expect(await screen.findByTestId('message-voice-m1-time')).toHaveTextContent('0:02');
    const speed = screen.getByTestId('message-voice-m1-speed');
    expect(speed).toHaveTextContent('1×');
    await fireEvent.press(speed);
    expect(mockPlayer.setPlaybackRate).toHaveBeenLastCalledWith(1.5);
    expect(screen.getByTestId('message-voice-m1-speed')).toHaveTextContent('1.5×');
    await fireEvent.press(speed);
    await fireEvent.press(speed);
    expect(mockPlayer.setPlaybackRate).toHaveBeenLastCalledWith(1);
  });

  it('jumps to where the bar is tapped', async () => {
    serve(conversation(), [voice('m1', 1, bo)]);
    await renderUi(<Chat />);
    const bar = await screen.findByTestId('message-voice-m1-seek');
    // No speed control before it has started.
    expect(screen.queryByTestId('message-voice-m1-speed')).toBeNull();
    await fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 200, height: 24 } } });
    await fireEvent.press(bar, { nativeEvent: { locationX: 100 } });
    // Halfway through a 7.25 s clip.
    expect(mockPlayer.seekTo).toHaveBeenCalledWith(3.625);
  });

  it('says a clip is still being checked', async () => {
    serve(conversation(), [
      voice('m1', 1, bo, {
        attachments: [{ id: 'clip-1', kind: 'audio', status: 'processing', url: null }],
      }),
    ]);
    await renderUi(<Chat />);
    expect(await screen.findByText('Being checked…')).toBeTruthy();
    expect(screen.queryByTestId('message-voice-m1-play')).toBeNull();
  });

  it('quotes a voice message in a reply', async () => {
    serve(conversation(), [
      voice('m1', 1, bo),
      message('m2', 2, meSummary, {
        body: 'Lovely!',
        reply_to: {
          id: 'm1',
          seq: 1,
          sender_id: 'u2',
          kind: 'voice',
          snippet: null,
          deleted: false,
          created_at: '2026-11-09T10:00:00Z',
        },
      }),
    ]);
    await renderUi(<Chat />);
    expect(await screen.findByTestId('reply-quote-m2')).toHaveTextContent('↩ 🎤 Voice message');
  });
});
