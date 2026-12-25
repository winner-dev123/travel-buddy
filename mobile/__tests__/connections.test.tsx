// req: CONN-008, CHAL-012
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { i18n } from '@/i18n';

import Companions from '../app/(tabs)/companions';
import Profile from '../app/(tabs)/profile';
import Badges from '../app/user/badges';
import UserProfile from '../app/user/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn() };
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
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
const emptyPage = { data: [], page: { next_cursor: null, has_more: false } };

function boProfile(overrides: Record<string, unknown> = {}) {
  return {
    ...bo,
    bio: null,
    account_visibility: 'public',
    is_restricted: false,
    counts: { posts: 0, followers: 0, following: 0 },
    follow_status: 'none',
    relationship: 'none',
    can_request_connection: true,
    can_message: false,
    badges: [],
    ...overrides,
  };
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockApi.get.mockReset();
  mockParams = {};
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

describe('connection request with a note (SCR-135)', () => {
  it('sends the note with the request and counts what is left', async () => {
    mockParams = { id: 'u2' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/u2' ? boProfile() : emptyPage,
    );
    mockApi.post.mockResolvedValue({ id: 'r1' });
    await renderScreen(<UserProfile />);
    await fireEvent.press(await screen.findByTestId('user-connect'));
    expect(screen.getByText('Connect with Bo')).toBeTruthy();
    expect(screen.getByText('140 characters left')).toBeTruthy();
    expect(screen.getByTestId('user-connect-composer-note')).toHaveProp('maxLength', 140);
    await fireEvent.changeText(
      screen.getByTestId('user-connect-composer-note'),
      '  Met you at the Alfama walking tour!  ',
    );
    expect(screen.getByText('101 characters left')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('user-connect-composer-send'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/connections/requests', {
        idempotencyKey: 'key-1',
        body: {
          recipient_id: 'u2',
          context: 'profile',
          note: 'Met you at the Alfama walking tour!',
        },
      }),
    );
    expect(await screen.findByTestId('user-request-sent')).toBeTruthy();
  });

  it('can be cancelled without sending anything', async () => {
    mockParams = { id: 'u2' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/u2' ? boProfile() : emptyPage,
    );
    await renderScreen(<UserProfile />);
    await fireEvent.press(await screen.findByTestId('user-connect'));
    await fireEvent.press(screen.getByTestId('user-connect-composer-cancel'));
    expect(screen.queryByTestId('user-connect-composer')).toBeNull();
    expect(mockApi.post).not.toHaveBeenCalled();
  });

  it('shows the note to the recipient with the incoming request', async () => {
    mockApi.get.mockImplementation(async (path: string, options?: { query?: object }) => {
      if (path === '/v1/users/me/approximate-location') {
        throw new ApiProblem(
          { type: 'x', title: 'Unknown', status: 422, code: 'location_unresolvable' },
          'r',
        );
      }
      if (path === '/v1/connections/requests') {
        const direction = (options?.query as { direction?: string } | undefined)?.direction;
        return direction === 'incoming'
          ? {
              data: [
                {
                  id: 'r7',
                  requester: bo,
                  recipient: { id: 'u9', handle: 'me', display_name: 'Me', avatar: null },
                  status: 'pending',
                  note: 'Hiking Sintra on Saturday?',
                  created_at: '2026-12-20T10:00:00Z',
                },
              ],
              page: { next_cursor: null, has_more: false },
            }
          : emptyPage;
      }
      return emptyPage;
    });
    await renderScreen(<Companions />);
    const note = await screen.findByTestId('incoming-note-r7');
    expect(note).toHaveTextContent('“Hiking Sintra on Saturday?”');
    expect(note).toHaveProp('accessibilityLabel', 'Note from Bo: Hiking Sintra on Saturday?');
  });
});

