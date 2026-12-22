import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { describeAuthError } from '@/auth/errors';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { Chip } from '@/components/Chip';
import { Notice, SwitchRow } from '@/components/Form';
import { MenuGroup, MenuRow } from '@/components/MenuRow';
import { updatePrivacy, updateProfile } from '@/features/account/api';
import { useAppTheme } from '@/theme/useAppTheme';

type Privacy = Me['privacy'];
type PrivacyChange = Parameters<typeof updatePrivacy>[1];

/** SCR-110 Privacy center: private account, who sees the profile and trips, search-engine
 * indexing (PROF-004/007/008), who can send connection requests, read receipts and the default
 * location of new stories, then the other privacy settings in one place. */
export default function PrivacyScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const me = useSessionStore((state) => state.me);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!me) return null;
  const isPrivate = me.profile.account_visibility === 'private';

  async function run(change: () => Promise<unknown>): Promise<void> {
    setError(null);
    setSaving(true);
    try {
      await change();
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setSaving(false);
    }
  }

  const explain = (text: string) => (
    <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{text}</Text>
  );
  const change = (next: PrivacyChange) => void run(() => updatePrivacy(getApiClient(), next));
  const privacy = me.privacy;

  /** One setting with a few values, as chips (shown once the server has sent the setting). */
  function choices<K extends keyof Privacy & keyof PrivacyChange>(
    key: K,
    label: string,
    values: readonly NonNullable<PrivacyChange[K]>[],
    labelOf: (value: NonNullable<PrivacyChange[K]>) => string,
    hint?: string,
  ) {
    const current = privacy[key];
    if (current === undefined) return null;
    return (
      <View style={[styles.setting, { padding: theme.spacing[4] }]} testID={`privacy-${key}`}>
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {label}
        </Text>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
          {values.map((value) => (
            <Chip
              key={String(value)}
              label={labelOf(value)}
              selected={current === value}
              accessibilityRole="radio"
              onPress={() => {
                if (current !== value) change({ [key]: value } as PrivacyChange);
              }}
              testID={`privacy-${key}-${String(value)}`}
            />
          ))}
        </View>
        {hint ? explain(hint) : null}
      </View>
    );
  }

  function toggleRow(
    key: 'show_trips_on_profile' | 'read_receipts_enabled',
    label: string,
    hint: string,
  ) {
    const current = privacy[key];
    if (current === undefined) return null;
    return (
      <View style={[styles.setting, { padding: theme.spacing[4] }]}>
        <SwitchRow
          label={label}
          value={current}
          onValueChange={(value) => change({ [key]: value })}
          testID={`privacy-${key}`}
        />
        {explain(hint)}
      </View>
    );
  }

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('account.privacyHeading') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[5] }}>
        <View style={[styles.intro, { gap: theme.spacing[3] }]}>
          <Ionicons name="shield-checkmark-outline" size={32} color={theme.colors.primary} />
          <Text style={[theme.typography.body, styles.fill, { color: theme.colors.textSecondary }]}>
            {t('profileMenu.describe.privacy')}
          </Text>
        </View>
        <MenuGroup title={t('privacyCentre.profile')} icon="lock-closed-outline">
          <View style={[styles.setting, { padding: theme.spacing[4] }]}>
            <SwitchRow
              label={t('account.privateAccount')}
              value={isPrivate}
              onValueChange={(value) =>
                void run(() =>
                  updateProfile(getApiClient(), {
                    account_visibility: value ? 'private' : 'public',
                  }),
                )
              }
              testID="privacy-private-account"
            />
            {explain(t('account.privateAccountHint'))}
          </View>
          <View style={[styles.setting, { padding: theme.spacing[4] }]}>
            <SwitchRow
              label={t('account.searchIndexing')}
              value={me.privacy.search_engine_indexing}
              onValueChange={(value) =>
                void run(() => updatePrivacy(getApiClient(), { search_engine_indexing: value }))
              }
              testID="privacy-search-indexing"
            />
            {explain(
              isPrivate ? t('account.searchIndexingPrivate') : t('account.searchIndexingHint'),
            )}
          </View>
          {choices(
            'profile_visibility',
            t('privacyCentre.profileVisibility'),
            ['public', 'connections'],
            (value) => t(`privacyCentre.profileVisibilityValues.${value}`),
            t('privacyCentre.profileVisibilityHint'),
          )}
          {toggleRow(
            'show_trips_on_profile',
            t('privacyCentre.showTrips'),
            t('privacyCentre.showTripsHint'),
          )}
        </MenuGroup>
        <MenuGroup title={t('privacyCentre.connections')} icon="people-outline">
          {choices(
            'connection_requests_from',
            t('privacyCentre.connectionRequests'),
            ['everyone', 'shared_context', 'nobody'],
            (value) => t(`privacyCentre.connectionRequestsValues.${value}`),
            t('privacyCentre.connectionRequestsHint'),
          )}
          {toggleRow(
            'read_receipts_enabled',
            t('privacyCentre.readReceipts'),
            t('privacyCentre.readReceiptsHint'),
          )}
        </MenuGroup>
        <MenuGroup title={t('privacyCentre.stories')} icon="images-outline">
          {choices(
            'post_location_default',
            t('privacyCentre.postLocation'),
            ['none', 'destination', 'place'],
            (value) => t(`privacyCentre.postLocationValues.${value}`),
            t('privacyCentre.postLocationHint'),
          )}
        </MenuGroup>
        <MenuGroup title={t('privacyCentre.contact')} icon="chatbubbles-outline">
          <MenuRow
            icon="chatbubble-ellipses-outline"
            label={t('chatSettings.title')}
            onPress={() => router.push('/settings/chat')}
            testID="privacy-chat"
          />
          <MenuRow
            icon="shield-outline"
            label={t('safetyCenter.title')}
            onPress={() => router.push('/settings/safety')}
            testID="privacy-safety"
          />
          <MenuRow
            icon="ban-outline"
            label={t('account.blocked')}
            description={t('profileMenu.describe.blocked')}
            onPress={() => router.push('/settings/blocked')}
            testID="privacy-blocked"
          />
        </MenuGroup>
        <MenuGroup title={t('privacyCentre.data')} icon="server-outline">
          <MenuRow
            icon="download-outline"
            label={t('account.yourData')}
            onPress={() => router.push('/settings/data')}
            testID="privacy-data"
          />
          <MenuRow
            icon="phone-portrait-outline"
            label={t('sessions.title')}
            onPress={() => router.push('/settings/sessions')}
            testID="privacy-sessions"
          />
        </MenuGroup>
        {saving ? explain(t('account.saving')) : null}
        {error ? (
          <Notice tone="error" testID="privacy-error">
            {error}
          </Notice>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  intro: { flexDirection: 'row', alignItems: 'center' },
  setting: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
