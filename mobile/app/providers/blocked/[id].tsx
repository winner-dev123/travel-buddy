import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { Avatar } from '@/features/feed/PostCard';
import { ServerFeature } from '@/features/flags/serverFlags';
import { listBlockedTravelers, providerKeys, unblockTraveler } from '@/features/providers/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** The travelers a provider's team blocked, newest first, each with a way to unblock (PROV-012).
 * Owners and managers only; the server says no to anyone else. */
export default function BlockedTravelersScreen() {
  return (
    <ServerFeature anyOf={['provider_marketplace']}>
      <BlockedTravelers />
    </ServerFeature>
  );
}

function BlockedTravelers() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const list = useInfiniteQuery({
    queryKey: providerKeys.blocked(id),
    queryFn: ({ pageParam }) => listBlockedTravelers(getApiClient(), id, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
  });
  const unblock = useMutation({
    mutationFn: (userId: string) => unblockTraveler(getApiClient(), id, userId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: providerKeys.blocked(id) }),
  });
  const rows = (list.data?.pages ?? []).flatMap((page) => page.data);
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('providers.blocked.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('providers.blocked.intro')}
        </Text>
        {list.isError ? (
          <Notice tone="error" testID="blocked-error">
            {t('providers.blocked.failed')}
          </Notice>
        ) : null}
        {list.isSuccess && rows.length === 0 ? (
          <Notice tone="info" testID="blocked-empty">
            {t('providers.blocked.empty')}
          </Notice>
        ) : null}
        {rows.map((row) => (
          <View
            key={row.user.id}
            style={[styles.row, { borderColor: theme.colors.divider }]}
            testID={`blocked-${row.user.id}`}
          >
            <Avatar user={row.user} size={36} />
            <View style={styles.fill}>
              <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                {row.user.display_name}
              </Text>
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('providers.blocked.since', { date: day(row.blocked_at) })}
              </Text>
            </View>
            <Button
              label={t('messages.unblockTraveler')}
              variant="secondary"
              icon="lock-open-outline"
              onPress={() => unblock.mutate(row.user.id)}
              busy={unblock.isPending && unblock.variables === row.user.id}
              testID={`blocked-unblock-${row.user.id}`}
            />
          </View>
        ))}
        {unblock.isError ? <Notice tone="error">{t('providers.actions.failed')}</Notice> : null}
        {list.hasNextPage ? (
          <Button
            label={t('providers.blocked.more')}
            variant="ghost"
            onPress={() => void list.fetchNextPage()}
            busy={list.isFetchingNextPage}
            testID="blocked-more"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
  },
});
