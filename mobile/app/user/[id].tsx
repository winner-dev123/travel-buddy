import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice } from '@/components/Form';
import {
  accountKeys,
  settleRequestNotifications,
  block,
  fetchProfile,
  fetchUserPosts,
  listConnectionRequests,
  removeConnection,
  respondToRequest,
  sendConnectionRequest,
  setFollowing,
} from '@/features/account/api';
import { ConnectComposer } from '@/features/account/ConnectComposer';
import { feedKeys } from '@/features/feed/api';
import { useRealtimeStore } from '@/features/realtime/store';
import { openDirect } from '@/features/messages/api';
import { Avatar, PostCard } from '@/features/feed/PostCard';
import type { Post } from '@/features/feed/types';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-025 Another traveller's profile: follow, connect with a note (SCR-135), remove the
 * connection (CONN-008), block, report, their badges and their stories. */
/** How often a profile with my request pending is re-read while realtime is down. */
export const PENDING_POLL_MS = 15_000;

export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const myId = useSessionStore((state) => state.me?.account.id);
  const live = useRealtimeStore((state) => state.status === 'online');
  const profile = useQuery({
    queryKey: accountKeys.profile(id),
    queryFn: () => fetchProfile(getApiClient(), id),
    // Without realtime, an accepted request would only show after leaving the screen.
    refetchInterval: (query) =>
      !live && query.state.data?.relationship === 'request_pending' ? PENDING_POLL_MS : false,
  });
  const restricted = profile.data?.is_restricted ?? true;
  const posts = useQuery({
    queryKey: accountKeys.posts(id),
    queryFn: () => fetchUserPosts(getApiClient(), id),
    enabled: profile.isSuccess && !restricted,
  });
  const follow = useMutation({
    mutationFn: (next: boolean) => setFollowing(getApiClient(), id, next),
    onSuccess: (status) => {
      queryClient.setQueryData(accountKeys.profile(id), (old: typeof profile.data) =>
        old ? { ...old, follow_status: status } : old,
      );
      void queryClient.invalidateQueries({ queryKey: accountKeys.profile(id) });
    },
  });
  const message = useMutation({
    mutationFn: () => openDirect(getApiClient(), id),
    onSuccess: (conversation) =>
      router.push({ pathname: '/chat/[id]', params: { id: conversation.id } }),
  });
  const connectKey = useRef(getApiClient().newIdempotencyKey());
  const [composing, setComposing] = useState(false);
  const connect = useMutation({
    mutationFn: (note: string) =>
      sendConnectionRequest(getApiClient(), id, connectKey.current, 'profile', note),
    onSuccess: () => {
      setComposing(false);
      queryClient.setQueryData(accountKeys.profile(id), (old: typeof profile.data) =>
        old ? { ...old, relationship: 'request_pending', can_request_connection: false } : old,
      );
      void queryClient.invalidateQueries({ queryKey: accountKeys.requests('outgoing') });
    },
  });
  // Their request to me, answered right here instead of on another screen.
  const requestReceived = profile.data?.relationship === 'request_received';
  const incoming = useQuery({
    queryKey: accountKeys.requests('incoming'),
    queryFn: () => listConnectionRequests(getApiClient(), 'incoming'),
    enabled: requestReceived,
  });
  const theirRequest = incoming.data?.data.find((request) => request.requester.id === id);
  const respond = useMutation({
    mutationFn: (action: 'accept' | 'decline') =>
      respondToRequest(getApiClient(), theirRequest?.id ?? '', action),
    onSuccess: (_, action) => {
      queryClient.setQueryData(accountKeys.profile(id), (old: typeof profile.data) =>
        old
          ? {
              ...old,
              relationship: action === 'accept' ? 'connected' : 'none',
              can_message: action === 'accept' ? true : old.can_message,
            }
          : old,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountKeys.profile(id), exact: true });
      void queryClient.invalidateQueries({ queryKey: ['me', 'connection-requests'] });
      void queryClient.invalidateQueries({ queryKey: accountKeys.connections });
      // Answering settles their "wants to connect" notification.
      settleRequestNotifications(queryClient, id);
    },
  });
  const disconnect = useMutation({
    mutationFn: () => removeConnection(getApiClient(), id),
    onSuccess: () => {
      queryClient.setQueryData(accountKeys.profile(id), (old: typeof profile.data) =>
        old ? { ...old, relationship: 'none', can_message: false } : old,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountKeys.profile(id), exact: true });
      void queryClient.invalidateQueries({ queryKey: accountKeys.connections });
    },
  });
  const blockUser = useMutation({
    mutationFn: () => block(getApiClient(), id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: feedKeys.all });
      void queryClient.invalidateQueries({ queryKey: accountKeys.blocks });
      router.back();
    },
  });

  const data = profile.data;
  const isMe = myId === id;
  const canMessage = data?.relationship === 'connected' && data.can_message;
  const header = profile.isPending ? (
    <ActivityIndicator color={theme.colors.primary} />
  ) : !data ? (
    <Notice tone="error" testID="user-not-found">
      {t('user.notFound')}
    </Notice>
  ) : (
    <View style={{ gap: theme.spacing[3], paddingBottom: theme.spacing[3] }}>
      <View style={styles.header}>
        <Avatar user={data} size={72} ring />
        <View style={styles.fill}>
          <Text
            accessibilityRole="header"
            style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
          >
            {data.display_name}
          </Text>
          <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
            @{data.handle}
          </Text>
          {!isMe && data.relationship === 'connected' ? (
            <View
              style={[styles.chip, { backgroundColor: theme.colors.successSurface }]}
              testID="user-connected"
            >
              <Ionicons name="checkmark-circle" size={14} color={theme.colors.onSuccessSurface} />
              <Text style={[theme.typography.caption, { color: theme.colors.onSuccessSurface }]}>
                {t('user.connectedShort')}
              </Text>
            </View>
          ) : !isMe && data.relationship === 'request_pending' ? (
            <View
              style={[styles.chip, { backgroundColor: theme.colors.surface }]}
              testID="user-request-sent"
            >
              <Ionicons name="time-outline" size={14} color={theme.colors.textSecondary} />
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('user.requestSent')}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {data.bio ? (
        <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>{data.bio}</Text>
      ) : null}
      {data.counts ? (
        <View
          style={[
            styles.stats,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.divider,
              borderRadius: theme.radii.lg,
            },
          ]}
          testID="user-counts"
        >
          <Stat
            value={data.counts.posts.toLocaleString(i18n.language)}
            label={t('user.stories')}
            first
            testID="user-stories"
          />
          <Stat
            value={data.counts.followers.toLocaleString(i18n.language)}
            label={t('follows.followers')}
            onPress={
              restricted
                ? undefined
                : () =>
                    router.push({
                      pathname: '/user/follows',
                      params: { id: data.id, kind: 'followers' },
                    })
            }
            testID="user-followers"
          />
          <Stat
            value={data.counts.following.toLocaleString(i18n.language)}
            label={t('follows.following')}
            onPress={
              restricted
                ? undefined
                : () =>
                    router.push({
                      pathname: '/user/follows',
                      params: { id: data.id, kind: 'following' },
                    })
            }
            testID="user-following"
          />
        </View>
      ) : null}
      {data.badges?.length ? (
        <Pressable
          onPress={() => router.push({ pathname: '/user/badges', params: { id: data.id } })}
          accessibilityRole="link"
          accessibilityLabel={t('user.badgesLink', { count: data.badges.length })}
          style={styles.badges}
          testID="user-badges"
        >
          {data.badges.map((badge) => (
            <View
              key={badge.id}
              style={[styles.badge, { borderColor: theme.colors.divider }]}
              testID={`user-badge-${badge.key}`}
            >
              <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>
                {`🏅 ${badge.name}`}
              </Text>
            </View>
          ))}
          <Ionicons
            name="chevron-forward"
            size={16}
            color={theme.colors.textSecondary}
            style={styles.badgesMore}
          />
        </Pressable>
      ) : null}
      {restricted ? <Notice tone="info">{t('user.private')}</Notice> : null}
      {!isMe ? (
        <View style={{ gap: theme.spacing[3] }}>
          {/* The main actions side by side; once connected, writing to them comes first. */}
          <View style={styles.actions}>
            {canMessage ? (
              <View style={styles.fill}>
                <Button
                  label={t('user.message')}
                  icon="chatbubble-ellipses-outline"
                  onPress={() => message.mutate()}
                  busy={message.isPending}
                  testID="user-message"
                />
              </View>
            ) : null}
            <View style={styles.fill}>
              <Button
                label={
                  data.follow_status === 'following'
                    ? t('user.unfollow')
                    : data.follow_status === 'requested'
                      ? t('user.requested')
                      : t('user.follow')
                }
                icon={data.follow_status === 'none' ? 'add' : undefined}
                variant={data.follow_status === 'none' && !canMessage ? 'primary' : 'secondary'}
                onPress={() => follow.mutate(data.follow_status === 'none')}
                busy={follow.isPending}
                testID="user-follow"
              />
            </View>
            {data.relationship === 'request_received' ? null : data.relationship !== 'connected' &&
              data.relationship !== 'request_pending' &&
              data.can_request_connection ? (
              <View style={styles.fill}>
                <Button
                  label={t('user.connect')}
                  icon="person-add-outline"
                  variant="secondary"
                  onPress={() => {
                    // A new request: retrying this one reuses the key, a new one doesn't.
                    connectKey.current = getApiClient().newIdempotencyKey();
                    connect.reset();
                    setComposing(true);
                  }}
                  disabled={composing}
                  testID="user-connect"
                />
              </View>
            ) : null}
          </View>
          {composing &&
          data.relationship !== 'connected' &&
          data.relationship !== 'request_pending' ? (
            <ConnectComposer
              name={data.display_name}
              onSend={(note) => connect.mutate(note)}
              onCancel={() => setComposing(false)}
              busy={connect.isPending}
              testID="user-connect-composer"
            />
          ) : null}
          {data.relationship === 'request_received' ? (
            <View
              style={[
                styles.request,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.divider },
              ]}
              testID="user-respond"
            >
              <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
                {t('user.requestReceived', { name: data.display_name })}
              </Text>
              {theirRequest?.note ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {theirRequest.note}
                </Text>
              ) : null}
              <View style={styles.actions}>
                <View style={styles.fill}>
                  <Button
                    label={t('companions.accept')}
                    icon="checkmark"
                    onPress={() => respond.mutate('accept')}
                    busy={respond.isPending && respond.variables === 'accept'}
                    disabled={!theirRequest || respond.isPending}
                    testID="user-accept"
                  />
                </View>
                <View style={styles.fill}>
                  <Button
                    label={t('companions.decline')}
                    variant="secondary"
                    onPress={() => respond.mutate('decline')}
                    busy={respond.isPending && respond.variables === 'decline'}
                    disabled={!theirRequest || respond.isPending}
                    testID="user-decline"
                  />
                </View>
              </View>
              {respond.isError || incoming.isError ? (
                <Notice tone="error">{t('user.actionFailed')}</Notice>
              ) : null}
            </View>
          ) : null}
          {message.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
          {connect.isError ? (
            <Notice tone="error">
              {connect.error instanceof ApiProblem &&
              connect.error.code === 'connection_request_not_allowed'
                ? t('user.connectNotAllowed')
                : t('user.actionFailed')}
            </Notice>
          ) : null}
          {follow.isError || blockUser.isError || disconnect.isError ? (
            <Notice tone="error">{t('user.actionFailed')}</Notice>
          ) : null}
          {/* Safety actions: always there, but quieter than the ones above. */}
          <View style={styles.safety}>
            {data.relationship === 'connected' ? (
              <QuietAction
                icon="person-remove-outline"
                label={t('user.removeConnection')}
                busy={disconnect.isPending}
                onPress={() =>
                  Alert.alert(
                    t('user.removeConnectionTitle', { name: data.display_name }),
                    t('user.removeConnectionBody'),
                    [
                      { text: t('common.cancel'), style: 'cancel' },
                      {
                        text: t('user.removeConnection'),
                        style: 'destructive',
                        onPress: () => disconnect.mutate(),
                      },
                    ],
                  )
                }
                testID="user-remove-connection"
              />
            ) : null}
            <QuietAction
              icon="flag-outline"
              label={t('user.report')}
              onPress={() =>
                router.push({
                  pathname: '/report',
                  params: { type: 'user', target: id, name: data.display_name },
                })
              }
              testID="user-report"
            />
            <QuietAction
              icon="ban-outline"
              label={t('user.block')}
              busy={blockUser.isPending}
              onPress={() =>
                Alert.alert(
                  t('user.blockTitle', { name: data.display_name }),
                  t('user.blockBody'),
                  [
                    { text: t('common.cancel'), style: 'cancel' },
                    {
                      text: t('user.block'),
                      style: 'destructive',
                      onPress: () => blockUser.mutate(),
                    },
                  ],
                )
              }
              testID="user-block"
            />
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: data ? `@${data.handle}` : '' }} />
      <FlatList<Post>
        data={posts.data?.data ?? []}
        keyExtractor={(post) => post.id}
        ListHeaderComponent={header}
        ListEmptyComponent={
          data && !restricted && posts.isSuccess ? (
            <View style={styles.empty} testID="user-no-stories">
              <Ionicons name="images-outline" size={28} color={theme.colors.textSecondary} />
              <Text
                style={[
                  theme.typography.body,
                  styles.emptyText,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {isMe ? t('user.noStoriesMine') : t('user.noStories', { name: data.display_name })}
              </Text>
            </View>
          ) : undefined
        }
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            onOpen={(post) => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
          />
        )}
      />
    </SafeAreaView>
  );
}

