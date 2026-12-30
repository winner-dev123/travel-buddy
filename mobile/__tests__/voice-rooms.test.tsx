// req: VOICE-001, VOICE-002, VOICE-003, VOICE-007, VOICE-008, VOICE-009
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { AccessibilityInfo, Alert, NativeModules } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Message } from '@/features/messages/api';
import { useOutboxStore } from '@/features/messages/outbox';
import { notificationRoute } from '@/features/push/push';
import { applyFrame } from '@/features/realtime/apply';
import { useRealtimeStore } from '@/features/realtime/store';
import type { VoiceRoom, VoiceRoomJoin } from '@/features/voice/api';
import { resetVoiceEngine } from '@/features/voice/connection';
import { ROOMS_POLL_MS, VoiceRoomsSection } from '@/features/voice/VoiceRoomsSection';
import { i18n } from '@/i18n';

import VoiceRoomScreen from '../app/voice/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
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

/** A stand-in for LiveKit's Room: records calls and lets a test fire room events. */
const mockLiveKit = {
  rooms: [] as MockRoom[],
  registerGlobals: jest.fn(),
  startAudioSession: jest.fn(async () => undefined),
  stopAudioSession: jest.fn(async () => undefined),
};
class MockRoom {
  handlers = new Map<string, (...args: unknown[]) => void>();
  connect = jest.fn(async () => undefined);
  disconnect = jest.fn(async () => undefined);
  localParticipant = {
    setMicrophoneEnabled: jest.fn(async () => undefined),
    permissions: { canPublish: true },
  };
  remoteParticipants = new Map<string, { identity: string; isMicrophoneEnabled: boolean }>();
  constructor() {
    mockLiveKit.rooms.push(this);
  }
  on(event: string, handler: (...args: unknown[]) => void) {
    this.handlers.set(event, handler);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.(...args);
  }
}
jest.mock('livekit-client', () => ({
  Room: jest.fn().mockImplementation(() => new MockRoom()),
  RoomEvent: {
    ParticipantPermissionsChanged: 'participantPermissionsChanged',
    ParticipantConnected: 'participantConnected',
    ParticipantDisconnected: 'participantDisconnected',
    ActiveSpeakersChanged: 'activeSpeakersChanged',
    TrackPublished: 'trackPublished',
    TrackUnpublished: 'trackUnpublished',
    TrackMuted: 'trackMuted',
    TrackUnmuted: 'trackUnmuted',
    Reconnecting: 'reconnecting',
    Reconnected: 'reconnected',
    Disconnected: 'disconnected',
  },
}));
jest.mock('@livekit/react-native', () => ({
  registerGlobals: () => mockLiveKit.registerGlobals(),
  AudioSession: {
    startAudioSession: () => mockLiveKit.startAudioSession(),
    stopAudioSession: () => mockLiveKit.stopAudioSession(),
  },
}));

async function renderUi(ui: ReactElement, client = queryClient()) {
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

function queryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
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
  entitlements: { plan: 'free', features: {} },
};
const ana = { id: 'u1', handle: 'ana', display_name: 'Ana', avatar: null };
const mine = { id: 'u9', handle: 'me', display_name: 'Me', avatar: null };

function room(overrides: Partial<VoiceRoom> = {}): VoiceRoom {
  return {
    id: 'r1',
    group_id: 'g1',
    title: 'Dinner plans',
    status: 'live',
    created_by: ana,
    created_at: '2026-12-19T12:00:00Z',
    ended_at: null,
    participants: [{ user: ana, joined_at: '2026-12-19T12:00:00Z', seated: true }],
    seats: 8,
    max_participants: 25,
    can_end: false,
    ...overrides,
  };
}

function ticket(overrides: Partial<VoiceRoomJoin> = {}): VoiceRoomJoin {
  return {
    room: room(),
    server_url: 'wss://voice.example.test',
    token: 'lk-token',
    can_speak: true,
    expires_at: '2026-12-19T12:10:00Z',
    ...overrides,
  };
}

