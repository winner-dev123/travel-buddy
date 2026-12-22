import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { describeAuthError } from '@/auth/errors';
import { takeHomeRoute, useSessionStore } from '@/auth/sessionStore';
import { DiscoverySafetyNotice } from '@/components/DiscoverySafetyNotice';
import { FeatureGate } from '@/components/FeatureGate';
import { Button, Notice, SwitchRow, TextField } from '@/components/Form';
import { refreshMe, updateProfile } from '@/features/account/api';
import { ProfilePhotoEditor } from '@/features/account/ProfilePhoto';
import { CountryField, TravelStylesField } from '@/features/account/ProfileFields';
import { INTERESTS } from '@/features/account/profileOptions';
import { enableDiscovery } from '@/features/discovery/api';
import { DestinationPicker } from '@/features/explore/DestinationPicker';
import { requestLocationPermission } from '@/features/feed/location';
import { LocationPrimerContent } from '@/features/feed/LocationPrimer';
import type { DestinationSummary } from '@/features/feed/types';
import { useDeviceLocale, useFollowsDeviceLanguage } from '@/i18n/appLanguage';
import { SUPPORTED_LOCALES, type SupportedLocale } from '@/i18n/locales';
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
const STEPS = [
  'profile',
  'photo',
  'language',
  'country',
  'styles',
  'interests',
  'bio',
  'destination',
  'location',
  'discovery',
] as const;
type Step = (typeof STEPS)[number];
/** The display name and the language are needed; every other step can be skipped. */
const REQUIRED: ReadonlySet<Step> = new Set(['profile', 'language']);
const BIO_MAX = 300;
const DISCOVERY_POINTS = ['shared', 'never', 'expires', 'control'] as const;

