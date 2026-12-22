import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { describeAuthError } from '@/auth/errors';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice, TextField } from '@/components/Form';
import { updateProfile } from '@/features/account/api';
import { ProfilePhotoEditor } from '@/features/account/ProfilePhoto';
import { CountryField, LanguagesField, TravelStylesField } from '@/features/account/ProfileFields';
import { sameSet } from '@/features/account/profileOptions';
import { useAppTheme } from '@/theme/useAppTheme';

const BIO_MAX = 300;

/** SCR-101 Edit profile: photo, display name, bio, home country, travel styles and the languages
 * spoken (PROF-003). */
export default function EditProfileScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const me = useSessionStore((state) => state.me);
  const [displayName, setDisplayName] = useState(me?.profile.display_name ?? '');
  const [bio, setBio] = useState(me?.profile.bio ?? '');
  const [country, setCountry] = useState<string | null>(me?.profile.home_country_code ?? null);
  const [travelStyles, setTravelStyles] = useState<string[]>(me?.profile.travel_styles ?? []);
  const [languages, setLanguages] = useState<string[]>(me?.profile.languages_spoken ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!me) return null;

  const changes = {
    ...(displayName.trim() !== me.profile.display_name ? { display_name: displayName.trim() } : {}),
    ...((bio.trim() || null) !== me.profile.bio ? { bio: bio.trim() || null } : {}),
    ...(country !== (me.profile.home_country_code ?? null) ? { home_country_code: country } : {}),
    ...(!sameSet(travelStyles, me.profile.travel_styles ?? [])
      ? { travel_styles: travelStyles }
      : {}),
    ...(!sameSet(languages, me.profile.languages_spoken ?? [])
      ? { languages_spoken: languages }
      : {}),
  };
  const changed = Object.keys(changes).length > 0;

  async function save(): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await updateProfile(getApiClient(), changes);
      router.back();
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('account.editProfile') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[6], gap: theme.spacing[4] }}
        keyboardShouldPersistTaps="handled"
      >
        <ProfilePhotoEditor me={me} />
        <TextField
          label={t('account.displayName')}
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={50}
          testID="profile-display-name-input"
        />
        <TextField
          label={t('account.bio')}
          value={bio}
          onChangeText={setBio}
          maxLength={BIO_MAX}
          multiline
          hint={t('account.bioHint', { count: BIO_MAX - bio.length })}
          testID="profile-bio-input"
        />
        <CountryField value={country} onChange={setCountry} testID="profile-country" />
        <TravelStylesField
          label={t('account.travelStyles')}
          value={travelStyles}
          onChange={setTravelStyles}
          testID="profile-styles"
        />
        <LanguagesField
          label={t('account.languagesSpoken')}
          value={languages}
          onChange={setLanguages}
          testID="profile-languages"
        />
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button
          label={t('account.save')}
          onPress={() => void save()}
          busy={busy}
          disabled={!displayName.trim() || !changed}
          testID="profile-save"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
