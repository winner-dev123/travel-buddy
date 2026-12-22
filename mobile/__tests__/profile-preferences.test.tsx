// req: PROF-003, PROF-006, PROF-007
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Preferences } from '@/features/account/preferences';
import { i18n } from '@/i18n';

import Compose from '../app/compose';
import LanguageScreen from '../app/settings/language';
import Privacy from '../app/settings/privacy';
import EditProfile from '../app/settings/profile';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn() };

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));
jest.mock('@/features/media/upload', () => ({
  MAX_PHOTOS: 10,
  PhotoUploadError: class extends Error {},
  UnsupportedPhotoError: class extends Error {},
  pickPhotos: jest.fn(async () => []),
  takePhoto: jest.fn(async () => []),
  uploadPhoto: jest.fn(),
}));

/** The "Where to?" field opens the full-screen search; type, then pick a result (ADR-0035). */
async function pickDestination(testID: string, text: string, slug: string) {
  await fireEvent.press(await screen.findByTestId(testID));
  await fireEvent.changeText(await screen.findByTestId(`${testID}-input`), text);
  await fireEvent.press(await screen.findByTestId(`${testID}-${slug}`));
}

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

function makeMe(
  overrides: { profile?: Partial<Me['profile']>; privacy?: Partial<Me['privacy']> } = {},
): Me {
  return {
    account: {
      id: 'u9',
      email: 'me@example.com',
      email_verified: true,
      status: 'active',
      primary_locale: 'en',
    },
    profile: {
      id: 'u9',
      handle: 'me',
      display_name: 'Me',
      bio: null,
      account_visibility: 'public',
      home_country_code: null,
      travel_styles: [],
      interests: [],
      languages_spoken: [],
      ...overrides.profile,
    },
    preferences: { ui_locale: 'en', time_zone: 'UTC' },
    privacy: {
      discovery_enabled: false,
      search_engine_indexing: false,
      connection_requests_from: 'everyone',
      profile_visibility: 'public',
      show_trips_on_profile: true,
      read_receipts_enabled: true,
      post_location_default: 'destination',
      ...overrides.privacy,
    },
    roles: [],
    onboarding_completed: true,
  };
}