/** A small text action with an icon (report, block). */
function QuietAction({
  icon,
  label,
  onPress,
  busy = false,
  testID,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  busy?: boolean;
  testID: string;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      hitSlop={8}
      style={({ pressed }) => [
        styles.quiet,
        { minHeight: theme.minTouchTarget, opacity: busy ? 0.5 : pressed ? 0.6 : 1 },
      ]}
      testID={testID}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.colors.textSecondary} />
      ) : (
        <Ionicons name={icon} size={16} color={theme.colors.textSecondary} />
      )}
      <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

/** One figure of the profile summary. With `onPress` it opens the list behind the number. */
function Stat({
  value,
  label,
  onPress,
  first = false,
  testID,
}: {
  value: string;
  label: string;
  onPress?: () => void;
  first?: boolean;
  testID: string;
}) {
  const theme = useAppTheme();
  const cell = [
    styles.stat,
    {
      minHeight: theme.minTouchTarget,
      paddingVertical: theme.spacing[3],
      borderLeftColor: theme.colors.divider,
      borderLeftWidth: first ? 0 : StyleSheet.hairlineWidth,
    },
  ];
  const content = (
    <>
      <Text style={[theme.typography.title2, { color: theme.colors.textPrimary }]}>{value}</Text>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{label}</Text>
    </>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`${value} ${label}`}
      style={cell}
      testID={testID}
    >
      {content}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={`${value} ${label}`} style={cell} testID={testID}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  stat: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  badgesMore: { marginLeft: 2 },
  badge: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 4 },
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  actions: { flexDirection: 'row', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 32 },
  emptyText: { textAlign: 'center' },
  safety: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 24 },
  request: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 16, gap: 12 },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
});
