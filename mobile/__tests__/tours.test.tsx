// req: GUIDE-005, OFF-002
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { act, type ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem } from '@/api';
import type { AudioTour, AudioTourStop, AudioTourSummary } from '@/features/tours/api';
import { i18n } from '@/i18n';

import TourScreen from '../app/tours/[id]';
import ToursScreen from '../app/tours/index';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
  // Focus = mounted, blur = unmounted, as in a stack where this screen is on top.
  useFocusEffect: (effect: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
}));

/** expo-audio stand-in: one player that records what it's asked. */
const mockPlayer = {
  play: jest.fn(),
  pause: jest.fn(),
  seekTo: jest.fn(async () => undefined),
  replace: jest.fn(),
  setActiveForLockScreen: jest.fn(),
  clearLockScreenControls: jest.fn(),
};
const mockPlayerStatus = { playing: false, currentTime: 0, duration: 120, didJustFinish: false };
const mockAudio = {
  setAudioModeAsync: jest.fn(async () => undefined),
  useAudioPlayer: jest.fn(() => mockPlayer),
  useAudioPlayerStatus: () => mockPlayerStatus,
};
let mockAudioAvailable = true;
jest.mock('@/features/messages/voice', () => ({
  ...jest.requireActual('@/features/messages/voice'),
  loadAudio: () => (mockAudioAvailable ? mockAudio : null),
}));

/** expo-location stand-in: the latest watch's callback, to deliver positions by hand. */
type Position = { coords: { latitude: number; longitude: number; accuracy: number | null } };
let mockOnPosition: ((position: Position) => void) | null = null;
const mockRemove = jest.fn();
const mockRequestPermission = jest.fn(async () => ({ status: 'granted' }));
const mockWatch = jest.fn(async (_options: unknown, callback: (position: Position) => void) => {
  mockOnPosition = callback;
  return { remove: mockRemove };
});
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: () => mockRequestPermission(),
  watchPositionAsync: (options: unknown, callback: (position: Position) => void) =>
    mockWatch(options, callback),
}));

/** The device's downloads: tests set what is downloaded. */
let mockOfflineTour: AudioTour | null = null;
let mockDownloads: { kind: string; destination_id: string; package_id: string }[] = [];
let mockDownloadedTours: { id: string; title: string }[] = [];
jest.mock('@/features/offline/store', () => ({
  ...jest.requireActual('@/features/offline/store'),
  offlineTour: async () => mockOfflineTour,
  listDownloads: async () => mockDownloads,
  downloadedTours: async () => mockDownloadedTours,
}));

const FAR_FUTURE = '2099-01-01T00:00:00Z';
const ORIGIN = { lat: 38.7075, lng: -9.1364 };

function stop(n: number, overrides: Partial<AudioTourStop> = {}): AudioTourStop {
  return {
    id: `s${n}`,
    sort_order: n,
    place: {
      id: `p${n}`,
      name: `Place ${n}`,
      category: 'landmark',
      location: { lat: ORIGIN.lat + (n - 1) * 0.005, lng: ORIGIN.lng },
    } as unknown as AudioTourStop['place'],
    title: `Stop ${n}`,
    audio: {
      id: `m${n}`,
      kind: 'audio',
      status: 'ready',
      url: `https://media.test/s${n}.mp3`,
      url_expires_at: FAR_FUTURE,
      duration_ms: 90_000,
      attribution: { text: 'Narrated by Ana Lima', license: 'CC BY 4.0', url: null },
    } as AudioTourStop['audio'],
    transcript: `Script of stop ${n}.`,
    trigger_radius_m: 40,
    duration_s: 90,
    ...overrides,
  };
}

function tourWith(stops: AudioTourStop[], overrides: Partial<AudioTour> = {}): AudioTour {
  return {
    id: 't1',
    destination: { id: 'd-lisbon', name: 'Lisbon' } as AudioTour['destination'],
    locale: 'en',
    title: 'Alfama by ear',
    description: 'A walk through the old quarter.',
    tier: 'free',
    version: 1,
    total_duration_s: 270,
    stops,
    content_license: 'travelbuddy-editorial',
    ...overrides,
  };
}
const TOUR = tourWith([stop(1), stop(2), stop(3)]);

const summary = (overrides: Partial<AudioTourSummary> = {}): AudioTourSummary => ({
  id: 't1',
  destination_id: 'd-lisbon',
  locale: 'en',
  title: 'Alfama by ear',
  description: 'A walk through the old quarter.',
  tier: 'free',
  entitled: true,
  total_duration_s: 2700,
  stop_count: 6,
  version: 1,
  ...overrides,
});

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