/** The room screen loads the room, and for its chat the group and its conversation. */
let mockMessages: Message[] = [];
let mockCanSend = true;
function serve(roomFor: (load: number) => VoiceRoom) {
  let loads = 0;
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/voice-rooms/r1') return roomFor(++loads);
    if (path === '/v1/groups/g1') return { id: 'g1', conversation_id: 'c1' };
    if (path === '/v1/conversations/c1') {
      return {
        id: 'c1',
        kind: 'group',
        can_send: mockCanSend,
        send_restriction: mockCanSend ? null : 'member_restricted',
      };
    }
    if (path === '/v1/conversations/c1/messages') {
      return { data: mockMessages, page: { has_more: false, oldest_seq: null, newest_seq: null } };
    }
    throw new Error(`unexpected GET ${path}`);
  });
}
const roomLoads = () =>
  mockApi.get.mock.calls.filter(([path]) => path === '/v1/voice-rooms/r1').length;

function message(id: string, sender: typeof ana, body: string): Message {
  return {
    id,
    conversation_id: 'c1',
    seq: Number(id.replace(/\D/g, '')) || 1,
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
    created_at: '2026-12-19T12:01:00Z',
  } as unknown as Message;
}

function seatedRoom(seated: (typeof ana)[], waiting: (typeof ana)[] = []): VoiceRoom {
  return room({
    participants: [
      ...seated.map((user) => ({ user, joined_at: 'x', seated: true })),
      ...waiting.map((user) => ({ user, joined_at: 'y', seated: false })),
    ],
  });
}
const people = Array.from({ length: 9 }, (_, i) => ({
  id: `p${i + 1}`,
  handle: `p${i + 1}`,
  display_name: `Person ${i + 1}`,
  avatar: null,
}));

beforeEach(async () => {
  jest.clearAllMocks();
  mockMessages = [];
  mockCanSend = true;
  useOutboxStore.getState().replace([]);
  mockLiveKit.rooms = [];
  mockParams = {};
  resetVoiceEngine();
  // A build with LiveKit's native modules (development or store build).
  NativeModules.LKRNWebRTCModule = {};
  NativeModules.LivekitReactNativeModule = {};
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

describe('voice rooms on the group screen', () => {
  it('lists live rooms with who is in them and opens one to join', async () => {
    mockApi.get.mockResolvedValue({ items: [room()] });
    await renderUi(<VoiceRoomsSection groupId="g1" canStart />);

    expect(await screen.findByText('Dinner plans')).toBeTruthy();
    expect(screen.getByTestId('voice-room-count-r1')).toHaveTextContent('1');
    expect(mockApi.get).toHaveBeenCalledWith('/v1/groups/g1/voice-rooms');
    await fireEvent.press(screen.getByTestId('voice-room-r1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/voice/[id]',
      params: { id: 'r1', join: '1' },
    });
  });

  it('shows a room another member started without realtime', async () => {
    jest.useFakeTimers();
    try {
      useRealtimeStore.getState().setStatus('waiting');
      let items: VoiceRoom[] = [];
      mockApi.get.mockImplementation(async () => ({ items }));
      await renderUi(<VoiceRoomsSection groupId="g1" canStart />);
      expect(await screen.findByTestId('voice-rooms-empty')).toBeTruthy();
      items = [room()]; // started on another phone
      await act(async () => {
        jest.advanceTimersByTime(ROOMS_POLL_MS);
      });
      expect(await screen.findByText('Dinner plans')).toBeTruthy();
    } finally {
      useRealtimeStore.getState().setStatus('idle');
      jest.useRealTimers();
    }
  });

  it('keeps the rooms on screen when a background refresh fails', async () => {
    jest.useFakeTimers();
    try {
      useRealtimeStore.getState().setStatus('waiting');
      let fail = false;
      mockApi.get.mockImplementation(async () => {
        if (fail) throw new Error('network');
        return { items: [room()] };
      });
      await renderUi(<VoiceRoomsSection groupId="g1" canStart />);
      expect(await screen.findByText('Dinner plans')).toBeTruthy();
      expect(screen.getByTestId('voice-waveform', { includeHiddenElements: true })).toBeTruthy();
      fail = true; // the next poll fails
      await act(async () => {
        jest.advanceTimersByTime(ROOMS_POLL_MS);
      });
      await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(2));
      expect(screen.getByText('Dinner plans')).toBeTruthy();
      expect(screen.queryByTestId('voice-rooms-error')).toBeNull();
      expect(screen.queryByText("We couldn't load the voice rooms.")).toBeNull();
    } finally {
      useRealtimeStore.getState().setStatus('idle');
      jest.useRealTimers();
    }
  });

  it('says the rooms could not load only when nothing loaded', async () => {
    mockApi.get.mockRejectedValue(new Error('network'));
    await renderUi(<VoiceRoomsSection groupId="g1" canStart />);
    expect(await screen.findByTestId('voice-rooms-error')).toHaveTextContent(
      "We couldn't load the voice rooms.",
    );
  });

  it('starts a room with a title and goes straight in', async () => {
    mockApi.get.mockResolvedValue({ items: [] });
    mockApi.post.mockResolvedValue(room({ id: 'r2', title: 'Sunset', participants: [] }));
    await renderUi(<VoiceRoomsSection groupId="g1" canStart />);

    expect(await screen.findByTestId('voice-rooms-empty')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('voice-start'));
    await fireEvent.changeText(screen.getByTestId('voice-start-title'), '  Sunset ');
    await fireEvent.press(screen.getByTestId('voice-start-go'));

    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/voice-rooms', {
        body: { title: 'Sunset' },
      }),
    );
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/voice/[id]',
      params: { id: 'r2', join: '1' },
    });
  });

  it('explains the three-room limit, and hides "start" from restricted members', async () => {
    mockApi.get.mockResolvedValue({ items: [] });
    mockApi.post.mockRejectedValue(
      new ApiProblem({ type: 'x', status: 409, code: 'voice_room_limit', title: 'Conflict' }, 'r'),
    );
    const view = await renderUi(<VoiceRoomsSection groupId="g1" canStart />);
    await fireEvent.press(await screen.findByTestId('voice-start'));
    await fireEvent.changeText(screen.getByTestId('voice-start-title'), 'One more');
    await fireEvent.press(screen.getByTestId('voice-start-go'));
    expect(await screen.findByText(/already has three live rooms/)).toBeTruthy();
    await view.unmount();

    await renderUi(<VoiceRoomsSection groupId="g1" canStart={false} />);
    expect(await screen.findByTestId('voice-rooms-empty')).toBeTruthy();
    expect(screen.queryByTestId('voice-start')).toBeNull();
  });
});

