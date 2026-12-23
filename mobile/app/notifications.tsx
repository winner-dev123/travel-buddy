import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useEffect, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Notice } from '@/components/Form';
import {
  accountKeys,
  fetchNotifications,
  markAllRead,
  type AppNotification,
} from '@/features/account/api';
import { Avatar } from '@/features/feed/PostCard';
import { timeAgo } from '@/features/feed/time';
import { PushBanner } from '@/features/push/PushBanner';
import { notificationRoute } from '@/features/push/push';
import { useAppTheme } from '@/theme/useAppTheme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/** One gold line icon per kind of notification; anything new falls back to the bell. */
const TYPE_ICONS: Record<string, IoniconName> = {
  connection_request: 'people-outline',
  connection_accepted: 'people-outline',
  new_message: 'chatbubble-ellipses-outline',
  group_invitation: 'people-circle-outline',
  group_announcement: 'megaphone-outline',
  group_join_request: 'person-add-outline',
  challenge_started: 'trophy-outline',
  challenge_result: 'trophy-outline',
  voice_room_started: 'mic-outline',
  coins_received: 'wallet-outline',
  post_reaction: 'heart-outline',
  post_comment: 'chatbubble-outline',
  new_follower: 'person-add-outline',
  follow_request: 'person-add-outline',
  moderation_notice: 'shield-checkmark-outline',
  subscription_notice: 'diamond-outline',
  ai_generation_ready: 'sparkles-outline',
  data_export_ready: 'download-outline',
  provider_invitation: 'compass-outline',
  provider_application: 'compass-outline',
  provider_inquiry: 'mail-outline',
  provider_inquiry_update: 'mail-outline',
  provider_review: 'star-outline',
};

/** SCR-120 Notification center (NOTIF-001). Opening it marks everything as read. */
export default function NotificationsScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: accountKeys.notifications,
    queryFn: () => fetchNotifications(getApiClient()),
  });

  const hasUnread = (list.data?.data ?? []).some((item) => item.read_at === null);
  useEffect(() => {
    if (!hasUnread) return;
    void markAllRead(getApiClient())
      .then(() => queryClient.setQueryData(accountKeys.unread, 0))
      .catch(() => undefined); // still unread next time; nothing to tell the user
  }, [hasUnread, queryClient]);

  const open = (item: AppNotification) => {
    const route = notificationRoute(item.entity_type, item.entity_id, item.type);
    if (route) router.push(route);
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('notifications.title') }} />
      <FlatList<AppNotification>
        data={list.data?.data ?? []}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={<PushBanner />}
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[2] }}
        refreshControl={
          <RefreshControl
            refreshing={list.isRefetching}
            onRefresh={() => void list.refetch()}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
            progressBackgroundColor={theme.colors.surfaceRaised}
          />
        }
        renderItem={({ item }) => {
          const unread = item.read_at === null;
          const when = timeAgo(item.created_at, t, i18n.language);
          const icon = TYPE_ICONS[item.type] ?? 'notifications-outline';
          return (
            <Pressable
              onPress={() => open(item)}
              accessibilityRole="button"
              accessibilityLabel={`${unread ? `${t('notifications.unread')}. ` : ''}${item.title}. ${item.body} ${when}`}
              style={({ pressed }) => [
                styles.item,
                {
                  padding: theme.spacing[3],
                  gap: theme.spacing[3],
                  borderRadius: theme.radii.lg,
                  backgroundColor:
                    unread || pressed ? theme.colors.surfaceRaised : theme.colors.surface,
                  borderColor: unread ? theme.colors.borderStrong : theme.colors.borderAccent,
                },
              ]}
              testID={`notification-${item.id}`}
            >
              {item.actor ? (
                // Who it's about, with what happened as a small badge.
                <View testID={`notification-actor-${item.id}`}>
                  <Avatar user={item.actor} size={48} />
                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor: theme.colors.primary,
                        borderColor: theme.colors.background,
                      },
                    ]}
                  >
                    <Ionicons name={icon} size={11} color={theme.colors.onPrimary} />
                  </View>
                </View>
              ) : (
                <View style={[styles.ring, { borderColor: theme.colors.primary }]}>
                  <Ionicons name={icon} size={22} color={theme.colors.primary} />
                </View>
              )}
              <View style={styles.text}>
                <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                  {item.title}
                </Text>
                <Text
                  style={[
                    theme.typography.body,
                    { color: unread ? theme.colors.textPrimary : theme.colors.textSecondary },
                  ]}
                >
                  {item.body}
                </Text>
                <Text
                  style={[
                    theme.typography.caption,
                    { color: unread ? theme.colors.primary : theme.colors.textSecondary },
                  ]}
                >
                  {when}
                </Text>
              </View>
              {unread ? (
                <View
                  style={[styles.dot, { backgroundColor: theme.colors.primary }]}
                  testID={`notification-unread-${item.id}`}
                />
              ) : null}
            </Pressable>
          );
        }}
        ListFooterComponent={
          list.data?.data.length ? (
            <Text
              style={[
                theme.typography.caption,
                styles.footer,
                { color: theme.colors.textSecondary, paddingVertical: theme.spacing[3] },
              ]}
              testID="notifications-caught-up"
            >
              {`✦  ${t('notifications.caughtUp')}  ✦`}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          list.isPending ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : list.isError ? (
            <Notice tone="error">{t('notifications.error')}</Notice>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textSecondary }]}
              testID="notifications-empty"
            >
              {t('notifications.empty')}
            </Text>
          )
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  item: { flexDirection: 'row', borderWidth: 1, alignItems: 'center' },
  ring: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: 2 },
  badge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  footer: { textAlign: 'center' },
});
