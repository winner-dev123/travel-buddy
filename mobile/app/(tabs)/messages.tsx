import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { FeatureGate } from '@/components/FeatureGate';
import { ServerFeature } from '@/features/flags/serverFlags';
import { Button, Notice } from '@/components/Form';
import { OfflineBadge } from '@/components/OnlineOnlyBadge';
import { ScreenTitle } from '@/components/ScreenTitle';
import {
  accountKeys,
  fetchInboxNotifications,
  listConnectionRequests,
  listFollowRequests,
  markNotificationsRead,
  type AppNotification,
} from '@/features/account/api';
import { Avatar } from '@/features/feed/PostCard';
import { timeAgo } from '@/features/feed/time';
import { groupKeys, listMyInvitations } from '@/features/groups/api';
import {
  listConversations,
  messageKeys,
  POLL_INBOX_MS,
  type Conversation,
} from '@/features/messages/api';
import { InboxNotification, requestActionOf } from '@/features/messages/InboxNotification';
import { notificationRoute } from '@/features/push/push';
import { useScreenFocused } from '@/query/polling';
import { useAppTheme } from '@/theme/useAppTheme';

/** One line of the inbox: a chat, or a notification (NOTIF-001: everything lands here). */
type InboxRow =
  | { kind: 'chat'; key: string; at: number; item: Conversation }
  | { kind: 'note'; key: string; at: number; item: AppNotification };

const timeOf = (value: string | null | undefined) => (value ? Date.parse(value) || 0 : 0);

/** Chats and notifications, newest first. */
export function inboxRows(
  conversations: readonly Conversation[],
  notifications: readonly AppNotification[],
): InboxRow[] {
  return [
    ...conversations.map((item): InboxRow => ({
      kind: 'chat',
      key: `chat-${item.id}`,
      at: timeOf(item.last_message_at ?? item.created_at),
      item,
    })),
    ...notifications.map((item): InboxRow => ({
      kind: 'note',
      key: `note-${item.id}`,
      at: timeOf(item.created_at),
      item,
    })),
  ].sort((a, b) => b.at - a.at);
}

/** SCR-080 Messages: chats (direct, group, provider) and every notification, newest first. */
export default function MessagesScreen() {
  const status = useSessionStore((state) => state.status);
  return (
    <FeatureGate feature="messaging">
      <ServerFeature anyOf={['direct_messages', 'travel_groups']}>
        {status === 'signed_in' ? <Inbox /> : <SignedOut restoring={status === 'restoring'} />}
      </ServerFeature>
    </FeatureGate>
  );
}

