import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { Button, Notice } from '@/components/Form';
import { refreshMe } from '@/features/account/api';
import { LanguagesField } from '@/features/account/ProfileFields';
import { CURRENCIES } from '@/features/account/profileOptions';
import {
  deviceTimeZone,
  fetchPreferences,
  type Preferences,
  type PreferencesChange,
  preferencesKey,
  updatePreferences,
} from '@/features/account/preferences';
import { i18n, SUPPORTED_LOCALES, type SupportedLocale } from '@/i18n';
import {
  rememberAccountLanguage,
  useDeviceLocale,
  useFollowsDeviceLanguage,
} from '@/i18n/appLanguage';
import { useSettingsStore } from '@/state/settingsStore';
import { useAppTheme } from '@/theme/useAppTheme';

/** Native names: a language list is read by people who may not read the current UI language. */
const LANGUAGE_NAMES: Record<SupportedLocale, string> = {
  en: 'English',
  es: 'Español',
  'pt-BR': 'Português (Brasil)',
  fr: 'Français',
  de: 'Deutsch',
};

/** SCR-108 Language and region: app language (saved to the account, I18N-002), the languages of
 * the stories shown and the currency (PROF-006), the time zone used for quiet hours and dates,
 * and distance units. */
const SAVE_KEY = ['preferences', 'save'] as const;

export default function LanguageScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const setLocaleOverride = useSettingsStore((state) => state.setLocaleOverride);
  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const preferences = useQuery({
    queryKey: preferencesKey,
    queryFn: () => fetchPreferences(getApiClient()),
    enabled: signedIn,
  });
  // The story languages the latest tap asked for, set synchronously in the tap handler, so a second
  // quick tap builds on the first even before React Query has applied the first one.
  const pendingLanguages = useRef<string[] | null>(null);
  const save = useMutation({
    mutationKey: SAVE_KEY,
    mutationFn: (change: PreferencesChange) => updatePreferences(getApiClient(), change),
    // Shown at once, so quick taps on several chips build on each other.
    onMutate: (change) => {
      queryClient.setQueryData<Preferences>(preferencesKey, (old) =>
        old ? { ...old, ...(change as Partial<Preferences>) } : old,
      );
    },
    onError: () => {
      pendingLanguages.current = null;
      void queryClient.invalidateQueries({ queryKey: preferencesKey });
    },
    onSuccess: (saved) => {
      // An older save finishing must not undo a newer tap that is still on its way.
      if (queryClient.isMutating({ mutationKey: SAVE_KEY }) <= 1) {
        queryClient.setQueryData(preferencesKey, saved);
        pendingLanguages.current = null;
      }
      void refreshMe(getApiClient()).catch(() => undefined);
    },
  });
  const deviceLocale = useDeviceLocale();
  const followsDevice = useFollowsDeviceLanguage();
  const chooseLanguage = (locale: SupportedLocale) => {
    setLocaleOverride(locale);
    void i18n.changeLanguage(locale);
    if (signedIn) {
      rememberAccountLanguage(locale, false);
      save.mutate({ ui_locale: locale });
    }
  };
  const followDevice = () => {
    setLocaleOverride(null);
    void i18n.changeLanguage(deviceLocale);
    if (signedIn) {
      rememberAccountLanguage(deviceLocale, true);
      save.mutate({ ui_locale: deviceLocale, ui_locale_automatic: true });
    }
  };
  const data = preferences.data;
  const device = deviceTimeZone();

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('languageSettings.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
          {t('languageSettings.language')}
        </Text>
        <View style={styles.chips} accessibilityRole="radiogroup">
          <Chip
            label={t('languageSettings.phoneLanguage', { language: LANGUAGE_NAMES[deviceLocale] })}
            onPress={followDevice}
            selected={followsDevice}
            accessibilityRole="radio"
            testID="language-device"
          />
          {SUPPORTED_LOCALES.map((locale) => (
            <Chip
              key={locale}
              label={LANGUAGE_NAMES[locale]}
              onPress={() => chooseLanguage(locale)}
              selected={!followsDevice && i18n.language === locale}
              accessibilityRole="radio"
              testID={`language-${locale}`}
            />
          ))}
        </View>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {t(followsDevice ? 'languageSettings.phoneLanguageHint' : 'languageSettings.chosenHint')}
        </Text>
        {signedIn && preferences.isPending ? <ActivityIndicator /> : null}
        {save.isError ? (
          <Notice tone="error" testID="language-error">
            {t('user.actionFailed')}
          </Notice>
        ) : null}
        {data ? (
          <>
            <LanguagesField
              label={t('languageSettings.contentLanguages')}
              hint={t('languageSettings.contentLanguagesHint')}
              value={data.content_languages}
              onChange={(next) => {
                // Apply this tap to the latest choice, not to what was on screen when it rendered:
                // a second quick tap may arrive before the first one re-rendered the chips.
                const shown = data.content_languages;
                const latest =
                  pendingLanguages.current ??
                  queryClient.getQueryData<Preferences>(preferencesKey)?.content_languages ??
                  shown;
                const added = next.filter((code) => !shown.includes(code));
                const removed = shown.filter((code) => !next.includes(code));
                const chosen = [
                  ...latest.filter((code) => !removed.includes(code)),
                  ...added.filter((code) => !latest.includes(code)),
                ];
                pendingLanguages.current = chosen;
                save.mutate({ content_languages: chosen });
              }}
              testID="content-languages"
            />
            {data.content_languages.length ? (
              <Chip
                label={t('languageSettings.allLanguages')}
                icon="globe-outline"
                onPress={() => {
                  pendingLanguages.current = [];
                  save.mutate({ content_languages: [] });
                }}
                testID="content-languages-all"
              />
            ) : null}
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {t('languageSettings.currency')}
            </Text>
            <View
              style={styles.chips}
              accessibilityRole="radiogroup"
              accessibilityLabel={t('languageSettings.currency')}
            >
              {[
                ...(CURRENCIES.some((code) => code === data.currency_code)
                  ? []
                  : [data.currency_code]),
                ...CURRENCIES,
              ].map((code) => (
                <Chip
                  key={code}
                  label={code}
                  onPress={() => save.mutate({ currency_code: code })}
                  selected={data.currency_code === code}
                  accessibilityRole="radio"
                  testID={`currency-${code}`}
                />
              ))}
            </View>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {t('languageSettings.currencyHint')}
            </Text>
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {t('languageSettings.timeZone')}
            </Text>
            <Text
              style={[theme.typography.body, { color: theme.colors.textPrimary }]}
              testID="time-zone"
            >
              {data.time_zone}
            </Text>
            {device && device !== data.time_zone ? (
              <Button
                label={t('languageSettings.useDeviceZone', { zone: device })}
                variant="secondary"
                onPress={() => save.mutate({ time_zone: device })}
                busy={save.isPending}
                testID="use-device-zone"
              />
            ) : null}
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {t('languageSettings.timeZoneHint')}
            </Text>
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {t('languageSettings.distance')}
            </Text>
            <View style={styles.chips} accessibilityRole="radiogroup">
              {(['km', 'mi'] as const).map((unit) => (
                <Chip
                  key={unit}
                  label={t(`languageSettings.units.${unit}`)}
                  onPress={() => save.mutate({ distance_unit: unit })}
                  selected={data.distance_unit === unit}
                  accessibilityRole="radio"
                  testID={`distance-${unit}`}
                />
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
