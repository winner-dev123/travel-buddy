import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice, SwitchRow } from '@/components/Form';
import {
  assistantKeys,
  getAIPreferences,
  resetPreferences,
  setLearning,
  type AIPreferences,
  type LearnedPreference,
  type PlaceCategory,
} from '@/features/assistant/api';
import { useAppTheme } from '@/theme/useAppTheme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<LearnedPreference['kind'], IoniconName> = {
  likes_category: 'heart-outline',
  avoids_category: 'remove-circle-outline',
  interest: 'compass-outline',
  travel_style: 'airplane-outline',
};

/**
 * SCR-120 AI personalisation (AI-010): whether the assistant may learn from what I do
 * explicitly (saved places, trip edits, review ratings, my profile's interests), what it has
 * learned, and a reset. Off until the traveller turns it on (the `ai_personalization` consent).
 */
export default function AIPersonalisationScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const preferences = useQuery({
    queryKey: assistantKeys.preferences,
    queryFn: () => getAIPreferences(getApiClient()),
  });
  const store = (next: AIPreferences) => queryClient.setQueryData(assistantKeys.preferences, next);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setLearning(getApiClient(), enabled),
    onSuccess: store,
  });
  const reset = useMutation({
    mutationFn: () => resetPreferences(getApiClient()),
    onSuccess: store,
  });

  const data = preferences.data;
  const enabled = toggle.isPending ? Boolean(toggle.variables) : (data?.learning_enabled ?? false);
  const learned = (data?.items ?? []).filter((item) => item.source === 'learned');
  const profile = (data?.items ?? []).filter((item) => item.source === 'profile');

  const confirmReset = () =>
    Alert.alert(t('aiPersonalisation.resetTitle'), t('aiPersonalisation.resetBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('aiPersonalisation.reset'),
        style: 'destructive',
        onPress: () => reset.mutate(),
      },
    ]);

  const card = (items: LearnedPreference[], testID: string) => (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderAccent },
      ]}
      testID={testID}
    >
      {items.map((item, index) => (
        <PreferenceRow key={`${item.kind}-${item.value}`} item={item} first={index === 0} />
      ))}
    </View>
  );

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('aiPersonalisation.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[4] }}>
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('aiPersonalisation.intro')}
        </Text>
        {preferences.isPending ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : preferences.isError ? (
          <Notice tone="error">{t('aiPersonalisation.loadFailed')}</Notice>
        ) : (
          <>
            <View
              style={[
                styles.card,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.divider,
                  padding: theme.spacing[4],
                  gap: theme.spacing[2],
                },
              ]}
            >
              <SwitchRow
                label={t('aiPersonalisation.learn')}
                value={enabled}
                onValueChange={(value) => toggle.mutate(value)}
                testID="ai-learning-switch"
              />
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('aiPersonalisation.learnHint')}
              </Text>
            </View>
            {toggle.isError || reset.isError ? (
              <Notice tone="error">{t('aiPersonalisation.saveFailed')}</Notice>
            ) : null}

            {!enabled ? (
              <Notice tone="info" testID="ai-learning-off">
                {t('aiPersonalisation.off')}
              </Notice>
            ) : (
              <>
                <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
                  {t('aiPersonalisation.learned').toUpperCase()}
                </Text>
                {learned.length === 0 ? (
                  <Text
                    style={[theme.typography.body, { color: theme.colors.textSecondary }]}
                    testID="ai-learned-empty"
                  >
                    {t('aiPersonalisation.nothingYet')}
                  </Text>
                ) : (
                  card(learned, 'ai-learned-list')
                )}
                {data?.reset_at ? (
                  <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                    {t('aiPersonalisation.resetOn', {
                      date: new Date(data.reset_at).toLocaleDateString(),
                    })}
                  </Text>
                ) : null}

                <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
                  {t('aiPersonalisation.fromProfile').toUpperCase()}
                </Text>
                {profile.length > 0 ? card(profile, 'ai-profile-list') : null}
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {t('aiPersonalisation.profileHint')}
                </Text>
                <Button
                  label={t('aiPersonalisation.editProfile')}
                  variant="ghost"
                  icon="person-outline"
                  onPress={() => router.push('/settings/profile')}
                  testID="ai-edit-profile"
                />
                <Button
                  label={t('aiPersonalisation.reset')}
                  variant="secondary"
                  icon="refresh"
                  busy={reset.isPending}
                  disabled={learned.length === 0}
                  onPress={confirmReset}
                  testID="ai-reset"
                />
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const CATEGORIES: readonly PlaceCategory[] = [
  'attraction',
  'restaurant',
  'cafe',
  'bar',
  'museum',
  'beach',
  'trail',
  'viewpoint',
  'park',
  'market',
  'lodging',
  'transit_hub',
  'other',
];
const INTERESTS = [
  'food',
  'culture',
  'history',
  'nature',
  'hiking',
  'beaches',
  'nightlife',
  'art',
  'photography',
  'budget',
] as const;

function isCategory(value: string): value is PlaceCategory {
  return (CATEGORIES as readonly string[]).includes(value);
}

function isInterest(value: string): value is (typeof INTERESTS)[number] {
  return (INTERESTS as readonly string[]).includes(value);
}

function PreferenceRow({ item, first }: { item: LearnedPreference; first: boolean }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const category = item.kind === 'likes_category' || item.kind === 'avoids_category';
  const name =
    category && isCategory(item.value)
      ? t(`explore.categories.${item.value}`)
      : item.kind === 'interest' && isInterest(item.value)
        ? t(`onboarding.interests.${item.value}`)
        : item.value;
  const title =
    item.kind === 'likes_category'
      ? t('aiPersonalisation.likes', { name })
      : item.kind === 'avoids_category'
        ? t('aiPersonalisation.avoids', { name })
        : item.kind === 'interest'
          ? t('aiPersonalisation.interest', { name })
          : t('aiPersonalisation.style', { name });
  const evidence = [
    item.signals.saved_places > 0
      ? t('aiPersonalisation.signals.saved', { count: item.signals.saved_places })
      : null,
    item.signals.kept_items > 0
      ? t('aiPersonalisation.signals.kept', { count: item.signals.kept_items })
      : null,
    item.signals.removed_items > 0
      ? t('aiPersonalisation.signals.removed', { count: item.signals.removed_items })
      : null,
    item.signals.reviews > 0
      ? t('aiPersonalisation.signals.reviews', { count: item.signals.reviews })
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      accessible
      accessibilityLabel={[title, evidence].filter(Boolean).join(', ')}
      style={[
        styles.row,
        {
          minHeight: theme.minTouchTarget,
          padding: theme.spacing[4],
          gap: theme.spacing[3],
          borderTopColor: theme.colors.divider,
          borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
        },
      ]}
      testID={`ai-pref-${item.kind}-${item.value}`}
    >
      <Ionicons name={ICONS[item.kind]} size={20} color={theme.colors.primary} accessible={false} />
      <View style={styles.fill}>
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {title}
        </Text>
        {evidence ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {evidence}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