/** Guests have no inbox: invite them to sign in instead of asking the API and failing. */
function SignedOut({ restoring }: { restoring: boolean }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <View style={{ padding: theme.spacing[4], gap: theme.spacing[4] }}>
        <ScreenTitle brand title={t('messages.title')} />
        {restoring ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : (
          <View style={{ gap: theme.spacing[4] }} testID="messages-signed-out">
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {t('messages.signedOutBody')}
            </Text>
            <Button
              label={t('account.goToSignIn')}
              onPress={() => router.push('/sign-in')}
              testID="messages-sign-in"
            />
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

function Preview({ conversation }: { conversation: Conversation }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const me = useSessionStore((state) => state.me?.account.id);
  const last = conversation.last_message;
  const text = !last
    ? ''
    : last.deleted
      ? t('messages.deleted')
      : last.kind === 'image' && !last.snippet
        ? t('messages.photo')
        : last.kind === 'gift'
          ? `🎁 ${t('messages.giftPreview')}`
          : last.kind === 'voice'
            ? `🎤 ${t('messages.voicePreview')}`
            : (last.snippet ?? '');
  return (
    <Text
      numberOfLines={1}
      style={[
        theme.typography.body,
        {
          color: conversation.unread_count ? theme.colors.textPrimary : theme.colors.textSecondary,
        },
      ]}
    >
      {last && last.sender_id === me && !last.deleted ? t('messages.you', { text }) : text}
    </Text>
  );
}

function Inbox() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  // Only while the tab is on screen: the unread badge has its own, slower poll.
  const focused = useScreenFocused();
  const inbox = useQuery({
    queryKey: messageKeys.inbox,
    queryFn: () => listConversations(getApiClient()),
    refetchInterval: focused ? POLL_INBOX_MS : false,
  });
  const conversations = inbox.data?.data ?? [];
  const queryClient = useQueryClient();
  const notifications = useQuery({
    queryKey: accountKeys.inboxNotifications,
    queryFn: () => fetchInboxNotifications(getApiClient()),
    refetchInterval: focused ? POLL_INBOX_MS : false,
  });
  const notes = notifications.data ?? [];
  // Requests that still wait for an answer, so answered ones lose their buttons.
  const has = (type: string) => notes.some((item) => item.type === type);
  const connectionRequests = useQuery({
    queryKey: accountKeys.requests('incoming'),
    queryFn: () => listConnectionRequests(getApiClient(), 'incoming'),
    enabled: has('connection_request'),
  });
  const followRequests = useQuery({
    queryKey: accountKeys.followRequests,
    queryFn: () => listFollowRequests(getApiClient()),
    enabled: has('follow_request'),
  });
  const invitations = useQuery({
    queryKey: groupKeys.invitations,
    queryFn: () => listMyInvitations(getApiClient()),
    enabled: has('group_invitation'),
  });
  const pending = (item: AppNotification): boolean => {
    const action = requestActionOf(item);
    if (!action) return false;
    // Until a list has loaded (or when it can't), offer the answer: a stale one says so.
    switch (action.kind) {
      case 'connection':
        return connectionRequests.data
          ? connectionRequests.data.data.some((request) => request.id === action.id)
          : true;
      case 'follow':
        return followRequests.data
          ? followRequests.data.data.some((person) => person.id === action.userId)
          : true;
      case 'invitation':
        return invitations.data
          ? invitations.data.data.some((invitation) => invitation.id === action.id)
          : true;
      case 'join':
        return true;
    }
  };
  // Seen here counts as read, like on the notification screen (the badge drops at once).
  const unreadIds = focused
    ? notes.filter((item) => item.read_at === null).map((item) => item.id)
    : [];
  const unreadKey = unreadIds.join(',');
  useEffect(() => {
    if (!unreadKey) return;
    void markNotificationsRead(getApiClient(), unreadKey.split(','))
      .then(() => {
        queryClient.setQueryData(accountKeys.inboxUnread, 0);
        void queryClient.invalidateQueries({ queryKey: accountKeys.unread });
      })
      .catch(() => undefined); // still unread next time
  }, [unreadKey, queryClient]);
  const openNote = (item: AppNotification) => {
    const route = notificationRoute(item.entity_type, item.entity_id, item.type);
    if (route) router.push(route);
  };
  const rows = inboxRows(conversations, notes);
  const nameOf = (item: Conversation) =>
    item.title ?? item.counterpart?.display_name ?? t('messages.deletedUser');
  const faceOf = (item: Conversation) =>
    item.counterpart ??
    (item.title ? { id: item.id, handle: '', display_name: item.title, avatar: null } : null);
  const open = (item: Conversation) =>
    router.push({ pathname: '/chat/[id]', params: { id: item.id } });

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <FlatList<InboxRow>
        data={rows}
        keyExtractor={(row) => row.key}
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[2] }}
        refreshControl={
          <RefreshControl
            refreshing={inbox.isRefetching}
            onRefresh={() => {
              void inbox.refetch();
              void notifications.refetch();
            }}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
            progressBackgroundColor={theme.colors.surfaceRaised}
          />
        }
        ListHeaderComponent={
          <View style={{ paddingBottom: theme.spacing[3], gap: theme.spacing[4] }}>
            <ScreenTitle brand title={t('messages.title')} />
            <OfflineBadge testID="messages-offline" />
            {conversations.length > 1 ? (
              // The most recent chats as a row of faces (design package), unread ones badged.
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: theme.spacing[4] }}
                testID="messages-recent"
              >
                {conversations.slice(0, 10).map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => open(item)}
                    accessibilityRole="button"
                    accessibilityLabel={nameOf(item)}
                    style={styles.face}
                    testID={`messages-recent-${item.id}`}
                  >
                    <View>
                      <Avatar user={faceOf(item)} size={56} ring />
                      {item.unread_count ? (
                        <View style={[styles.faceBadge, { backgroundColor: theme.colors.primary }]}>
                          <Text
                            style={[theme.typography.caption, { color: theme.colors.onPrimary }]}
                          >
                            {item.unread_count > 9 ? '9+' : item.unread_count}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[theme.typography.caption, { color: theme.colors.textPrimary }]}
                    >
                      {nameOf(item).split(' ')[0]}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          inbox.isPending && notifications.isPending ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : inbox.isError && notifications.isError ? (
            <Notice tone="error">{t('messages.loadFailed')}</Notice>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textSecondary }]}
              testID="messages-empty"
            >
              {t('messages.empty')}
            </Text>
          )
        }
        renderItem={({ item: row }) => {
          if (row.kind === 'note') {
            return (
              <InboxNotification item={row.item} pending={pending(row.item)} onOpen={openNote} />
            );
          }
          const item = row.item;
          const name = nameOf(item);
          const when = item.last_message_at ? timeAgo(item.last_message_at, t, i18n.language) : '';
          return (
            <Pressable
              onPress={() => open(item)}
              accessibilityRole="button"
              accessibilityLabel={
                item.unread_count
                  ? `${name}, ${t('messages.unread', { count: item.unread_count })}`
                  : name
              }
              style={[styles.row, { borderBottomColor: theme.colors.divider }]}
              testID={`conversation-${item.id}`}
            >
              <Avatar user={faceOf(item)} size={48} ring={item.unread_count > 0} />
              <View style={styles.fill}>
                <View style={styles.top}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.fill,
                      theme.typography.bodyStrong,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {name}
                  </Text>
                  <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                    {when}
                  </Text>
                </View>
                <Preview conversation={item} />
              </View>
              {item.unread_count ? (
                <View
                  style={[styles.badge, { backgroundColor: theme.colors.primary }]}
                  testID={`conversation-unread-${item.id}`}
                >
                  <Text style={[theme.typography.caption, { color: theme.colors.onPrimary }]}>
                    {item.unread_count > 99 ? '99+' : item.unread_count}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  face: { width: 64, alignItems: 'center', gap: 6 },
  faceBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