const brazil = {
  id: 'd-brazil',
  kind: 'country',
  slug: 'brazil',
  path: 'brazil',
  name: 'Brazil',
  country_code: 'BR',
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
const suggestions = (destination: object) => ({
  data: [{ type: 'destination', destination }],
  page: { next_cursor: null, has_more: false },
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockApi.get.mockReset();
  mockApi.patch.mockReset();
  await i18n.changeLanguage('en');
});

describe('edit profile (PROF-003)', () => {
  it('saves only what changed: home country, travel styles and spoken languages', async () => {
    useSessionStore
      .getState()
      .setSignedIn(makeMe({ profile: { travel_styles: ['culture'], languages_spoken: ['en'] } }));
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/destinations/suggest'
        ? suggestions(brazil)
        : { data: [], page: { next_cursor: null, has_more: false } },
    );
    mockApi.patch.mockImplementation(async (_path: string, { body }: { body: object }) =>
      makeMe({ profile: body as Partial<Me['profile']> }),
    );
    await renderScreen(<EditProfile />);
    expect(screen.getByTestId('profile-save')).toBeDisabled();
    expect(screen.getByTestId('profile-styles-culture')).toHaveProp('accessibilityState', {
      selected: true,
    });

    await pickDestination('profile-country', 'bra', 'brazil');
    expect(screen.getByTestId('profile-country-name')).toHaveTextContent('Brazil');
    await fireEvent.press(screen.getByTestId('profile-styles-adventure'));
    await fireEvent.press(screen.getByTestId('profile-styles-culture'));
    await fireEvent.press(screen.getByTestId('profile-languages-pt'));
    expect(screen.getByText('Português')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('profile-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: {
          home_country_code: 'BR',
          travel_styles: ['adventure'],
          languages_spoken: ['en', 'pt'],
        },
      }),
    );
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('shows the saved home country by name and can remove it', async () => {
    useSessionStore.getState().setSignedIn(makeMe({ profile: { home_country_code: 'BR' } }));
    mockApi.patch.mockResolvedValue(makeMe());
    await renderScreen(<EditProfile />);
    expect(screen.getByTestId('profile-country-name')).toHaveTextContent('Brazil');
    await fireEvent.press(screen.getByTestId('profile-country-clear'));
    expect(screen.getByTestId('profile-country-name')).toHaveTextContent(
      'Choose your home country',
    );
    await fireEvent.press(screen.getByTestId('profile-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me', {
        body: { home_country_code: null },
      }),
    );
  });

  it('keeps at most ten spoken languages', async () => {
    const ten = ['en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'sv', 'da', 'fi'];
    useSessionStore.getState().setSignedIn(makeMe({ profile: { languages_spoken: ten } }));
    await renderScreen(<EditProfile />);
    expect(screen.getByText('Up to 10 languages.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('profile-languages-ja'));
    expect(screen.getByTestId('profile-languages-ja')).toHaveProp('accessibilityState', {
      selected: false,
    });
    expect(screen.getByTestId('profile-save')).toBeDisabled();
  });
});

describe('language and region (PROF-006)', () => {
  function preferences(overrides: Partial<Preferences> = {}): Preferences {
    return {
      ui_locale: 'en',
      content_languages: [],
      time_zone: 'UTC',
      currency_code: 'USD',
      distance_unit: 'km',
      auto_translate: false,
      notification_settings: {},
      quiet_hours: null,
      ...overrides,
    };
  }

  it('chooses the languages of stories and the currency', async () => {
    useSessionStore.getState().setSignedIn(makeMe());
    let saved = preferences({ content_languages: ['en'] });
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/me/preferences' ? saved : makeMe(),
    );
    mockApi.patch.mockImplementation(async (_path: string, { body }: { body: object }) => {
      saved = { ...saved, ...body };
      return saved;
    });
    await renderScreen(<LanguageScreen />);
    expect(await screen.findByTestId('content-languages-en')).toHaveProp('accessibilityState', {
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('content-languages-es'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/preferences', {
        body: { content_languages: ['en', 'es'] },
      }),
    );
    // Quick taps build on each other.
    await fireEvent.press(screen.getByTestId('content-languages-fr'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenLastCalledWith('/v1/users/me/preferences', {
        body: { content_languages: ['en', 'es', 'fr'] },
      }),
    );
    await fireEvent.press(screen.getByTestId('content-languages-all'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenLastCalledWith('/v1/users/me/preferences', {
        body: { content_languages: [] },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId('content-languages-all')).toBeNull());

    expect(screen.getByTestId('currency-USD')).toHaveProp('accessibilityState', {
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('currency-BRL'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenLastCalledWith('/v1/users/me/preferences', {
        body: { currency_code: 'BRL' },
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('currency-BRL')).toHaveProp('accessibilityState', {
        selected: true,
      }),
    );
  });

  it('keeps both of two quick taps when the server answers slowly', async () => {
    useSessionStore.getState().setSignedIn(makeMe());
    const saved = preferences({ content_languages: ['en'] });
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/users/me/preferences' ? saved : makeMe(),
    );
    const replies: (() => void)[] = [];
    mockApi.patch.mockImplementation(
      (_path: string, { body }: { body: Partial<Preferences> }) =>
        new Promise((resolve) => replies.push(() => resolve({ ...saved, ...body }))),
    );
    await renderScreen(<LanguageScreen />);
    // Wait for the saved choice, not just the chip: tapping before it loads races the query.
    await waitFor(() =>
      expect(screen.getByTestId('content-languages-en')).toHaveProp('accessibilityState', {
        selected: true,
      }),
    );

    await fireEvent.press(screen.getByTestId('content-languages-es'));
    await fireEvent.press(screen.getByTestId('content-languages-fr'));
    await waitFor(() => expect(replies).toHaveLength(2));
    expect(mockApi.patch).toHaveBeenLastCalledWith('/v1/users/me/preferences', {
      body: { content_languages: ['en', 'es', 'fr'] },
    });

    // The first answer (en, es) arrives while the second save is still on its way.
    await act(async () => replies.shift()?.());
    expect(screen.getByTestId('content-languages-fr')).toHaveProp('accessibilityState', {
      selected: true,
    });
    await act(async () => replies.shift()?.());
    expect(screen.getByTestId('content-languages-fr')).toHaveProp('accessibilityState', {
      selected: true,
    });
  });

  it('keeps a currency chosen elsewhere visible', async () => {
    useSessionStore.getState().setSignedIn(makeMe());
    mockApi.get.mockResolvedValue(preferences({ currency_code: 'ISK' }));
    await renderScreen(<LanguageScreen />);
    expect(await screen.findByTestId('currency-ISK')).toHaveProp('accessibilityState', {
      selected: true,
    });
  });
});

describe('privacy center (PROF-007)', () => {
  beforeEach(() => {
    let current = makeMe();
    useSessionStore.getState().setSignedIn(current);
    mockApi.patch.mockImplementation(async (_path: string, { body }: { body: object }) => {
      current = { ...current, privacy: { ...current.privacy, ...body } };
      return current.privacy;
    });
    mockApi.get.mockImplementation(async () => current);
  });

  it.each([
    ['privacy-profile_visibility-connections', { profile_visibility: 'connections' }],
    [
      'privacy-connection_requests_from-shared_context',
      { connection_requests_from: 'shared_context' },
    ],
    ['privacy-connection_requests_from-nobody', { connection_requests_from: 'nobody' }],
    ['privacy-post_location_default-place', { post_location_default: 'place' }],
    ['privacy-post_location_default-none', { post_location_default: 'none' }],
  ])('saves %s', async (testID, body) => {
    await renderScreen(<Privacy />);
    await fireEvent.press(screen.getByTestId(testID));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/privacy', { body }),
    );
    await waitFor(() =>
      expect(screen.getByTestId(testID)).toHaveProp('accessibilityState', { selected: true }),
    );
  });

  it('turns off read receipts and hides trips from the profile', async () => {
    await renderScreen(<Privacy />);
    expect(
      screen.getByText("When they're off, you won't see when others read your messages either."),
    ).toBeTruthy();
    await fireEvent(screen.getByTestId('privacy-read_receipts_enabled'), 'valueChange', false);
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/privacy', {
        body: { read_receipts_enabled: false },
      }),
    );
    await fireEvent(screen.getByTestId('privacy-show_trips_on_profile'), 'valueChange', false);
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/privacy', {
        body: { show_trips_on_profile: false },
      }),
    );
    await waitFor(() =>
      expect(useSessionStore.getState().me?.privacy.show_trips_on_profile).toBe(false),
    );
    expect(useSessionStore.getState().me?.privacy.read_receipts_enabled).toBe(false);
  });

  it('does not resend the value already chosen', async () => {
    await renderScreen(<Privacy />);
    await fireEvent.press(screen.getByTestId('privacy-profile_visibility-public'));
    expect(mockApi.patch).not.toHaveBeenCalled();
  });
});

describe('story composer location default (PROF-007)', () => {
  it.each([
    ['place', true],
    ['destination', false],
  ] as const)('starts at %s precision once a destination is chosen', async (value, spot) => {
    useSessionStore.getState().setSignedIn(makeMe({ privacy: { post_location_default: value } }));
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/destinations/suggest'
        ? suggestions(lisbon)
        : { data: [], page: { next_cursor: null, has_more: false } },
    );
    await renderScreen(<Compose />);
    await pickDestination('compose-destination', 'lis', 'lisbon-pt');
    expect(await screen.findByTestId('compose-precision-spot')).toHaveProp('accessibilityState', {
      selected: spot,
    });
    expect(screen.getByTestId('compose-precision-town')).toHaveProp('accessibilityState', {
      selected: !spot,
    });
  });
});
