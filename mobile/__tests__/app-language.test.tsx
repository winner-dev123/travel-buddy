// req: I18N-001
import { QueryClient } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';

import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { useAccountTimeZone } from '@/features/account/timeZone';
import { i18n } from '@/i18n';
import { useAppLanguage } from '@/i18n/appLanguage';
import { useSettingsStore } from '@/state/settingsStore';

const mockApi = { get: jest.fn(), patch: jest.fn(), post: jest.fn(), delete: jest.fn() };
let mockDeviceTags = ['en-US'];

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-localization', () => ({
  // Read when the i18n module loads, before this file's variables exist.
  getLocales: () => [{ languageTag: 'en-US' }],
  useLocales: () => mockDeviceTags.map((languageTag) => ({ languageTag })),
}));

function me(preferences: Me['preferences']): Me {
  return {
    account: {
      id: 'u1',
      email: null,
      email_verified: true,
      status: 'active',
      primary_locale: 'en',
    },
    profile: {
      id: 'u1',
      handle: 'me',
      display_name: 'Me',
      bio: null,
      account_visibility: 'public',
    },
    preferences,
    privacy: { discovery_enabled: false, search_engine_indexing: false },
    roles: [],
    onboarding_completed: true,
  };
}

async function run() {
  const client = new QueryClient();
  return await renderHook(() => useAppLanguage(client));
}

beforeEach(async () => {
  mockApi.patch.mockReset();
  mockApi.patch.mockImplementation(async (_path: string, { body }: { body: object }) => ({
    time_zone: 'UTC',
    ...body,
  }));
  useSettingsStore.getState().setLocaleOverride(null);
  useSessionStore.getState().setSignedOut();
  await i18n.changeLanguage('en');
});

afterAll(async () => {
  await i18n.changeLanguage('en');
});

describe("the app's language", () => {
  it("follows the phone's language when signed out", async () => {
    mockDeviceTags = ['fr-CA', 'en-US'];
    await run();
    await waitFor(() => expect(i18n.language).toBe('fr'));
    expect(mockApi.patch).not.toHaveBeenCalled();
  });

  it("follows a new phone language and keeps the account's in step", async () => {
    mockDeviceTags = ['es-MX'];
    useSessionStore
      .getState()
      .setSignedIn(me({ ui_locale: 'en', ui_locale_automatic: true, time_zone: 'UTC' }));
    await run();
    await waitFor(() => expect(i18n.language).toBe('es'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/preferences', {
        body: { ui_locale: 'es', ui_locale_automatic: true },
      }),
    );
    await waitFor(() => expect(useSessionStore.getState().me?.preferences.ui_locale).toBe('es'));
    expect(mockApi.patch).toHaveBeenCalledTimes(1);
  });

  it('keeps a language the person chose, whatever the phone says', async () => {
    mockDeviceTags = ['es-ES'];
    useSessionStore
      .getState()
      .setSignedIn(me({ ui_locale: 'de', ui_locale_automatic: false, time_zone: 'UTC' }));
    await run();
    await waitFor(() => expect(i18n.language).toBe('de'));
    expect(mockApi.patch).not.toHaveBeenCalled();
  });

  it('leaves an account that is already in step alone', async () => {
    mockDeviceTags = ['pt-PT'];
    useSessionStore.getState().setSignedIn(me({ ui_locale: 'pt-BR', time_zone: 'UTC' }));
    await run();
    await waitFor(() => expect(i18n.language).toBe('pt-BR'));
    expect(mockApi.patch).not.toHaveBeenCalled();
  });
});

describe("the account's time zone", () => {
  const phone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const elsewhere = phone === 'Asia/Tokyo' ? 'America/Sao_Paulo' : 'Asia/Tokyo';

  async function follow() {
    const client = new QueryClient();
    return await renderHook(() => useAccountTimeZone(client));
  }

  it("follows the phone's, so quiet hours are in local time", async () => {
    useSessionStore
      .getState()
      .setSignedIn(me({ ui_locale: 'en', ui_locale_automatic: true, time_zone: elsewhere }));
    await follow();
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/users/me/preferences', {
        body: { time_zone: phone },
      }),
    );
    await waitFor(() => expect(useSessionStore.getState().me?.preferences.time_zone).toBe(phone));
    expect(mockApi.patch).toHaveBeenCalledTimes(1);
  });

  it('leaves it alone when it already matches, or nobody is signed in', async () => {
    await follow();
    useSessionStore.getState().setSignedIn(me({ ui_locale: 'en', time_zone: phone }));
    await follow();
    expect(mockApi.patch).not.toHaveBeenCalled();
  });
});
