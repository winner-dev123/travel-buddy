// req: OFF-003
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiNetworkError } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { i18n } from '@/i18n';

import Companions from '../app/(tabs)/companions';
import Home from '../app/(tabs)/index';
import Messages from '../app/(tabs)/messages';
import PlanTrip from '../app/trips/plan';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
  getLastKnownPositionAsync: jest.fn(async () => null),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Low: 2 },
}));

const netInfo = jest.requireMock<{ useNetInfo: jest.Mock }>('@react-native-community/netinfo');
const ONLINE = { isConnected: true, isInternetReachable: true };
const OFFLINE = { isConnected: false, isInternetReachable: false };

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

async function renderScreen(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const result = await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
  // Let the failed loads settle before looking.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return result;
}

const screens: [string, () => ReactElement, string][] = [
  ['the feed', () => <Home />, 'feed-offline'],
  ['companions', () => <Companions />, 'companions-offline'],
  ['messages', () => <Messages />, 'messages-offline'],
  ['the AI planner', () => <PlanTrip />, 'plan-offline'],
];

beforeEach(async () => {
  mockApi.get.mockReset();
  mockApi.get.mockRejectedValue(new ApiNetworkError('offline', 'req-1'));
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

afterEach(() => {
  netInfo.useNetInfo.mockReturnValue(ONLINE);
});

it.each(screens)('%s says it is offline when the device has no connection', async (_, ui, id) => {
  netInfo.useNetInfo.mockReturnValue(OFFLINE);
  await renderScreen(ui());
  expect(await screen.findByTestId(id)).toHaveTextContent('Offline');
  expect(
    screen.getByLabelText('You are offline. This feature is unavailable until you reconnect.'),
  ).toBeTruthy();
});

it.each(screens)('%s shows no offline badge while online', async (_, ui, id) => {
  netInfo.useNetInfo.mockReturnValue(ONLINE);
  await renderScreen(ui());
  expect(screen.queryByTestId(id)).toBeNull();
});
