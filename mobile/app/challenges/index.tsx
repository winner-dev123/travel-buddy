import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { UnderlineTabs } from '@/components/UnderlineTabs';
import {
  type Challenge,
  type ChallengeStatus,
  challengeKeys,
  listGroupChallenges,
} from '@/features/challenges/api';
import { KIND_ICONS } from '@/features/challenges/ContentEditor';
import { getGroup, groupKeys } from '@/features/groups/api';
import { useAppTheme } from '@/theme/useAppTheme';

type Shelf = 'live' | 'upcoming' | 'finished';
const SHELVES: readonly Shelf[] = ['live', 'upcoming', 'finished'];
const SHELF: Record<ChallengeStatus, Shelf> = {
  active: 'live',
  judging: 'live',
  draft: 'upcoming',
  scheduled: 'upcoming',
  completed: 'finished',
  cancelled: 'finished',
};

/** SCR-085 Group challenges (BL-5.08): published riddles for members; drafts and "New challenge"
 * for organizers (`challenges.manage`, premium-gated on the server). */
export default function ChallengesScreen() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const group = useQuery({
    queryKey: groupKeys.detail(groupId),
    queryFn: () => getGroup(getApiClient(), groupId),
  });
  const list = useQuery({
    queryKey: challengeKeys.group(groupId),
    queryFn: () => listGroupChallenges(getApiClient(), groupId),
  });
  const canManage = (group.data?.my_membership?.permissions ?? []).includes('challenges.manage');
  const challenges = list.data?.data ?? [];
  // Open on the first shelf that has something, until the reader picks one.
  const [chosen, setChosen] = useState<Shelf | null>(null);
  const shelf =
    chosen ?? SHELVES.find((value) => challenges.some((c) => SHELF[c.status] === value)) ?? 'live';
  const shown = challenges.filter((challenge) => SHELF[challenge.status] === shelf);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('challenges.listTitle') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <UnderlineTabs
          tabs={SHELVES.map((value) => ({
            value,
            label: t(`challenges.shelves.${value}`),
            testID: `challenges-shelf-${value}`,
          }))}
          selected={shelf}
          onSelect={setChosen}
        />
        {list.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {list.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
        {list.isSuccess && challenges.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('challenges.empty')}
          </Text>
        ) : null}
        {list.isSuccess && challenges.length > 0 && shown.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('challenges.shelfEmpty')}
          </Text>
        ) : null}
        {shown.map((challenge) => (
          <ChallengeCard
            key={challenge.id}
            challenge={challenge}
            locale={i18n.language}
            onPress={() =>
              router.push({ pathname: '/challenges/[id]', params: { id: challenge.id } })
            }
          />
        ))}
        {canManage ? (
          <Button
            label={t('challenges.new')}
            icon="add"
            onPress={() => router.push({ pathname: '/challenges/new', params: { groupId } })}
            testID="challenges-new"
          />
        ) : null}
        <Button
          label={t('challenges.myRewards')}
          variant="secondary"
          icon="ribbon-outline"
          onPress={() => router.push('/rewards')}
          testID="challenges-rewards"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

/** A game: its icon in a gold ring, the title, the kind and solo or team play, its state and
 * end, and what it gives. */
function ChallengeCard({
  challenge,
  locale,
  onPress,
}: {
  challenge: Challenge;
  locale: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const team = challenge.solving_mode === 'team';
  const live = SHELF[challenge.status] === 'live';
  const upcoming = SHELF[challenge.status] === 'upcoming';
  const reward = challenge.rewards[0]?.title ?? null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: live ? theme.colors.borderStrong : theme.colors.borderAccent,
          borderRadius: theme.radii.lg,
          padding: theme.spacing[3],
          gap: theme.spacing[3],
          opacity: pressed ? 0.85 : 1,
        },
      ]}
      testID={`challenge-${challenge.id}`}
    >
      <View
        style={[
          styles.ring,
          { borderColor: theme.colors.primary, backgroundColor: theme.colors.primaryMuted },
        ]}
      >
        <Ionicons name={KIND_ICONS[challenge.kind]} size={26} color={theme.colors.primary} />
      </View>
      <View style={styles.body}>
        <Text style={[theme.typography.title2, { color: theme.colors.textPrimary }]}>
          {challenge.title}
        </Text>
        <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
          {t(`challenges.kinds.${challenge.kind}`)} ·{' '}
          {t(team ? 'challenges.modes.team' : 'challenges.modes.individual')}
        </Text>
        <View style={styles.line}>
          <Text
            style={[
              theme.typography.caption,
              styles.chip,
              {
                backgroundColor: live ? theme.colors.primaryMuted : theme.colors.surfaceRaised,
                color: live ? theme.colors.onPrimaryMuted : theme.colors.textSecondary,
              },
            ]}
          >
            {t(`challenges.status.${challenge.status}`)}
          </Text>
          <Ionicons name="time-outline" size={14} color={theme.colors.textSecondary} />
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t(
              upcoming
                ? 'challenges.startsOn'
                : challenge.status === 'active'
                  ? 'challenges.endsOn'
                  : 'challenges.endedOn',
              {
                date: new Date(
                  upcoming ? challenge.starts_at : challenge.ends_at,
                ).toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
              },
            )}
          </Text>
        </View>
        {reward ? (
          <View style={styles.line}>
            <Ionicons name="ribbon-outline" size={15} color={theme.colors.primary} />
            <Text style={[theme.typography.caption, { color: theme.colors.onPrimaryMuted }]}>
              {reward}
            </Text>
          </View>
        ) : null}
        {challenge.prize_description ? (
          <View style={styles.line}>
            <Ionicons name="gift-outline" size={15} color={theme.colors.primary} />
            <Text
              style={[
                theme.typography.caption,
                styles.shrink,
                { color: theme.colors.textSecondary },
              ]}
            >
              {challenge.prize_description}
            </Text>
          </View>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={20} color={theme.colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { flexDirection: 'row', alignItems: 'center', borderWidth: 1 },
  ring: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  shrink: { flexShrink: 1 },
  chip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
});
