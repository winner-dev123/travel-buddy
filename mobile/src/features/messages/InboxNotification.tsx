import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ApiProblem, getApiClient } from '@/api';
import { Button } from '@/components/Form';
import {
  accountKeys,
  answerFollowRequest,
  respondToRequest,
  type AppNotification,
} from '@/features/account/api';
import { notificationIcon } from '@/features/account/notificationIcons';
import { Avatar } from '@/features/feed/PostCard';
import { timeAgo } from '@/features/feed/time';
import { groupKeys, respondToInvitation, reviewJoinRequest } from '@/features/groups/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** A notification that asks for an answer, and how to give it. */
export type RequestAction =
  | { kind: 'connection'; id: string }
  | { kind: 'follow'; userId: string }
  | { kind: 'invitation'; id: string }
  | { kind: 'join'; groupId: string; requestId: string };

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

/** What a notification asks me to answer, if anything (friend, follow, group requests). */
export function requestActionOf(item: AppNotification): RequestAction | null {
  const data = item.data ?? {};
  switch (item.type) {
    case 'connection_request': {
      const id = text(data.request_id);
      return id ? { kind: 'connection', id } : null;
    }
    case 'follow_request':
      return item.actor ? { kind: 'follow', userId: item.actor.id } : null;
    case 'group_invitation': {
      const id = text(data.invitation_id);
      return id ? { kind: 'invitation', id } : null;
    }
    case 'group_join_request': {
      // Only the admins' copy names who asked; the asker's own outcome notice has no actor.
      const groupId = text(data.group_id);
      const requestId = text(data.request_id);
      return item.actor && groupId && requestId ? { kind: 'join', groupId, requestId } : null;
    }
    default:
      return null;
  }
}

function answer(action: RequestAction, accept: boolean): Promise<unknown> {
  const client = getApiClient();
  switch (action.kind) {
    case 'connection':
      return respondToRequest(client, action.id, accept ? 'accept' : 'decline');
    case 'follow':
      return answerFollowRequest(client, action.userId, accept);
    case 'invitation':
      return respondToInvitation(client, action.id, accept);
    case 'join':
      return reviewJoinRequest(client, action.groupId, action.requestId, accept);
  }
}

type Outcome = 'accepted' | 'declined' | 'gone';

/**
 * A notification in the Messages inbox (NOTIF-001): who and what, when, unread dot. A request
 * that's still open carries Accept / Decline right here; `pending` false means it was already
 * answered elsewhere, so only the notice shows.
 */
export function InboxNotification({
  item,
  pending,
  onOpen,
}: {
  item: AppNotification;
  pending: boolean;
  onOpen: (item: AppNotification) => void;
}) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const action = requestActionOf(item);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const respond = useMutation({
    mutationFn: (accept: boolean) => answer(action as RequestAction, accept),
    onSuccess: (_data, accept) => setOutcome(accept ? 'accepted' : 'declined'),
    onError: (error) => {
      // Withdrawn, expired or answered on another device: nothing left to answer.
      if (error instanceof ApiProblem && [404, 409, 410].includes(error.status)) {
        setOutcome('gone');
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: accountKeys.requests('incoming') });
      void queryClient.invalidateQueries({ queryKey: accountKeys.followRequests });
      void queryClient.invalidateQueries({ queryKey: groupKeys.invitations });
      void queryClient.invalidateQueries({ queryKey: accountKeys.connections });
    },
  });
  const unread = item.read_at === null;
  const when = timeAgo(item.created_at, t, i18n.language);
  const icon = notificationIcon(item.type);
  const failed = respond.isError && outcome === null;
  const accept = action?.kind === 'join' ? t('messages.inbox.approve') : t('messages.inbox.accept');

  return (
    <View
      style={[styles.row, { borderBottomColor: theme.colors.divider }]}
      testID={`inbox-notification-${item.id}`}
    >
      <Pressable
        onPress={() => onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={`${unread ? `${t('notifications.unread')}. ` : ''}${item.title}. ${item.body} ${when}`}
        style={styles.main}
      >
        {item.actor ? (
          <View>
            <Avatar user={item.actor} size={48} ring={unread} />
            <View
              style={[
                styles.badge,
                { backgroundColor: theme.colors.primary, borderColor: theme.colors.background },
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
              {item.title}
            </Text>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {when}
            </Text>
          </View>
          <Text
            numberOfLines={2}
            style={[
              theme.typography.body,
              { color: unread ? theme.colors.textPrimary : theme.colors.textSecondary },
            ]}
          >
            {item.body}
          </Text>
        </View>
        {unread ? (
          <View
            style={[styles.dot, { backgroundColor: theme.colors.primary }]}
            testID={`inbox-notification-unread-${item.id}`}
          />
        ) : null}
      </Pressable>
      {action && outcome ? (
        <Text
          style={[theme.typography.caption, styles.answer, { color: theme.colors.textSecondary }]}
          testID={`inbox-notification-outcome-${item.id}`}
        >
          {t(`messages.inbox.${outcome}`)}
        </Text>
      ) : action && pending ? (
        <View style={styles.answer}>
          <View style={styles.actions}>
            <View style={styles.fill}>
              <Button
                label={accept}
                onPress={() => respond.mutate(true)}
                busy={respond.isPending && respond.variables === true}
                disabled={respond.isPending}
                testID={`inbox-accept-${item.id}`}
              />
            </View>
            <View style={styles.fill}>
              <Button
                label={t('messages.inbox.decline')}
                variant="secondary"
                onPress={() => respond.mutate(false)}
                busy={respond.isPending && respond.variables === false}
                disabled={respond.isPending}
                testID={`inbox-decline-${item.id}`}
              />
            </View>
          </View>
          {failed ? (
            <Text
              style={[theme.typography.caption, { color: theme.colors.danger }]}
              testID={`inbox-notification-failed-${item.id}`}
            >
              {t('user.actionFailed')}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { paddingVertical: 10, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  main: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ring: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
  // Lined up with the text, past the 48 px face and its gap.
  answer: { marginLeft: 60, gap: 6 },
  actions: { flexDirection: 'row', gap: 8 },
});
