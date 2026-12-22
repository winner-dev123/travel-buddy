// req: TRIP-001, TRIP-006
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Trip } from '@/features/explore/api';
import { i18n } from '@/i18n';

import TripScreen from '../app/trips/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ id: 't1' }),
  Stack: { Screen: () => null },
}));
jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const join = (parts: unknown[]) =>
    parts
      .map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? 'doc')))
      .join('/');
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return [...files.keys()].some((key) => key.startsWith(`${this.uri}/`));
    }
    create() {}
    delete() {
      for (const key of [...files.keys()]) if (key.startsWith(`${this.uri}/`)) files.delete(key);
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    async write(text: string) {
      files.set(this.uri, text);
    }
    writeSync(text: string) {
      files.set(this.uri, text);
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    textSync() {
      return files.get(this.uri) ?? '';
    }
    delete() {
      files.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { document: { uri: 'doc' } }, mockFiles: files };
});

const fs = jest.requireMock<{ mockFiles: Map<string, string> }>('expo-file-system');

let client: QueryClient;

async function renderTrip() {
  client = new QueryClient({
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
        <TripScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

function me(id: string): Me {
  return {
    account: {
      id,
      email: 'me@example.com',
      email_verified: true,
      status: 'active',
      primary_locale: 'en',
    },
    profile: { id, handle: 'me', display_name: 'Me', bio: null, account_visibility: 'public' },
    preferences: { ui_locale: 'en', time_zone: 'UTC' },
    privacy: { discovery_enabled: false, search_engine_indexing: false },
    roles: [],
    onboarding_completed: true,
    entitlements: { plan: 'free', features: {} },
  };
}

const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 't1',
    title: 'Lisbon weekend',
    start_date: '2026-12-04',
    end_date: '2026-12-05',
    status: 'planning',
    origin: 'manual',
    destinations: [],
    days: [
      { id: 'd1', day_index: 0, date: '2026-12-04', items: [] },
      { id: 'd2', day_index: 1, date: '2026-12-05', items: [] },
    ],
    owner: person('owner', 'Owner'),
    visibility: 'private',
    group_id: null,
    collaborators: [
      { user: person('bea', 'Bea'), role: 'editor' },
      { user: person('caio', 'Caio'), role: 'viewer' },
    ],
    version: 3,
    ...overrides,
  };
}

const problem = (status: number, code: string) =>
  new ApiProblem({ type: 'about:blank', title: code, status, code }, 'req-1');

/** Confirms an alert by pressing its button with this style. */
function confirmWith(style: AlertButton['style']) {
  return jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
    buttons?.find((button) => button.style === style)?.onPress?.();
  });
}

const tripLoads = () => mockApi.get.mock.calls.filter(([path]) => path === '/v1/trips/t1').length;

beforeEach(async () => {
  jest.restoreAllMocks();
  for (const fn of [mockApi.get, mockApi.post, mockApi.patch, mockApi.delete, mockRouter.push]) {
    fn.mockReset();
  }
  mockRouter.back.mockReset();
  fs.mockFiles.clear();
  mockApi.get.mockImplementation(async (path: string) =>
    path === '/v1/trips/t1' ? trip() : { data: [], page: { next_cursor: null } },
  );
  useSessionStore.getState().setSignedIn(me('owner'));
  await i18n.changeLanguage('en');
});

describe('trip details', () => {
  it('renames the trip and moves its dates at the version this device has', async () => {
    mockApi.patch.mockResolvedValueOnce(
      trip({ title: 'Lisbon long weekend', end_date: '2026-12-06', version: 4 }),
    );
    await renderTrip();
    await fireEvent.press(await screen.findByTestId('trip-edit-details'));
    expect(screen.getByTestId('trip-details-save')).toBeDisabled(); // nothing changed yet
    await fireEvent.changeText(screen.getByTestId('trip-details-title'), ' Lisbon long weekend ');
    await fireEvent.changeText(screen.getByTestId('trip-details-end'), '2026-12-03');
    expect(screen.getByTestId('trip-details-dates-invalid')).toBeTruthy();
    expect(screen.getByTestId('trip-details-save')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('trip-details-end'), '2026-12-06');
    await fireEvent.press(screen.getByTestId('trip-details-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/trips/t1', {
        body: { title: 'Lisbon long weekend', end_date: '2026-12-06' },
        ifMatchVersion: 3,
      }),
    );
    await waitFor(() => expect(screen.queryByTestId('trip-details-editor')).toBeNull());
    expect(screen.getAllByText('Lisbon long weekend').length).toBeGreaterThan(0);
  });

  it('reloads a trip changed elsewhere and says so, keeping what was typed', async () => {
    mockApi.patch.mockRejectedValueOnce(problem(412, 'precondition_failed'));
    await renderTrip();
    await fireEvent.press(await screen.findByTestId('trip-edit-details'));
    const before = tripLoads();
    await fireEvent.changeText(screen.getByTestId('trip-details-title'), 'Porto instead');
    await fireEvent.press(screen.getByTestId('trip-details-save'));
    expect(await screen.findByTestId('trip-details-error')).toHaveTextContent(
      'This trip was changed somewhere else. The latest version is loaded: check it and try again.',
    );
    await waitFor(() => expect(tripLoads()).toBe(before + 1));
    expect(screen.getByTestId('trip-details-title')).toHaveDisplayValue('Porto instead');
  });
});