async function arriveAt(point: { lat: number; lng: number }, accuracy = 10) {
  await act(async () => {
    mockOnPosition?.({ coords: { latitude: point.lat, longitude: point.lng, accuracy } });
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockApi.get.mockReset();
  mockParams = {};
  mockAudioAvailable = true;
  mockPlayerStatus.playing = false;
  mockOnPosition = null;
  mockRequestPermission.mockImplementation(async () => ({ status: 'granted' }));
  mockOfflineTour = null;
  mockDownloads = [];
  mockDownloadedTours = [];
  await i18n.changeLanguage('en');
});

describe('audio tours of a destination', () => {
  beforeEach(() => {
    mockParams = { destinationId: 'd-lisbon', name: 'Lisbon' };
  });

  it('lists tours with stops, length, premium and downloaded badges', async () => {
    mockApi.get.mockResolvedValue({
      data: [
        summary(),
        summary({
          id: 't2',
          title: 'Belém at dusk',
          tier: 'premium',
          entitled: false,
          stop_count: 1,
          total_duration_s: 600,
        }),
      ],
    });
    mockDownloads = [{ kind: 'audio_tour', destination_id: 'd-lisbon', package_id: 'pkg-1' }];
    mockDownloadedTours = [{ id: 't1', title: 'Alfama by ear' }];
    await renderUi(<ToursScreen />);
    expect(await screen.findByText('Alfama by ear')).toBeTruthy();
    expect(mockApi.get).toHaveBeenCalledWith('/v1/destinations/d-lisbon/audio-tours');
    expect(screen.getByText('AUDIO TOURS IN LISBON')).toBeTruthy();
    expect(screen.getByText('6 stops · 45 min')).toBeTruthy();
    expect(screen.getByText('1 stop · 10 min')).toBeTruthy();
    expect(screen.getByText('Premium tour · locked')).toBeTruthy();
    expect(await screen.findByText('Downloaded')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('tour-t2'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/tours/[id]', params: { id: 't2' } });
  });

  it('says when there are none', async () => {
    mockApi.get.mockResolvedValue({ data: [] });
    await renderUi(<ToursScreen />);
    expect(await screen.findByText('No audio tours here yet.')).toBeTruthy();
  });

  it('lists the downloaded tours when offline', async () => {
    mockApi.get.mockRejectedValue(new ApiNetworkError('offline', 'req-1'));
    mockDownloads = [{ kind: 'audio_tour', destination_id: 'd-lisbon', package_id: 'pkg-1' }];
    mockDownloadedTours = [{ id: 't1', title: 'Alfama by ear' }];
    await renderUi(<ToursScreen />);
    expect(
      await screen.findByText("You're offline: these are the tours you downloaded."),
    ).toBeTruthy();
    await fireEvent.press(await screen.findByText('Alfama by ear'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/tours/[id]', params: { id: 't1' } });
  });
});

describe('the tour player', () => {
  beforeEach(() => {
    mockParams = { id: 't1' };
  });

  it('shows the tour, its stops, the map and the narration credit', async () => {
    mockApi.get.mockResolvedValue(TOUR);
    await renderUi(<TourScreen />);
    expect(await screen.findByText('Alfama by ear')).toBeTruthy();
    expect(mockApi.get).toHaveBeenCalledWith('/v1/audio-tours/t1');
    expect(screen.getByTestId('tour-stop-s1')).toBeTruthy();
    expect(screen.getByTestId('tour-stop-s3')).toBeTruthy();
    expect(screen.getByTestId('tour-map')).toBeTruthy();
    expect(
      screen.getByText('Narration: Narrated by Ana Lima · travelbuddy-editorial'),
    ).toBeTruthy();
    expect(screen.getByText('Press play to start at the first stop.')).toBeTruthy();
  });

  it('plays a stop, pauses, skips 15 s and moves between stops', async () => {
    mockApi.get.mockResolvedValue(TOUR);
    await renderUi(<TourScreen />);
    await fireEvent.press(await screen.findByTestId('tour-play'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenCalledWith('https://media.test/s1.mp3'),
    );
    expect(mockPlayer.play).toHaveBeenCalled();
    // Keeps playing with the screen off, with the media notification and lock screen controls.
    expect(mockAudio.setAudioModeAsync).toHaveBeenLastCalledWith({
      playsInSilentMode: true,
      interruptionMode: 'doNotMix',
      shouldPlayInBackground: true,
    });
    expect(mockPlayer.setActiveForLockScreen).toHaveBeenLastCalledWith(
      true,
      { title: 'Stop 1', artist: 'Alfama by ear', albumTitle: 'Lisbon' },
      { showSeekForward: true, showSeekBackward: true },
    );
    expect(screen.getByTestId('tour-background-hint')).toHaveTextContent(
      'Narration keeps playing with the screen off or in another app. Stops start on arrival only while this screen is open and showing.',
    );
    expect(await screen.findByText('1. Stop 1')).toBeTruthy();
    expect(screen.getByText('Script of stop 1.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('tour-next'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenLastCalledWith('https://media.test/s2.mp3'),
    );
    expect(await screen.findByText('Script of stop 2.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('tour-previous'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenLastCalledWith('https://media.test/s1.mp3'),
    );

    await fireEvent.press(screen.getByTestId('tour-stop-s3'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenLastCalledWith('https://media.test/s3.mp3'),
    );
    expect(screen.getByTestId('tour-next').props.accessibilityState).toMatchObject({
      disabled: true,
    });

    mockPlayerStatus.currentTime = 30;
    await fireEvent.press(screen.getByTestId('tour-forward'));
    expect(mockPlayer.seekTo).toHaveBeenLastCalledWith(45);
    await fireEvent.press(screen.getByTestId('tour-back'));
    expect(mockPlayer.seekTo).toHaveBeenLastCalledWith(15);
    mockPlayerStatus.currentTime = 0;

    mockPlayerStatus.playing = true;
    await fireEvent.press(screen.getByTestId('tour-stop-s3')); // re-render with playing status
    await fireEvent.press(screen.getByTestId('tour-play'));
    expect(mockPlayer.pause).toHaveBeenCalled();
  });

  it('fetches fresh links before playing a stop whose link is about to expire', async () => {
    const soon = new Date(Date.now() + 30_000).toISOString();
    const stale = tourWith([stop(1, { audio: { ...stop(1).audio, url_expires_at: soon } })]);
    const fresh = tourWith([
      stop(1, { audio: { ...stop(1).audio, url: 'https://media.test/s1-fresh.mp3' } }),
    ]);
    mockApi.get.mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh);
    await renderUi(<TourScreen />);
    await fireEvent.press(await screen.findByTestId('tour-stop-s1'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenCalledWith('https://media.test/s1-fresh.mp3'),
    );
    expect(mockApi.get).toHaveBeenCalledTimes(2);
  });

  it('sends a locked premium tour to the paywall', async () => {
    mockApi.get.mockRejectedValue(
      new ApiProblem(
        { type: 'x', title: 'Premium', status: 403, code: 'entitlement_required' },
        'req-1',
      ),
    );
    await renderUi(<TourScreen />);
    expect(await screen.findByText('This audio tour is part of Premium.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('tour-see-premium'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/paywall',
      params: { reason: 'audio_tours.premium' },
    });
    expect(mockPlayer.play).not.toHaveBeenCalled();
  });

  it('plays the downloaded narration when offline', async () => {
    mockOfflineTour = tourWith([
      stop(1, {
        audio: { ...stop(1).audio, url: null } as AudioTourStop['audio'],
        audio_file: 'audio-s1.mp3',
        local_uri: 'doc/offline/pkg-1/audio-s1.mp3',
      }),
    ]);
    mockApi.get.mockRejectedValue(new ApiNetworkError('offline', 'req-1'));
    await renderUi(<TourScreen />);
    expect(await screen.findByText("You're offline: this is your downloaded copy.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId('tour-play'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenCalledWith('doc/offline/pkg-1/audio-s1.mp3'),
    );
    expect(mockApi.get).toHaveBeenCalledTimes(1); // no refetch for a file on the device
  });

  it('prefers the downloaded file to the network when the tour is downloaded', async () => {
    mockOfflineTour = tourWith([
      stop(1, { local_uri: 'doc/offline/pkg-1/audio-s1.mp3' }),
      stop(2, { local_uri: null }),
    ]);
    mockApi.get.mockResolvedValue(tourWith([stop(1), stop(2)]));
    await renderUi(<TourScreen />);
    await fireEvent.press(await screen.findByTestId('tour-stop-s1'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenCalledWith('doc/offline/pkg-1/audio-s1.mp3'),
    );
    await fireEvent.press(screen.getByTestId('tour-stop-s2'));
    await waitFor(() =>
      expect(mockPlayer.replace).toHaveBeenLastCalledWith('https://media.test/s2.mp3'),
    );
  });

  it('still shows every stop where the app has no audio engine', async () => {
    mockAudioAvailable = false;
    mockApi.get.mockResolvedValue(TOUR);
    await renderUi(<TourScreen />);
    expect(
      await screen.findByText(
        'Update the app to listen to audio tours. You can still read every stop.',
      ),
    ).toBeTruthy();
    expect(screen.getByTestId('tour-stop-s2')).toBeTruthy();
    expect(screen.queryByTestId('tour-play')).toBeNull();
  });

  describe('stops that play on arrival', () => {
    it('watches the position only after opting in, and plays the stop reached', async () => {
      mockApi.get.mockResolvedValue(TOUR);
      await renderUi(<TourScreen />);
      await screen.findByTestId('tour-follow');
      expect(mockWatch).not.toHaveBeenCalled();
      expect(
        screen.getByText(
          'Uses your location only while this screen is open. It is compared with the stops on your phone and never sent to Travel Buddy.',
        ),
      ).toBeTruthy();

      await fireEvent(screen.getByTestId('tour-follow'), 'valueChange', true);
      await waitFor(() => expect(mockWatch).toHaveBeenCalledTimes(1));
      expect(mockRequestPermission).toHaveBeenCalled();
      expect(mockWatch.mock.calls[0]![0]).toEqual({ accuracy: 3, distanceInterval: 10 });

      // Far from every stop: nothing happens.
      await arriveAt({ lat: ORIGIN.lat - 0.01, lng: ORIGIN.lng });
      expect(mockPlayer.replace).not.toHaveBeenCalled();

      // At stop 2 with nothing playing: it starts.
      await arriveAt({ lat: ORIGIN.lat + 0.005, lng: ORIGIN.lng });
      await waitFor(() =>
        expect(mockPlayer.replace).toHaveBeenCalledWith('https://media.test/s2.mp3'),
      );
      expect(await screen.findByText("You've arrived at Stop 2.")).toBeTruthy();

      // The same stop again in this session: not replayed.
      await arriveAt({ lat: ORIGIN.lat + 0.005, lng: ORIGIN.lng });
      expect(mockPlayer.replace).toHaveBeenCalledTimes(1);

      // Opting out stops the watch.
      await fireEvent(screen.getByTestId('tour-follow'), 'valueChange', false);
      expect(mockRemove).toHaveBeenCalledTimes(1);
    });

    it('offers the stop instead of cutting in when narration is playing', async () => {
      mockPlayerStatus.playing = true;
      mockApi.get.mockResolvedValue(TOUR);
      await renderUi(<TourScreen />);
      await fireEvent(await screen.findByTestId('tour-follow'), 'valueChange', true);
      await waitFor(() => expect(mockWatch).toHaveBeenCalled());

      await arriveAt({ lat: ORIGIN.lat + 0.01, lng: ORIGIN.lng });
      expect(await screen.findByText("You're at Stop 3. Play it now?")).toBeTruthy();
      expect(mockPlayer.replace).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByTestId('tour-offer-play'));
      await waitFor(() =>
        expect(mockPlayer.replace).toHaveBeenCalledWith('https://media.test/s3.mp3'),
      );
      expect(screen.queryByTestId('tour-offer')).toBeNull();
    });

    it('stops watching when the screen goes away', async () => {
      mockApi.get.mockResolvedValue(TOUR);
      const view = await renderUi(<TourScreen />);
      await fireEvent(await screen.findByTestId('tour-follow'), 'valueChange', true);
      await waitFor(() => expect(mockWatch).toHaveBeenCalled());
      await view.unmount();
      expect(mockRemove).toHaveBeenCalledTimes(1);
      // Leaving the tour ends background playback and its lock screen controls.
      expect(mockPlayer.clearLockScreenControls).toHaveBeenCalled();
      expect(mockAudio.setAudioModeAsync).toHaveBeenLastCalledWith({
        shouldPlayInBackground: false,
      });
    });

    it('explains when location access is refused, and never watches', async () => {
      mockRequestPermission.mockImplementation(async () => ({ status: 'denied' }));
      mockApi.get.mockResolvedValue(TOUR);
      await renderUi(<TourScreen />);
      await fireEvent(await screen.findByTestId('tour-follow'), 'valueChange', true);
      expect(await screen.findByTestId('tour-location-denied')).toBeTruthy();
      expect(mockWatch).not.toHaveBeenCalled();
    });
  });
});
