import type { QueryClient } from '@tanstack/react-query';
import { useLocales } from 'expo-localization';
import { useEffect, useRef } from 'react';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { preferencesKey, updatePreferences } from '@/features/account/preferences';
import { useSettingsStore } from '@/state/settingsStore';

import { i18n } from './index';
import { SUPPORTED_LOCALES, type SupportedLocale } from './locales';
import { resolveSupportedLocale } from './resolveLocale';

/** The supported language closest to the phone's; re-renders when the phone's language changes. */
export function useDeviceLocale(): SupportedLocale {
  const locales = useLocales();
  return resolveSupportedLocale(locales.map((locale) => locale.languageTag));
}

/**
 * Whether the app follows the phone's language: until the person picks one, on this phone
 * (`localeOverride`) or on their account (`ui_locale_automatic: false`).
 */
export function useFollowsDeviceLanguage(): boolean {
  const override = useSettingsStore((state) => state.localeOverride);
  const automatic = useSessionStore((state) => state.me?.preferences.ui_locale_automatic);
  return override === null && automatic !== false;
}

/** The language the account chose, when it chose one. */
function useChosenLocale(): SupportedLocale | null {
  const preferences = useSessionStore((state) => state.me?.preferences);
  if (!preferences || preferences.ui_locale_automatic !== false) return null;
  const locale = preferences.ui_locale as SupportedLocale;
  return SUPPORTED_LOCALES.includes(locale) ? locale : null;
}

/** Remembers the account's language settings after a save, so every screen sees them at once. */
export function rememberAccountLanguage(locale: string, automatic: boolean): void {
  const { me, setMe } = useSessionStore.getState();
  if (me) {
    setMe({
      ...me,
      preferences: { ...me.preferences, ui_locale: locale, ui_locale_automatic: automatic },
    });
  }
}

/**
 * Shows the app in the right language (I18N-001): the one picked on this phone, else the one
 * chosen on the account, else the phone's. While it follows the phone, the account's language is
 * kept in step so notifications and emails arrive in the same language as the app.
 */
export function useAppLanguage(queryClient: QueryClient): void {
  const override = useSettingsStore((state) => state.localeOverride);
  const chosen = useChosenLocale();
  const device = useDeviceLocale();
  const target = override ?? chosen ?? device;

  useEffect(() => {
    if (i18n.language !== target) void i18n.changeLanguage(target);
  }, [target]);

  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const accountLocale = useSessionStore((state) => state.me?.preferences.ui_locale);
  const follows = useFollowsDeviceLanguage();
  const outOfStep = signedIn && accountLocale !== undefined && follows && accountLocale !== device;
  // One try per phone language: a failed save is retried on the next launch, not in a loop.
  const tried = useRef<SupportedLocale | null>(null);

  useEffect(() => {
    if (!outOfStep || tried.current === device) return;
    tried.current = device;
    updatePreferences(getApiClient(), { ui_locale: device, ui_locale_automatic: true })
      .then((saved) => {
        queryClient.setQueryData(preferencesKey, saved);
        rememberAccountLanguage(saved.ui_locale, saved.ui_locale_automatic !== false);
      })
      .catch(() => undefined);
  }, [outOfStep, device, queryClient]);
}
