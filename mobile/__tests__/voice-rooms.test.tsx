// req: VOICE-001, VOICE-002, VOICE-003
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { NativeModules } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { notificationRoute } from '@/features/push/push';
import { applyFrame } from '@/features/realtime/apply';
import type { VoiceRoom, VoiceRoomJoin } from '@/features/voice/api';
import { resetVoiceEngine } from '@/features/voice/connection';
import { VoiceRoomsSection } from '@/features/voice/VoiceRoomsSection';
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
  localParticipant = { setMicrophoneEnabled: jest.fn(async () => undefined) };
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
    ParticipantConnected: 'participantConnected',
    ParticipantDisconnected: 'participantDisconnected',
    ActiveSpeakersChanged: 'activeSpeakersChanged',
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
    participants: [{ user: ana, joined_at: '2026-12-19T12:00:00Z' }],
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

beforeEach(async () => {
  jest.clearAllMocks();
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
    expect(screen.getByText('1 person in the room')).toBeTruthy();
    expect(mockApi.get).toHaveBeenCalledWith('/v1/groups/g1/voice-rooms');
    await fireEvent.press(screen.getByTestId('voice-room-r1'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/voice/[id]',
      params: { id: 'r1', join: '1' },
    });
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
          { user: ana, joined_at: 'x' },
          { user: mine, joined_at: 'y' },
        ],
      }),
    });
    // Loaded again once connected, the room lists this member too.
    mockApi.get.mockResolvedValueOnce(room()).mockResolvedValue(joined.room);
    mockApi.post.mockResolvedValue(joined);
    await renderUi(<VoiceRoomScreen />);

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/v1/voice-rooms/r1/join'));
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    const lk = mockLiveKit.rooms[0]!;
    await waitFor(() =>
      expect(lk.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true),
    );
    expect(mockLiveKit.registerGlobals).toHaveBeenCalledTimes(1);
    expect(mockLiveKit.startAudioSession).toHaveBeenCalled();
    expect(lk.connect).toHaveBeenCalledWith('wss://voice.example.test', 'lk-token');
    expect(screen.getByText('Dinner plans')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();

    await lk.emit('activeSpeakersChanged', [{ identity: 'u1' }]);
    expect(await screen.findByLabelText('Ana, speaking')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('voice-mute'));
    expect(lk.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(await screen.findByTestId('voice-me-muted')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('voice-leave'));
    expect(mockRouter.back).toHaveBeenCalled();
    await waitFor(() => expect(lk.disconnect).toHaveBeenCalled());
  });

  it('reloads who is in the room when someone comes or goes', async () => {
    mockParams = { id: 'r1', join: '1' };
    mockApi.get.mockResolvedValue(room());
    mockApi.post.mockResolvedValue(ticket());
    await renderUi(<VoiceRoomScreen />);
    await waitFor(() => expect(mockLiveKit.rooms).toHaveLength(1));
    const lk = mockLiveKit.rooms[0]!;
    // Once connected, the room is loaded again (the server checks the list against LiveKit).
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(2));

    mockApi.get.mockResolvedValue(
      room({
        participants: [
          { user: ana, joined_at: 'x' },
          { user: mine, joined_at: 'y' },
        ],
      }),
    );
    await lk.emit('participantConnected', { identity: 'u9' });
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('You')).toBeTruthy();
    await lk.emit('participantDisconnected', { identity: 'u1' });
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(4));
    expect(mockApi.get).toHaveBeenLastCalledWith('/v1/voice-rooms/r1');
  });

  it('lets restricted members listen without a microphone', async () => {
    mockParams = { id: 'r1', join: '1' };
    mockApi.get.mockResolvedValue(room());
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
    mockApi.get.mockResolvedValue(room());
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
    mockApi.get.mockResolvedValue(room({ can_end: true }));
    mockApi.post.mockResolvedValue(
      room({ status: 'ended', ended_at: '2026-12-19T12:30:00Z', participants: [] }),
    );
    await renderUi(<VoiceRoomScreen />);

    expect(await screen.findByTestId('voice-join')).toBeTruthy(); // not joined without asking
    await fireEvent.press(screen.getByTestId('voice-end'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/v1/voice-rooms/r1/end'));
    expect(await screen.findByTestId('voice-room-ended')).toBeTruthy();
    expect(screen.queryByTestId('voice-join')).toBeNull();
  });

  it('shows a friendly message when the room filled up', async () => {
    mockParams = { id: 'r1' };
    mockApi.get.mockResolvedValue(room());
    mockApi.post.mockRejectedValue(
      new ApiProblem({ type: 'x', status: 409, code: 'voice_room_limit', title: 'Conflict' }, 'r'),
    );
    await renderUi(<VoiceRoomScreen />);
    await fireEvent.press(await screen.findByTestId('voice-join'));
    expect(await screen.findByText('This voice room is full.')).toBeTruthy();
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
