import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { usePathname } from 'expo-router';
import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { useBannerStore } from '@/components/InAppBanner';
import { accountKeys, inboxUnreadCount } from '@/features/account/api';
import type { UserSummary } from '@/features/feed/types';
import { useRealtimeStore } from '@/features/realtime/store';

import { listConversations, messageKeys, type Conversation } from './api';

/** How often the inbox is re-read in the background (the Messages tab polls faster itself). */
export const INBOX_WATCH_MS = 30_000;

/** A chat counts towards the badge unless it's muted. */
function counts(conversation: Conversation, now: number): boolean {
  if (conversation.notification_level === 'none') return false;
  return !conversation.muted_until || Date.parse(conversation.muted_until) <= now;
}

/** Unread messages in chats that aren't muted. */
export function unreadMessages(conversations: readonly Conversation[], now = Date.now()): number {
  return conversations.reduce(
    (sum, item) => sum + (counts(item, now) ? Math.max(0, item.unread_count) : 0),
    0,
  );
}

function useSignedIn(): boolean {
  return useSessionStore((state) => state.status === 'signed_in');
}

/** The inbox list, shared with the Messages tab (same query). */
function useInboxQuery(poll: boolean) {
  const signedIn = useSignedIn();
  const live = useRealtimeStore((state) => state.status === 'online');
  return useQuery({
    queryKey: messageKeys.inbox,
    queryFn: () => listConversations(getApiClient()),
    enabled: signedIn,
    refetchInterval: poll && signedIn && !live ? INBOX_WATCH_MS : false,
  });
}

function useInboxUnreadQuery(poll: boolean) {
  const signedIn = useSignedIn();
  const live = useRealtimeStore((state) => state.status === 'online');
  return useQuery({
    queryKey: accountKeys.inboxUnread,
    queryFn: () => inboxUnreadCount(getApiClient()),
    enabled: signedIn,
    refetchInterval: poll && signedIn && !live ? INBOX_WATCH_MS : false,
  });
}

/** The number on the Messages tab: unread messages plus unread notifications in the inbox. */
export function useMessagesBadge(): number {
  const signedIn = useSignedIn();
  const inbox = useInboxQuery(false);
  const notifications = useInboxUnreadQuery(false);
  if (!signedIn) return 0;
  return unreadMessages(inbox.data?.data ?? []) + (notifications.data ?? 0);
}

/** What a message says in one line of a banner. */
function previewOf(conversation: Conversation, t: TFunction): string {
  const last = conversation.last_message;
  if (!last) return '';
  if (last.deleted) return t('messages.deleted');
  if (last.kind === 'gift') return `🎁 ${t('messages.giftPreview')}`;
  if (last.kind === 'voice') return `🎤 ${t('messages.voicePreview')}`;
  if (last.kind === 'image' && !last.snippet) return t('messages.photo');
  return last.snippet ?? '';
}

/**
 * Keeps the inbox fresh in the background and slides a banner in when a new message arrives
 * (anywhere in the app except that chat). Chats that were already unread when the app opened
 * stay on the badge only. Mounted once, at the root.
 */
export function InboxWatch() {
  const { t } = useTranslation();
  const me = useSessionStore((state) => state.me?.account.id ?? null);
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const inbox = useInboxQuery(true);
  useInboxUnreadQuery(true);
  const show = useBannerStore((state) => state.show);
  // conversation id → newest message seq already seen; null until the first list arrives.
  const seen = useRef<Map<string, number> | null>(null);
  const where = useRef(pathname);
  useEffect(() => {
    where.current = pathname; // before the effect below, which reads it
  }, [pathname]);

  useEffect(() => {
    if (!me) seen.current = null; // signed out: the next account starts fresh
  }, [me]);

  useEffect(() => {
    const conversations = inbox.data?.data;
    if (!conversations || !me) return;
    const before = seen.current;
    const next = new Map(conversations.map((item) => [item.id, item.last_message?.seq ?? 0]));
    seen.current = next;
    if (!before) return; // the first look: nothing is "new" yet
    const now = Date.now();
    const arrived = conversations.filter((item) => {
      const last = item.last_message;
      return (
        last !== null &&
        last.sender_id !== me &&
        item.unread_count > 0 &&
        counts(item, now) &&
        last.seq > (before.get(item.id) ?? 0) &&
        where.current !== `/chat/${item.id}` &&
        where.current !== '/messages' // the inbox itself shows it
      );
    });
    const newest = arrived.sort(
      (a, b) => Date.parse(b.last_message_at ?? '') - Date.parse(a.last_message_at ?? ''),
    )[0];
    if (!newest) return;
    const sender: UserSummary | null =
      newest.counterpart ??
      (newest.title
        ? { id: newest.id, handle: '', display_name: newest.title, avatar: null }
        : null);
    show({
      id: `message:${newest.id}:${newest.last_message?.seq ?? 0}`,
      title: newest.title ?? newest.counterpart?.display_name ?? t('messages.someone'),
      body: previewOf(newest, t),
      user: sender,
      href: { pathname: '/chat/[id]', params: { id: newest.id } },
    });
  }, [inbox.data, me, show, t]);

  // A message push while the app is open: read the inbox now (its banner replaces the push's).
  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener((notification) => {
      const data = notification.request.content.data as { type?: string } | undefined;
      if (data?.type === 'new_message') {
        void queryClient.invalidateQueries({ queryKey: messageKeys.inbox, exact: true });
      }
    });
    return () => subscription.remove();
  }, [queryClient]);

  return null;
}
