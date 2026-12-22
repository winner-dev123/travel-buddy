// req: PROF-001, PROF-002, I18N-001, SCR-015, DISC-001
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { i18n } from '@/i18n';
import { useSettingsStore } from '@/state/settingsStore';

import Onboarding from '../app/(onboarding)/onboarding';

/** The "Where to?" field opens the full-screen search; type, then pick a result (ADR-0035). */
async function pickDestination(testID: string, text: string, slug: string) {
  await fireEvent.press(await screen.findByTestId(testID));
  await fireEvent.changeText(await screen.findByTestId(`${testID}-input`), text);
  await fireEvent.press(await screen.findByTestId(`${testID}-${slug}`));
}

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
const mockPickPhotos = jest.fn();
const mockUploadPhoto = jest.fn();
jest.mock('@/features/media/upload', () => ({
  pickPhotos: (...args: unknown[]) => mockPickPhotos(...args),
  uploadPhoto: (...args: unknown[]) => mockUploadPhoto(...args),
}));
const mockRequestPermission = jest.fn();
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: () => mockRequestPermission(),
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'undetermined' })),
  Accuracy: { Balanced: 3 },
}));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));

const me = {
  account: {
    id: 'u9',
    email: 'me@example.com',
    email_verified: true,
    status: 'active',
    primary_locale: 'en',
  },
  profile: {
    id: 'u9',
    handle: 'traveler4821',
    display_name: 'Traveler',
    bio: null,
    account_visibility: 'public',
  },
  preferences: { ui_locale: 'en', time_zone: 'UTC' },
  privacy: { discovery_enabled: false, search_engine_indexing: false },
  roles: [],
  onboarding_completed: false,
} as Me;

const portugal = {
  id: 'd-portugal',
  kind: 'country',
  slug: 'portugal',
  path: 'portugal',
  name: 'Portugal',
  country_code: 'PT',
  country_name: null,
};

const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};

async function renderWizard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <Onboarding />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(async () => {
  jest.clearAllMocks();
  useSettingsStore.getState().setLocaleOverride(null);
  await i18n.changeLanguage('en');
  useSessionStore.getState().setSignedIn(me);
  mockApi.patch.mockImplementation(
    async (path: string, options: { body: Record<string, unknown> }) =>
      path === '/v1/users/me' ? { ...me, profile: { ...me.profile, ...options.body } } : {},
  );
  mockApi.get.mockImplementation(async (path: string, options?: { query?: { q?: string } }) =>
    path === '/v1/destinations/suggest'
      ? {
          data: [
            {
              type: 'destination',
              destination: options?.query?.q?.startsWith('port') ? portugal : lisbon,
            },
          ],
          page: { next_cursor: null, has_more: false },
        }
      : { ...me, onboarding_completed: true },
  );
  mockRequestPermission.mockResolvedValue({ status: 'granted' });
  mockApi.put.mockResolvedValue({});
  mockApi.post.mockResolvedValue(undefined);
});

afterAll(async () => {
  useSettingsStore.getState().setLocaleOverride(null);
  await i18n.changeLanguage('en');
});

const profilePatches = () =>
  mockApi.patch.mock.calls
    .filter(([path]) => path === '/v1/users/me')
    .map(([, options]) => (options as { body: object }).body);