describe('companions tiles', () => {
  beforeEach(() => {
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/users/me/approximate-location') {
        throw new ApiProblem(
          { type: 'x', title: 'Unknown', status: 422, code: 'location_unresolvable' },
          'r',
        );
      }
      if (path === '/v1/users/me/discovery-location') {
        throw new ApiProblem(
          { type: 'x', title: 'Not found', status: 404, code: 'not_found' },
          'r',
        );
      }
      return emptyPage;
    });
  });

  it('opens the safety center, and asks to turn on discovery for matching and nearby', async () => {
    await renderScreen(<Companions />);
    await fireEvent.press(await screen.findByTestId('companions-pillar-safe'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/settings/safety');
    await fireEvent.press(screen.getByTestId('companions-pillar-match'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/discovery/consent');
    await fireEvent.press(screen.getByTestId('companions-pillar-near'));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/discovery/consent');
    expect(screen.getByTestId('companions-pillar-match')).toHaveProp(
      'accessibilityHint',
      'Pick interests to match with travelers',
    );
  });

  it('stays on the screen for matching and nearby once discovery is on', async () => {
    useSessionStore
      .getState()
      .setSignedIn({ ...me, privacy: { ...me.privacy, discovery_enabled: true } });
    await renderScreen(<Companions />);
    await fireEvent.press(await screen.findByTestId('companions-pillar-match'));
    await fireEvent.press(screen.getByTestId('companions-pillar-near'));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});

describe('remove a connection (CONN-008)', () => {
  function connected() {
    let relationship = 'connected';
    mockParams = { id: 'u2' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/u2'
        ? boProfile({
            relationship,
            can_message: relationship === 'connected',
            can_request_connection: relationship !== 'connected',
          })
        : emptyPage,
    );
    mockApi.delete.mockImplementation(async () => {
      relationship = 'none';
    });
  }

  it('asks first, then removes the connection and shows the profile unconnected', async () => {
    connected();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    await renderScreen(<UserProfile />);
    expect(await screen.findByTestId('user-connected')).toBeTruthy();
    expect(screen.getByTestId('user-message')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('user-remove-connection'));
    expect(alert).toHaveBeenCalledWith(
      'Remove Bo from your connections?',
      "You'll no longer be connected.",
      expect.any(Array),
    );
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith('/v1/connections/u2'));
    await waitFor(() => expect(screen.queryByTestId('user-connected')).toBeNull());
    expect(screen.queryByTestId('user-message')).toBeNull();
    expect(screen.queryByTestId('user-remove-connection')).toBeNull();
    expect(await screen.findByTestId('user-connect')).toBeTruthy();
    alert.mockRestore();
  });

  it('keeps the connection when the confirmation is cancelled', async () => {
    connected();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
      buttons?.find((button) => button.style === 'cancel')?.onPress?.();
    });
    await renderScreen(<UserProfile />);
    await fireEvent.press(await screen.findByTestId('user-remove-connection'));
    expect(alert).toHaveBeenCalled();
    expect(mockApi.delete).not.toHaveBeenCalled();
    expect(screen.getByTestId('user-connected')).toBeTruthy();
    alert.mockRestore();
  });

  it('is not offered to people who are not connected', async () => {
    mockParams = { id: 'u2' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/u2' ? boProfile() : emptyPage,
    );
    await renderScreen(<UserProfile />);
    expect(await screen.findByTestId('user-connect')).toBeTruthy();
    expect(screen.queryByTestId('user-remove-connection')).toBeNull();
  });
});

describe('badges and achievements (SCR-115)', () => {
  const badges = {
    data: [
      {
        badge: { id: 'b1', key: 'alfama_explorer', name: 'Alfama Explorer', icon: null },
        awarded_at: '2026-12-01T10:00:00Z',
        source_type: 'challenge',
        source_id: 'c1',
      },
      {
        badge: {
          id: 'b2',
          key: 'early_traveler',
          name: 'Early Traveler',
          icon: {
            id: 'm1',
            kind: 'image',
            status: 'ready',
            url: 'https://media.example/badge.webp',
          },
        },
        awarded_at: '2026-11-02T10:00:00Z',
        source_type: 'platform',
        source_id: null,
      },
    ],
  };

  it('lists my badges, newest first, and opens the challenge one came from', async () => {
    mockParams = { id: 'u9' };
    mockApi.get.mockResolvedValue(badges);
    await renderScreen(<Badges />);
    expect(await screen.findByTestId('badges-count')).toHaveTextContent('2 badges earned');
    expect(mockApi.get).toHaveBeenCalledWith('/v1/users/u9/badges');
    expect(screen.getByTestId('badge-alfama_explorer')).toHaveProp(
      'accessibilityLabel',
      'Alfama Explorer. Earned December 1, 2026. From a challenge',
    );
    expect(screen.getByText('Earned November 2, 2026 · From Travel Buddy')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('badge-alfama_explorer'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/challenges/[id]',
      params: { id: 'c1' },
    });
  });

  it("shows someone else's badges without links, and says when there are none", async () => {
    mockParams = { id: 'u2' };
    mockApi.get.mockResolvedValue({ data: [] });
    await renderScreen(<Badges />);
    expect(await screen.findByTestId('badges-empty')).toHaveTextContent('No badges yet.');
    expect(screen.queryByTestId('badges-challenges')).toBeNull();
  });

  it('invites me to challenges when I have no badge yet', async () => {
    mockParams = { id: 'u9' };
    mockApi.get.mockResolvedValue({ data: [] });
    await renderScreen(<Badges />);
    expect(await screen.findByTestId('badges-empty')).toBeTruthy();
    expect(
      screen.getByText("You haven't earned a badge yet. Take part in challenges to earn them."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('badges-challenges'));
    // Challenges belong to groups; the list needs one, so this opens the groups.
    expect(mockRouter.push).toHaveBeenCalledWith('/groups');
  });

  it('offers a retry when badges fail to load', async () => {
    mockParams = { id: 'u9' };
    mockApi.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(badges);
    await renderScreen(<Badges />);
    expect(await screen.findByTestId('badges-error')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('badges-retry'));
    expect(await screen.findByTestId('badge-early_traveler')).toBeTruthy();
  });

  it('is linked from the profile tab and from the badge row on a profile', async () => {
    mockApi.get.mockResolvedValue({ count: 0 });
    await renderScreen(<Profile />);
    await fireEvent.press(screen.getByTestId('profile-menu-badges'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/user/badges',
      params: { id: 'u9' },
    });
  });

  it('opens all badges from the badge row on a profile', async () => {
    mockParams = { id: 'u2' };
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/u2'
        ? boProfile({ badges: [{ id: 'b1', key: 'alfama_explorer', name: 'Alfama Explorer' }] })
        : emptyPage,
    );
    await renderScreen(<UserProfile />);
    const row = await screen.findByTestId('user-badges');
    expect(row).toHaveProp('accessibilityLabel', '1 badge. Open badges and achievements');
    await fireEvent.press(row);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/user/badges',
      params: { id: 'u2' },
    });
  });
});