describe('days', () => {
  it('adds a day after the last one', async () => {
    mockApi.post.mockResolvedValueOnce(
      trip({
        end_date: '2026-12-06',
        version: 4,
        days: [...trip().days, { id: 'd3', day_index: 2, date: '2026-12-06', items: [] }],
      }),
    );
    await renderTrip();
    await fireEvent.press(await screen.findByTestId('trip-add-day'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/trips/t1/days', {
        body: {},
        ifMatchVersion: 3,
      }),
    );
    expect(await screen.findByText('Day 3')).toBeTruthy();
  });

  it('removes a day once confirmed', async () => {
    const alert = confirmWith('destructive');
    mockApi.delete.mockResolvedValueOnce(trip({ version: 4, days: [trip().days[0]!] }));
    await renderTrip();
    await fireEvent.press(await screen.findByLabelText('Remove day 2'));
    expect(alert).toHaveBeenCalledWith(
      'Remove day 2?',
      'Everything planned on this day is removed too.',
      expect.any(Array),
    );
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/trips/t1/days/d2', { ifMatchVersion: 3 }),
    );
    await waitFor(() => expect(screen.queryByText('Day 2')).toBeNull());
    // The last day stays: a trip keeps at least one.
    expect(screen.queryByLabelText('Remove day 1')).toBeNull();
  });

  it('keeps the day when the removal is cancelled', async () => {
    confirmWith('cancel');
    await renderTrip();
    await fireEvent.press(await screen.findByLabelText('Remove day 1'));
    expect(mockApi.delete).not.toHaveBeenCalled();
  });

  it('explains a conflict and an offline device', async () => {
    mockApi.post
      .mockRejectedValueOnce(problem(409, 'conflict'))
      .mockRejectedValueOnce(new ApiNetworkError('offline', 'req-2'));
    await renderTrip();
    const before = tripLoads();
    await fireEvent.press(await screen.findByTestId('trip-add-day'));
    expect(await screen.findByTestId('trip-change-error')).toHaveTextContent(
      /^This trip was changed somewhere else\./,
    );
    await waitFor(() => expect(tripLoads()).toBe(before + 1));
    await fireEvent.press(screen.getByTestId('trip-add-day'));
    await waitFor(() =>
      expect(screen.getByTestId('trip-change-error')).toHaveTextContent(
        "You're offline. Connect to the internet to make this change.",
      ),
    );
  });
});

describe('deleting', () => {
  it('deletes the trip once confirmed, with its unsent edits, and goes back', async () => {
    fs.mockFiles.set('doc/trip-edits/t1.json', '[]');
    const alert = confirmWith('destructive');
    mockApi.delete.mockResolvedValueOnce(undefined);
    await renderTrip();
    await fireEvent.press(await screen.findByTestId('trip-delete'));
    expect(alert).toHaveBeenCalledWith(
      'Delete this trip?',
      'The trip and its plan are deleted for you and everyone you shared it with.',
      expect.any(Array),
    );
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith('/v1/trips/t1'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(fs.mockFiles.has('doc/trip-edits/t1.json')).toBe(false);
  });

  it('does nothing when cancelled', async () => {
    confirmWith('cancel');
    await renderTrip();
    await fireEvent.press(await screen.findByTestId('trip-delete'));
    expect(mockApi.delete).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });
});

describe('who can change what', () => {
  it('lets an editor change details and days, but not delete or post the trip', async () => {
    useSessionStore.getState().setSignedIn(me('bea'));
    await renderTrip();
    expect(await screen.findByTestId('trip-edit-details')).toBeTruthy();
    expect(screen.getByTestId('trip-add-day')).toBeTruthy();
    expect(screen.getByLabelText('Remove day 1')).toBeTruthy();
    expect(screen.queryByTestId('trip-delete')).toBeNull();
    expect(screen.queryByTestId('trip-share-post')).toBeNull();
  });

  it('shows a viewer the trip only', async () => {
    useSessionStore.getState().setSignedIn(me('caio'));
    await renderTrip();
    expect(await screen.findByText('Day 1')).toBeTruthy();
    for (const id of ['trip-edit-details', 'trip-add-day', 'trip-delete', 'trip-share-post']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    expect(screen.queryByLabelText('Remove day 1')).toBeNull();
  });
});

describe('sharing as a post', () => {
  it('opens the composer with an itinerary summary of this trip', async () => {
    await renderTrip();
    await fireEvent.press(await screen.findByTestId('trip-share-post'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/compose',
      params: { kind: 'itinerary_summary', trip_id: 't1' },
    });
  });
});
