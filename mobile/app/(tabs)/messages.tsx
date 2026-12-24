import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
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
import { Avatar } from '@/features/feed/PostCard';
import { timeAgo } from '@/features/feed/time';
import {
  listConversations,
  messageKeys,
  POLL_INBOX_MS,
  type Conversation,
} from '@/features/messages/api';
import { useScreenFocused } from '@/query/polling';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-080 Messages: direct messages now; group chats and activities arrive with groups. */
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
      <FlatList<Conversation>
        data={conversations}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[2] }}
        refreshControl={
          <RefreshControl
            refreshing={inbox.isRefetching}
            onRefresh={() => void inbox.refetch()}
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
          inbox.isPending ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : inbox.isError ? (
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
        renderItem={({ item }) => {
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
