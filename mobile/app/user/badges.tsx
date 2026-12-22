import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice } from '@/components/Form';
import { accountKeys, fetchBadges, type UserBadge } from '@/features/account/api';
import { useAppTheme } from '@/theme/useAppTheme';

const ICON_SIZE = 52;

/**
 * SCR-115 Badges and achievements (CHAL-012): a traveller's non-transferable badges, newest first.
 * My own badges from a challenge open that challenge.
 */
export default function BadgesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const myId = useSessionStore((state) => state.me?.account.id);
  const isMe = myId === id;
  const badges = useQuery({
    queryKey: accountKeys.badges(id),
    queryFn: () => fetchBadges(getApiClient(), id),
  });
  const data = badges.data ?? [];

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('challenges.badges.title') }} />
      <FlatList<UserBadge>
        data={data}
        keyExtractor={(item) => item.badge.id}
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        ListHeaderComponent={
          data.length > 0 ? (
            <Text
              style={[theme.typography.overline, { color: theme.colors.textSecondary }]}
              testID="badges-count"
            >
              {t('challenges.badges.count', { count: data.length })}
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <BadgeRow
            item={item}
            onOpen={
              isMe && item.source_type === 'challenge' && item.source_id
                ? () =>
                    router.push({
                      pathname: '/challenges/[id]',
                      params: { id: item.source_id ?? '' },
                    })
                : undefined
            }
          />
        )}
        ListEmptyComponent={
          badges.isPending ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : badges.isError ? (
            <View style={{ gap: theme.spacing[3] }}>
              <Notice tone="error" testID="badges-error">
                {t('challenges.badges.loadFailed')}
              </Notice>
              <Button
                label={t('common.retry')}
                variant="secondary"
                onPress={() => void badges.refetch()}
                testID="badges-retry"
              />
            </View>
          ) : (
            <View style={styles.empty} testID="badges-empty">
              <Ionicons name="ribbon-outline" size={32} color={theme.colors.textSecondary} />
              <Text
                style={[
                  theme.typography.body,
                  styles.center,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {isMe ? t('challenges.badges.emptyMine') : t('challenges.badges.empty')}
              </Text>
              {isMe ? (
                <Button
                  label={t('challenges.listTitle')}
                  variant="secondary"
                  icon="trophy-outline"
                  onPress={() => router.push('/challenges')}
                  testID="badges-challenges"
                />
              ) : null}
            </View>
          )
        }
      />
    </SafeAreaView>
  );
}

function BadgeRow({ item, onOpen }: { item: UserBadge; onOpen?: () => void }) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const icon = item.badge.icon?.status === 'ready' ? item.badge.icon.url : null;
  const earned = t('challenges.badges.earned', {
    date: new Date(item.awarded_at).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
  });
  const source =
    item.source_type === 'challenge'
      ? t('challenges.badges.fromChallenge')
      : t('challenges.badges.fromPlatform');
  const content = (
    <>
      <View
        style={[
          styles.icon,
          { backgroundColor: theme.colors.primaryMuted, borderColor: theme.colors.borderAccent },
        ]}
      >
        {icon ? (
          <Image source={{ uri: icon }} style={styles.image} accessible={false} />
        ) : (
          <Ionicons name="medal-outline" size={26} color={theme.colors.primary} />
        )}
      </View>
      <View style={[styles.fill, { gap: 2 }]}>
        <Text style={[theme.typography.title3, { color: theme.colors.textPrimary }]}>
          {item.badge.name}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {`${earned} · ${source}`}
        </Text>
      </View>
      {onOpen ? (
        <Ionicons name="chevron-forward" size={18} color={theme.colors.textSecondary} />
      ) : null}
    </>
  );
  const card = [
    styles.card,
    {
      backgroundColor: theme.colors.surface,
      borderColor: theme.colors.borderAccent,
      borderRadius: theme.radii.lg,
      padding: theme.spacing[4],
      gap: theme.spacing[3],
    },
  ];
  const label = `${item.badge.name}. ${earned}. ${source}`;
  return onOpen ? (
    <Pressable
      onPress={onOpen}
      accessibilityRole="link"
      accessibilityLabel={label}
      style={({ pressed }) => [...card, { opacity: pressed ? 0.8 : 1 }]}
      testID={`badge-${item.badge.key}`}
    >
      {content}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={label} style={card} testID={`badge-${item.badge.key}`}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { textAlign: 'center' },
  empty: { alignItems: 'center', gap: 12, paddingVertical: 32 },
  card: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: ICON_SIZE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  image: { width: ICON_SIZE, height: ICON_SIZE },
});