describe('onboarding wizard', () => {
  it('walks through every step, then lands on the feed', async () => {
    mockPickPhotos.mockResolvedValue([{ uri: 'file:///me.jpg' }]);
    mockUploadPhoto.mockResolvedValue('m-avatar');
    await renderWizard();
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Step 1 of 10');
    await fireEvent.changeText(screen.getByTestId('onboarding-display-name'), 'Ana Souza');
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { display_name: 'Ana Souza' },
      }),
    );

    // Photo: saved as soon as it is picked, with the same flow as Edit profile.
    expect(await screen.findByTestId('onboarding-photo')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('onboarding-photo-change'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { avatar_media_id: 'm-avatar' },
      }),
    );
    expect(mockUploadPhoto).toHaveBeenCalledWith(mockApi, { uri: 'file:///me.jpg' }, 'avatar');
    await fireEvent.press(screen.getByTestId('onboarding-next'));

    expect(await screen.findByTestId('onboarding-language')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('onboarding-language-pt-BR'));
    expect(await screen.findByText('Escolha seu idioma')).toBeTruthy();
    expect(useSettingsStore.getState().localeOverride).toBe('pt-BR');
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/preferences', {
        body: { ui_locale: 'pt-BR' },
      }),
    );

    // Home country: found through the place search, saved as its ISO code.
    expect(await screen.findByTestId('onboarding-country')).toBeTruthy();
    await pickDestination('onboarding-home-country', 'port', 'portugal');
    expect(screen.getByTestId('onboarding-home-country-name')).toHaveTextContent('Portugal');
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { home_country_code: 'PT' },
      }),
    );

    expect(await screen.findByTestId('onboarding-styles')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('onboarding-style-backpacking'));
    await fireEvent.press(screen.getByTestId('onboarding-style-digital_nomad'));
    expect(screen.getByText('Nômade digital')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { travel_styles: ['backpacking', 'digital_nomad'] },
      }),
    );

    expect(await screen.findByTestId('onboarding-interests')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('onboarding-interest-food'));
    await fireEvent.press(screen.getByTestId('onboarding-interest-hiking'));
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { interests: ['food', 'hiking'] },
      }),
    );

    expect(await screen.findByTestId('onboarding-bio')).toBeTruthy();
    await fireEvent.changeText(
      screen.getByTestId('onboarding-bio-input'),
      ' Slow travel, good coffee ',
    );
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { bio: 'Slow travel, good coffee' },
      }),
    );

    expect(await screen.findByTestId('onboarding-destination')).toBeTruthy();
    await pickDestination('onboarding-place', 'lis', 'lisbon-pt');
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/users/me/browse-destination', {
        body: { destination_id: 'd-lisbon' },
      }),
    );

    // The location primer explains first; the OS is asked only after "Allow".
    expect(await screen.findByTestId('onboarding-location')).toBeTruthy();
    expect(mockRequestPermission).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() => expect(mockRequestPermission).toHaveBeenCalledTimes(1));

    // Discovery: hidden by default; turning it on needs the safety guidance acknowledged.
    expect(await screen.findByTestId('onboarding-discovery')).toBeTruthy();
    expect(screen.getByTestId('onboarding-discovery-hidden').props.accessibilityState).toEqual({
      checked: true,
    });
    await fireEvent.press(screen.getByTestId('onboarding-discovery-visible'));
    expect(screen.getByTestId('discovery-safety-notice')).toBeTruthy();
    expect(screen.getByTestId('onboarding-next')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('onboarding-granularity-neighborhood'));
    await fireEvent(screen.getByTestId('onboarding-discovery-understand'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));
    expect(mockApi.post).toHaveBeenCalledWith('/v1/users/me/consents', {
      body: {
        consent_type: 'traveler_discovery',
        version: '2026-11-01',
        granted: true,
        source: 'prompt',
      },
    });
    expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/privacy', {
      body: { discovery_enabled: true, discovery_granularity: 'neighborhood' },
    });
    expect(mockApi.post).toHaveBeenLastCalledWith('/v1/users/me/onboarding/complete');
    expect(useSessionStore.getState().me?.onboarding_completed).toBe(true);
  });

  it('lets optional steps be skipped without saving them', async () => {
    await renderWizard();
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await fireEvent.press(await screen.findByTestId('onboarding-skip')); // photo
    // Language: "Phone language" is picked already, so the app keeps following the phone.
    expect(
      (await screen.findByTestId('onboarding-language-device')).props.accessibilityState,
    ).toEqual({ checked: true });
    expect(screen.getByText('Phone language (English)')).toBeTruthy();
    // The language is needed: no skipping it.
    expect(screen.queryByTestId('onboarding-skip')).toBeNull();
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/preferences', {
        body: { ui_locale: 'en', ui_locale_automatic: true },
      }),
    );
    for (const step of ['country', 'styles', 'interests', 'bio', 'destination']) {
      expect(await screen.findByTestId(`onboarding-${step}`)).toBeTruthy();
      await fireEvent.press(screen.getByTestId('onboarding-skip'));
    }
    expect(await screen.findByTestId('onboarding-location')).toBeTruthy();
    expect(screen.getByTestId('onboarding-skip')).toHaveTextContent('Not now');
    await fireEvent.press(screen.getByTestId('onboarding-skip'));
    expect(await screen.findByTestId('onboarding-discovery')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('onboarding-skip'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/'));

    expect(mockRequestPermission).not.toHaveBeenCalled();
    expect(mockApi.put).not.toHaveBeenCalled();
    // Only the display name was saved to the profile; discovery stays off.
    expect(profilePatches()).toEqual([{ display_name: 'Traveler' }]);
    expect(mockApi.patch).not.toHaveBeenCalledWith('/v1/users/me/privacy', expect.anything());
    expect(mockApi.post).toHaveBeenCalledTimes(1);
    expect(mockApi.post).toHaveBeenCalledWith('/v1/users/me/onboarding/complete');
  });

  it('says how to turn location on later when the phone refuses it', async () => {
    mockRequestPermission.mockResolvedValue({ status: 'denied' });
    await renderWizard();
    await fireEvent.press(screen.getByTestId('onboarding-next'));
    await fireEvent.press(await screen.findByTestId('onboarding-skip')); // photo
    await fireEvent.press(await screen.findByTestId('onboarding-next')); // language
    for (const step of ['country', 'styles', 'interests', 'bio', 'destination']) {
      expect(await screen.findByTestId(`onboarding-${step}`)).toBeTruthy();
      await fireEvent.press(screen.getByTestId('onboarding-skip'));
    }
    await fireEvent.press(await screen.findByTestId('onboarding-next')); // allow location
    expect(await screen.findByTestId('onboarding-location-denied')).toHaveTextContent(
      "Location access is off. You can turn it on later in your phone's settings.",
    );
  });
});