function Choice({
  label,
  selected,
  onPress,
  role = 'checkbox',
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  role?: 'checkbox' | 'radio';
  testID?: string;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role}
      accessibilityState={{ checked: selected }}
      style={[
        styles.choice,
        {
          backgroundColor: selected ? theme.colors.primary : theme.colors.surface,
          borderColor: selected ? theme.colors.primary : theme.colors.borderStrong,
        },
      ]}
      testID={testID}
    >
      <Text
        style={[
          theme.typography.label,
          { color: selected ? theme.colors.onPrimary : theme.colors.textPrimary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A larger radio choice with a line of explanation. */
function Option({
  title,
  body,
  selected,
  onPress,
  testID,
}: {
  title: string;
  body: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${title}. ${body}`}
      style={[
        styles.option,
        {
          backgroundColor: theme.colors.surface,
          borderColor: selected ? theme.colors.primary : theme.colors.borderStrong,
          borderRadius: theme.radii.lg,
          padding: theme.spacing[4],
          gap: theme.spacing[1],
        },
      ]}
      testID={testID}
    >
      <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
        {title}
      </Text>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{body}</Text>
    </Pressable>
  );
}

/**
 * SCR-010 Onboarding (PROF-001/002): name, photo, language, home country, travel styles,
 * interests, bio, destination, the location primer (SCR-015) and whether other travelers can
 * find you, then the feed. Only the name and the language are required; discovery stays off
 * unless chosen here, with its safety guidance and consent.
 */
export default function OnboardingScreen() {
  return (
    <FeatureGate feature="onboarding">
      <OnboardingWizard />
    </FeatureGate>
  );
}

function OnboardingWizard() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const me = useSessionStore((state) => state.me);
  const setLocaleOverride = useSettingsStore((state) => state.setLocaleOverride);
  const localeOverride = useSettingsStore((state) => state.localeOverride);
  const deviceLocale = useDeviceLocale();
  const followsDevice = useFollowsDeviceLanguage();
  const [index, setIndex] = useState(0);
  const [displayName, setDisplayName] = useState(me?.profile.display_name ?? '');
  const [country, setCountry] = useState<string | null>(me?.profile.home_country_code ?? null);
  const [travelStyles, setTravelStyles] = useState<string[]>(me?.profile.travel_styles ?? []);
  const [interests, setInterests] = useState<string[]>([]);
  const [bio, setBio] = useState(me?.profile.bio ?? '');
  const [destination, setDestination] = useState<DestinationSummary | null>(null);
  const [location, setLocation] = useState<'idle' | 'granted' | 'denied'>('idle');
  const [discoverable, setDiscoverable] = useState(false);
  const [granularity, setGranularity] = useState<'city' | 'neighborhood'>('city');
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const step: Step = STEPS[index] ?? 'profile';
  const last = index === STEPS.length - 1;

  if (!me) {
    return (
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
        <View style={{ padding: theme.spacing[6], gap: theme.spacing[4] }}>
          <Notice tone="info">{t('onboarding.signInFirst')}</Notice>
          <Button label={t('account.goToSignIn')} onPress={() => router.replace('/sign-in')} />
        </View>
      </SafeAreaView>
    );
  }

  async function save(action: () => Promise<unknown>, next: () => void): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await action();
      next();
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setBusy(false);
    }
  }

  const advance = () => {
    setError(null);
    setIndex((i) => Math.min(i + 1, STEPS.length - 1));
  };
  const finish = (discover: boolean) =>
    save(
      async () => {
        const client = getApiClient();
        // Becoming discoverable needs the consent, recorded with the choice (DISC-001).
        if (discover) await enableDiscovery(client, granularity);
        await client.post('/v1/users/me/onboarding/complete');
        await refreshMe(client);
      },
      () => router.replace(takeHomeRoute()),
    );
  const onlyIf = (condition: boolean, action: () => Promise<unknown>) =>
    condition ? action() : Promise.resolve();

  const onNext = () => {
    const client = getApiClient();
    switch (step) {
      case 'profile':
        void save(() => updateProfile(client, { display_name: displayName.trim() }), advance);
        return;
      case 'photo':
        // The photo is saved as soon as it is picked.
        advance();
        return;
      case 'language':
        void save(
          () =>
            client.patch('/v1/users/me/preferences', {
              // Unless a language was picked, the app keeps following the phone's.
              body: followsDevice
                ? { ui_locale: deviceLocale, ui_locale_automatic: true }
                : { ui_locale: localeOverride ?? i18n.language },
            }),
          advance,
        );
        return;
      case 'country':
        void save(
          () => onlyIf(!!country, () => updateProfile(client, { home_country_code: country })),
          advance,
        );
        return;
      case 'styles':
        void save(
          () =>
            onlyIf(travelStyles.length > 0, () =>
              updateProfile(client, { travel_styles: travelStyles }),
            ),
          advance,
        );
        return;
      case 'interests':
        void save(
          () => onlyIf(interests.length > 0, () => updateProfile(client, { interests })),
          advance,
        );
        return;
      case 'bio':
        void save(
          () => onlyIf(!!bio.trim(), () => updateProfile(client, { bio: bio.trim() })),
          advance,
        );
        return;
      case 'destination':
        void save(
          () =>
            onlyIf(!!destination, () =>
              client.put('/v1/users/me/browse-destination', {
                body: { destination_id: destination?.id },
              }),
            ),
          advance,
        );
        return;
      case 'location':
        // This step is the primer: the OS asks next, and the answer is the traveller's.
        void save(async () => {
          const granted = await requestLocationPermission({ primer: false });
          setLocation(granted ? 'granted' : 'denied');
        }, advance);
        return;
      case 'discovery':
        void finish(discoverable);
    }
  };
  const onSkip = () => (last ? void finish(false) : advance());

  const title = (text: string, hint: string) => (
    <View style={{ gap: theme.spacing[2] }}>
      <Text
        accessibilityRole="header"
        style={[theme.typography.title1, { color: theme.colors.textPrimary }]}
      >
        {text}
      </Text>
      <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>{hint}</Text>
    </View>
  );

  const nextLabel =
    step === 'location'
      ? t('onboarding.locationAllow')
      : last
        ? t('onboarding.finish')
        : t('onboarding.next');

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[6], gap: theme.spacing[5] }}
        keyboardShouldPersistTaps="handled"
        testID={`onboarding-${step}`}
      >
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="onboarding-progress"
        >
          {t('onboarding.progress', { current: index + 1, total: STEPS.length })}
        </Text>
        {step === 'profile' ? (
          <>
            {title(t('onboarding.profileTitle'), t('onboarding.profileHint'))}
            <TextField
              label={t('account.displayName')}
              value={displayName}
              onChangeText={setDisplayName}
              maxLength={50}
              testID="onboarding-display-name"
            />
          </>
        ) : null}
        {step === 'photo' ? (
          <>
            {title(t('onboarding.photoTitle'), t('onboarding.photoHint'))}
            <ProfilePhotoEditor me={me} testID="onboarding-photo" />
          </>
        ) : null}
        {step === 'language' ? (
          <>
            {title(t('onboarding.languageTitle'), t('onboarding.languageHint'))}
            <View style={styles.wrap} accessibilityRole="radiogroup">
              <Choice
                label={t('languageSettings.phoneLanguage', {
                  language: LANGUAGE_NAMES[deviceLocale],
                })}
                selected={followsDevice}
                onPress={() => {
                  setLocaleOverride(null);
                  void i18n.changeLanguage(deviceLocale);
                }}
                testID="onboarding-language-device"
              />
              {SUPPORTED_LOCALES.map((locale) => (
                <Choice
                  key={locale}
                  label={LANGUAGE_NAMES[locale]}
                  selected={!followsDevice && i18n.language === locale}
                  onPress={() => {
                    setLocaleOverride(locale);
                    void i18n.changeLanguage(locale);
                  }}
                  testID={`onboarding-language-${locale}`}
                />
              ))}
            </View>
          </>
        ) : null}
        {step === 'country' ? (
          <>
            {title(t('onboarding.countryTitle'), t('onboarding.countryHint'))}
            <CountryField value={country} onChange={setCountry} testID="onboarding-home-country" />
          </>
        ) : null}
        {step === 'styles' ? (
          <>
            {title(t('onboarding.stylesTitle'), t('onboarding.stylesHint'))}
            <TravelStylesField
              value={travelStyles}
              onChange={setTravelStyles}
              testID="onboarding-style"
            />
          </>
        ) : null}
        {step === 'interests' ? (
          <>
            {title(t('onboarding.interestsTitle'), t('onboarding.interestsHint'))}
            <View style={styles.wrap}>
              {INTERESTS.map((interest) => {
                const selected = interests.includes(interest);
                return (
                  <Choice
                    key={interest}
                    label={t(`onboarding.interests.${interest}`)}
                    selected={selected}
                    onPress={() =>
                      setInterests((current) =>
                        selected ? current.filter((i) => i !== interest) : [...current, interest],
                      )
                    }
                    testID={`onboarding-interest-${interest}`}
                  />
                );
              })}
            </View>
          </>
        ) : null}
        {step === 'bio' ? (
          <>
            {title(t('onboarding.bioTitle'), t('onboarding.bioHint'))}
            <TextField
              label={t('account.bio')}
              value={bio}
              onChangeText={setBio}
              maxLength={BIO_MAX}
              multiline
              hint={t('account.bioHint', { count: BIO_MAX - bio.length })}
              testID="onboarding-bio-input"
            />
          </>
        ) : null}
        {step === 'destination' ? (
          <>
            {title(t('onboarding.destinationTitle'), t('onboarding.destinationHint'))}
            <DestinationPicker
              value={destination}
              onChange={setDestination}
              label={t('compose.searchPlace')}
              variant="destination"
              testID="onboarding-place"
            />
          </>
        ) : null}
        {step === 'location' ? <LocationPrimerContent /> : null}
        {step === 'discovery' ? (
          <>
            {location === 'denied' ? (
              <Notice tone="info" testID="onboarding-location-denied">
                {t('onboarding.locationDenied')}
              </Notice>
            ) : null}
            {title(t('onboarding.discoveryTitle'), t('onboarding.discoveryHint'))}
            <View style={{ gap: theme.spacing[3] }} accessibilityRole="radiogroup">
              <Option
                title={t('onboarding.discoveryHidden')}
                body={t('onboarding.discoveryHiddenBody')}
                selected={!discoverable}
                onPress={() => setDiscoverable(false)}
                testID="onboarding-discovery-hidden"
              />
              <Option
                title={t('onboarding.discoveryVisible')}
                body={t('onboarding.discoveryVisibleBody')}
                selected={discoverable}
                onPress={() => setDiscoverable(true)}
                testID="onboarding-discovery-visible"
              />
            </View>
            {discoverable ? (
              <View style={{ gap: theme.spacing[3] }} testID="onboarding-discovery-consent">
                {DISCOVERY_POINTS.map((point) => (
                  <Text
                    key={point}
                    style={[theme.typography.body, { color: theme.colors.textPrimary }]}
                  >
                    {`• ${t(`discovery.points.${point}`)}`}
                  </Text>
                ))}
                <DiscoverySafetyNotice />
                <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
                  {t('discovery.granularity')}
                </Text>
                <View style={styles.wrap} accessibilityRole="radiogroup">
                  {(['city', 'neighborhood'] as const).map((value) => (
                    <Choice
                      key={value}
                      role="radio"
                      label={t(`discovery.granularities.${value}`)}
                      selected={granularity === value}
                      onPress={() => setGranularity(value)}
                      testID={`onboarding-granularity-${value}`}
                    />
                  ))}
                </View>
                <SwitchRow
                  label={t('discovery.understand')}
                  value={understood}
                  onValueChange={setUnderstood}
                  testID="onboarding-discovery-understand"
                />
              </View>
            ) : null}
          </>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button
          label={nextLabel}
          onPress={onNext}
          busy={busy}
          disabled={
            (step === 'profile' && !displayName.trim()) ||
            (step === 'discovery' && discoverable && !understood)
          }
          testID="onboarding-next"
        />
        {!REQUIRED.has(step) ? (
          <Button
            label={step === 'location' ? t('onboarding.locationNotNow') : t('onboarding.skip')}
            variant="secondary"
            onPress={onSkip}
            disabled={busy}
            testID="onboarding-skip"
          />
        ) : null}
        {index > 0 ? (
          <Button
            label={t('onboarding.back')}
            variant="secondary"
            onPress={() => setIndex(index - 1)}
            testID="onboarding-back"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 44,
  },
  option: { borderWidth: 1 },
});