describe('the voice room screen', () => {
  it('joins, shows who is talking, mutes, and hangs up on leave', async () => {
    mockParams = { id: 'r1', join: '1' };
    const joined = ticket({
      room: room({
        participants: [
          { user: ana, joined_at: 'x', seated: true },
          { user: mine, joined_at: 'y', seated: true },
        ],
      }),
    });
    // Loaded again once connected, the room lists this member too.
    serve((load) => (load === 1 ? room() : joined.room));
    mockApi.post.mockResolvedValue(joined);
    await renderUi(<VoiceRoomScreen />);

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/v1/voice-rooms/r1/join'));
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    const lk = mockLiveKit.rooms[0]!;
    await waitFor(() => expect(lk.connect).toHaveBeenCalled());
    expect(mockLiveKit.registerGlobals).toHaveBeenCalledTimes(1);
    expect(mockLiveKit.startAudioSession).toHaveBeenCalled();
    expect(lk.connect).toHaveBeenCalledWith('wss://voice.example.test', 'lk-token');
    expect(await screen.findByText('Dinner plans')).toBeTruthy();
    expect(await screen.findByText('You')).toBeTruthy();

    // A seat starts muted: the microphone stays off until the member taps it.
    expect(await screen.findByTestId('voice-me-muted')).toBeTruthy();
    expect(screen.getByLabelText('Unmute')).toBeTruthy();
    expect(lk.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();

    await lk.emit('activeSpeakersChanged', [{ identity: 'u1' }]);
    expect(await screen.findByLabelText('Ana, speaking')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('voice-mute'));
    expect(lk.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(screen.queryByTestId('voice-me-muted')).toBeNull());
    await fireEvent.press(screen.getByTestId('voice-mute'));
    expect(lk.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(await screen.findByTestId('voice-me-muted')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('voice-leave'));
    expect(mockRouter.back).toHaveBeenCalled();
    await waitFor(() => expect(lk.disconnect).toHaveBeenCalled());
  });

  it("shows a mic-off badge on other people's seats until they unmute", async () => {
    mockParams = { id: 'r1', join: '1' };
    const joined = ticket({
      room: room({
        participants: [
          { user: ana, joined_at: 'x', seated: true },
          { user: mine, joined_at: 'y', seated: true },
        ],
      }),
    });
    serve((load) => (load === 1 ? room() : joined.room));
    mockApi.post.mockResolvedValue(joined);
    await renderUi(<VoiceRoomScreen />);
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    const lk = mockLiveKit.rooms[0]!;
    const anaPhone = { identity: 'u1', isMicrophoneEnabled: false };
    lk.remoteParticipants.set('u1', anaPhone);

    await lk.emit('participantConnected', anaPhone);
    expect(await screen.findByLabelText('Ana, microphone off')).toBeTruthy();
    expect(screen.getByTestId('voice-muted-u1')).toBeTruthy();

    anaPhone.isMicrophoneEnabled = true;
    await lk.emit('trackUnmuted', {}, anaPhone);
    await waitFor(() => expect(screen.queryByTestId('voice-muted-u1')).toBeNull());
    anaPhone.isMicrophoneEnabled = false;
    await lk.emit('trackMuted', {}, anaPhone);
    expect(await screen.findByTestId('voice-muted-u1')).toBeTruthy();
  });

  it('reloads who is in the room when someone comes or goes', async () => {
    mockParams = { id: 'r1', join: '1' };
    let current = room();
    serve(() => current);
    mockApi.post.mockResolvedValue(ticket());
    await renderUi(<VoiceRoomScreen />);
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    const lk = mockLiveKit.rooms[0]!;
    // Once connected, the room is loaded again (the server checks the list against LiveKit).
    await waitFor(() => expect(roomLoads()).toBe(2));

    current = room({
      participants: [
        { user: ana, joined_at: 'x', seated: true },
        { user: mine, joined_at: 'y', seated: true },
      ],
    });
    await lk.emit('participantConnected', { identity: 'u9' });
    await waitFor(() => expect(roomLoads()).toBe(3));
    expect(await screen.findByText('You')).toBeTruthy();
    await lk.emit('participantDisconnected', { identity: 'u1' });
    await waitFor(() => expect(roomLoads()).toBe(4));
  });

  it('lets restricted members listen without a microphone', async () => {
    mockParams = { id: 'r1', join: '1' };
    serve(() => room());
    mockApi.post.mockResolvedValue(ticket({ can_speak: false }));
    await renderUi(<VoiceRoomScreen />);

    expect(await screen.findByTestId('voice-listen-only')).toBeTruthy();
    await waitFor(() => expect(mockLiveKit.rooms[0]?.connect).toHaveBeenCalled());
    expect(mockLiveKit.rooms[0]!.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(screen.queryByTestId('voice-mute')).toBeNull();
  });

  it('says voice needs the full app where LiveKit is missing (Expo Go)', async () => {
    delete NativeModules.LKRNWebRTCModule; // Expo Go: loading the package would throw
    mockParams = { id: 'r1', join: '1' };
    serve(() => room());
    mockApi.post.mockResolvedValue(ticket());
    await renderUi(<VoiceRoomScreen />);

    expect(await screen.findByTestId('voice-needs-build')).toBeTruthy();
    expect(mockLiveKit.rooms).toHaveLength(0);
    expect(mockLiveKit.registerGlobals).not.toHaveBeenCalled();
    expect(mockApi.post).not.toHaveBeenCalled(); // no token for a phone that can't use it
    expect(screen.queryByTestId('voice-join')).toBeNull();
  });

  it('lets the host end the room for everyone', async () => {
    mockParams = { id: 'r1' };
    serve(() => room({ can_end: true }));
    mockApi.post.mockResolvedValue(
      room({ status: 'ended', ended_at: '2026-12-19T12:30:00Z', participants: [] }),
    );
    await renderUi(<VoiceRoomScreen />);

    expect(await screen.findByTestId('voice-join')).toBeTruthy(); // not joined without asking
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await fireEvent.press(screen.getByTestId('voice-end'));
    // Asks first: nothing ends until it is confirmed.
    expect(alert).toHaveBeenCalledWith('End the room for everyone?', expect.any(String), [
      expect.objectContaining({ style: 'cancel' }),
      expect.objectContaining({ text: 'End room', style: 'destructive' }),
    ]);
    expect(mockApi.post).not.toHaveBeenCalledWith('/v1/voice-rooms/r1/end');
    await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
    alert.mockRestore();
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/v1/voice-rooms/r1/end'));
    expect(await screen.findByTestId('voice-room-ended')).toBeTruthy();
    expect(screen.queryByTestId('voice-join')).toBeNull();
  });

  it('shows a friendly message when the room filled up', async () => {
    mockParams = { id: 'r1' };
    serve(() => room());
    mockApi.post.mockRejectedValue(
      new ApiProblem({ type: 'x', status: 409, code: 'voice_room_limit', title: 'Conflict' }, 'r'),
    );
    await renderUi(<VoiceRoomScreen />);
    await fireEvent.press(await screen.findByTestId('voice-join'));
    expect(await screen.findByText('This voice room is full.')).toBeTruthy();
  });
});

describe('seats, the waiting queue and the room chat', () => {
  it('shows eight seats in two rows of four, then the queue as small icons', async () => {
    mockParams = { id: 'r1' };
    serve(() => seatedRoom([ana, people[0]!, people[1]!], [people[2]!, people[3]!]));
    await renderUi(<VoiceRoomScreen />);

    expect(await screen.findByTestId('voice-person-u1')).toBeTruthy();
    expect(screen.getByTestId('voice-person-p1')).toBeTruthy();
    expect(screen.getByTestId('voice-person-p2')).toBeTruthy();
    for (const free of [4, 5, 6, 7, 8])
      expect(screen.getByTestId(`voice-seat-${free}`)).toBeTruthy();
    expect(screen.getByLabelText('Seat 4, free')).toBeTruthy();
    expect(screen.getByTestId('voice-queue')).toBeTruthy();
    expect(screen.getByTestId('voice-waiting-p3')).toBeTruthy();
    expect(screen.getByTestId('voice-waiting-p4')).toBeTruthy();
    expect(screen.queryByTestId('voice-person-p3')).toBeNull(); // waiting: no seat
    expect(screen.getByTestId('voice-seats-taken')).toHaveTextContent('3/8 on the mic · 2 waiting');
  });

  it('opens the profile of anyone in the room: on a seat, in the queue, or my own', async () => {
    mockParams = { id: 'r1' };
    serve(() => seatedRoom([ana, mine], [people[2]!]));
    await renderUi(<VoiceRoomScreen />);

    await fireEvent.press(await screen.findByTestId('voice-person-u1'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/user/[id]',
      params: { id: 'u1' },
    });
    expect(screen.getByTestId('voice-person-u1')).toHaveProp(
      'accessibilityHint',
      'Opens their profile',
    );

    await fireEvent.press(screen.getByTestId('voice-person-u9'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/user/[id]',
      params: { id: 'u9' },
    });

    await fireEvent.press(screen.getByTestId('voice-waiting-p3'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/user/[id]',
      params: { id: 'p3' },
    });
  });

  it('puts a ninth person in the queue, then gives them the microphone when a seat frees up', async () => {
    mockParams = { id: 'r1', join: '1' };
    const full = seatedRoom(people.slice(0, 8), [mine]);
    serve(() => full);
    mockApi.post.mockResolvedValue(ticket({ room: full, can_speak: false }));
    await renderUi(<VoiceRoomScreen />);

    await waitFor(() => expect(mockLiveKit.rooms[0]?.connect).toHaveBeenCalled());
    const lk = mockLiveKit.rooms[0]!;
    expect(await screen.findByTestId('voice-my-place')).toHaveTextContent(
      "You're number 1 in the queue. You can listen now, and you'll get the microphone when a seat frees up.",
    );
    expect(screen.queryByTestId('voice-listen-only')).toBeNull(); // waiting, not restricted
    expect(screen.queryByTestId('voice-mute')).toBeNull();
    expect(lk.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();

    // A seat frees up: the server gives this phone the microphone.
    lk.localParticipant.permissions = { canPublish: true };
    await lk.emit('participantPermissionsChanged', { canPublish: false }, lk.localParticipant);
    expect(await screen.findByTestId('voice-mute')).toBeTruthy();
    // Moved up muted: the microphone goes on only when they tap it.
    expect(screen.getByLabelText('Unmute')).toBeTruthy();
    expect(lk.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();

    // The same permission sent again changes nothing and doesn't reload the room.
    const loads = roomLoads();
    await lk.emit('participantPermissionsChanged', { canPublish: true }, lk.localParticipant);
    expect(roomLoads()).toBe(loads);
  });

  it('animates a ring around whoever is talking, and keeps it still for reduced motion', async () => {
    mockParams = { id: 'r1', join: '1' };
    serve(() => room());
    mockApi.post.mockResolvedValue(ticket());
    const view = await renderUi(<VoiceRoomScreen />);
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    const lk = mockLiveKit.rooms[0]!;
    expect(screen.queryByTestId('voice-speaking-ring')).toBeNull();
    await lk.emit('activeSpeakersChanged', [{ identity: 'u1' }]);
    expect(await screen.findByTestId('voice-speaking-ring')).toBeTruthy();
    expect(screen.getByTestId('voice-speaking-pulse')).toBeTruthy();
    expect(screen.getByLabelText('Ana, speaking')).toBeTruthy();
    await view.unmount();

    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    mockLiveKit.rooms = [];
    await renderUi(<VoiceRoomScreen />);
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    await mockLiveKit.rooms[0]!.emit('activeSpeakersChanged', [{ identity: 'u1' }]);
    expect(await screen.findByTestId('voice-speaking-ring')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('voice-speaking-pulse')).toBeNull());
  });

  it("shows the group's chat with the room rules, and sends to it", async () => {
    mockParams = { id: 'r1' };
    mockMessages = [message('m1', ana, 'Who is coming to the fado night?')];
    serve(() => room());
    mockApi.post.mockResolvedValue(message('m2', mine, 'Me!'));
    await renderUi(<VoiceRoomScreen />);

    expect(await screen.findByText('Ana: Who is coming to the fado night?')).toBeTruthy();
    expect(screen.getByTestId('voice-chat-rules')).toBeTruthy();
    // The writer's picture opens their profile.
    await fireEvent.press(screen.getByTestId('voice-chat-avatar-m1'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/user/[id]',
      params: { id: 'u1' },
    });
    await fireEvent.changeText(screen.getByTestId('voice-chat-input'), '  Me!  ');
    await fireEvent.press(screen.getByTestId('voice-chat-send'));
    await waitFor(() =>
      expect(
        mockApi.post.mock.calls.some(([path]) => path === '/v1/conversations/c1/messages'),
      ).toBe(true),
    );
    const sent = mockApi.post.mock.calls.find(([path]) => path === '/v1/conversations/c1/messages');
    expect(JSON.stringify(sent)).toContain('"Me!"');
  });

  it('shows a voice message from the group chat with its player', async () => {
    mockParams = { id: 'r1' };
    mockMessages = [
      {
        ...message('m3', ana, ''),
        kind: 'voice',
        body: null,
        attachments: [
          { id: 'clip-3', kind: 'audio', status: 'processing', url: null, duration_ms: 5000 },
        ],
      } as unknown as Message,
    ];
    serve(() => room());
    await renderUi(<VoiceRoomScreen />);
    expect(await screen.findByTestId('voice-chat-clip-m3')).toBeTruthy();
    expect(screen.getByText('Voice message · 0:05')).toBeTruthy();
  });

  it('lets members who may not write read the chat only', async () => {
    mockParams = { id: 'r1' };
    mockCanSend = false;
    serve(() => room());
    await renderUi(<VoiceRoomScreen />);
    expect(await screen.findByTestId('voice-chat-readonly')).toBeTruthy();
    expect(screen.queryByTestId('voice-chat-input')).toBeNull();
  });
});

describe('voice room updates', () => {
  it('refetches the group list and the room on voice_room.updated', () => {
    const client = queryClient();
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    applyFrame(
      { v: 1, id: 'f1', type: 'voice_room.updated', data: { group_id: 'g1', room_id: 'r1' } },
      { queryClient: client, me: 'u9' },
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['voice', 'group', 'g1'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['voice', 'room', 'r1'] });
  });

  it('opens the room from a "voice room started" notification', () => {
    expect(notificationRoute('voice_room', 'r1')).toEqual({
      pathname: '/voice/[id]',
      params: { id: 'r1' },
    });
  });
});
