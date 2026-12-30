import type { ApiClient } from '@/api';
import type { MediaRef, Page, UserSummary } from '@/features/feed/types';

import type { GiftCode, GiftEffect } from './gifts';

/** Contract `MessagePreview`. */
export interface MessagePreview {
  id: string;
  seq: number;
  sender_id: string | null;
  kind: 'text' | 'image' | 'system' | 'announcement' | 'gift' | 'voice';
  snippet: string | null;
  deleted: boolean;
  created_at: string;
}

export type SendRestriction =
  | 'connection_required'
  | 'blocked'
  | 'member_restricted'
  | 'chat_admins_only'
  | 'archived'
  | 'provider_unavailable';

/** Contract `Conversation`. */
export interface Conversation {
  id: string;
  kind: 'direct' | 'group' | 'challenge_team' | 'provider';
  title: string | null;
  group_id?: string | null;
  /** Provider chats (ADR-0036): the guide or company this thread is with. */
  provider_id?: string | null;
  counterpart: UserSummary | null;
  last_message: MessagePreview | null;
  last_seq: number;
  unread_count: number;
  read_through_seq: number;
  delivered_through_seq: number;
  peer_read_through_seq?: number | null;
  peer_delivered_through_seq?: number | null;
  muted_until: string | null;
  notification_level: 'all' | 'mentions' | 'none';
  can_send: boolean;
  send_restriction: SendRestriction | null;
  created_at: string;
  last_message_at: string | null;
}

/** Contract `Message`. */
export interface Message {
  id: string;
  conversation_id: string;
  seq: number;
  client_message_id?: string | null;
  sender: UserSummary | null;
  kind: MessagePreview['kind'];
  body: string | null;
  /** DM-016: gift messages only; `opened_at` stays null until the recipient unwraps it. */
  gift?: MessageGift | null;
  attachments: MediaRef[];
  reply_to: MessagePreview | null;
  /** Group chats: the thread this message replies in, and how many replies it has itself. */
  thread_root_id?: string | null;
  thread_reply_count?: number;
  /** GCHAT-002: the members this message @mentions (never the sender). */
  mentions?: string[];
  reactions: { emoji: string; count: number; reacted_by_me: boolean }[];
  pinned: boolean;
  moderation_state: 'visible' | 'removed_by_moderator' | 'removed_by_admin';
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
}

/**
 * Contract `MessageGift`. The code and effect are strings so ones added later still parse; the
 * effect is missing from servers older than gift effects (it then plays petals).
 */
export interface MessageGift {
  code: GiftCode | (string & {});
  effect?: GiftEffect | (string & {});
  opened_at: string | null;
}

export interface MessageList {
  /** Other members writing right now (newest page only), for apps without the live socket. */
  typing?: string[];
  data: Message[];
  page: { has_more: boolean; oldest_seq: number | null; newest_seq: number | null };
}

/**
 * Polling intervals for the REST fallback (ADR-0023): the staging API runs on serverless
 * functions without WebSockets, so open screens refresh on a timer and push covers the rest.
 */
export const POLL_INBOX_MS = 15_000;
export const POLL_CHAT_MS = 4_000;

export const messageKeys = {
  inbox: ['messages', 'inbox'] as const,
  conversation: (id: string) => ['messages', 'conversation', id] as const,
  history: (id: string) => ['messages', 'history', id] as const,
  pins: (id: string) => ['messages', 'pins', id] as const,
  thread: (id: string, rootId: string) => ['messages', 'thread', id, rootId] as const,
};

export function listConversations(client: ApiClient): Promise<Page<Conversation>> {
  return client.get<Page<Conversation>>('/v1/conversations', { query: { limit: 50 } });
}

export function openDirect(client: ApiClient, userId: string): Promise<Conversation> {
  return client.post<Conversation>('/v1/conversations', {
    body: { kind: 'direct', user_id: userId },
  });
}

export function getConversation(client: ApiClient, id: string): Promise<Conversation> {
  return client.get<Conversation>(`/v1/conversations/${id}`);
}

export function listMessages(client: ApiClient, id: string): Promise<MessageList> {
  return client.get<MessageList>(`/v1/conversations/${id}/messages`, { query: { limit: 50 } });
}

/** Idempotent on `clientMessageId` (DM-005): a retry returns the stored message. */
export function sendMessage(
  client: ApiClient,
  id: string,
  clientMessageId: string,
  body: string,
  replyToId?: string,
  attachmentIds: string[] = [],
  mentions: string[] = [],
): Promise<Message> {
  return client.post<Message>(`/v1/conversations/${id}/messages`, {
    idempotencyKey: clientMessageId,
    body: {
      client_message_id: clientMessageId,
      ...(body ? { body } : {}),
      ...(attachmentIds.length ? { kind: 'image', attachment_media_ids: attachmentIds } : {}),
      ...(replyToId ? { reply_to_message_id: replyToId } : {}),
      ...(mentions.length ? { mentions } : {}),
    },
  });
}

/** DM-017: a voice message is one uploaded clip and no text; idempotent like any send. */
export function sendVoiceMessage(
  client: ApiClient,
  id: string,
  clientMessageId: string,
  mediaId: string,
  replyToId?: string,
): Promise<Message> {
  return client.post<Message>(`/v1/conversations/${id}/messages`, {
    idempotencyKey: clientMessageId,
    body: {
      client_message_id: clientMessageId,
      kind: 'voice',
      attachment_media_ids: [mediaId],
      ...(replyToId ? { reply_to_message_id: replyToId } : {}),
    },
  });
}

/**
 * DM-016: a gift (direct chats only) with the effect that plays when it is opened; idempotent on
 * `clientMessageId` like any send.
 */
export function sendGiftMessage(
  client: ApiClient,
  id: string,
  clientMessageId: string,
  gift: GiftCode,
  effect: GiftEffect,
  replyToId?: string,
): Promise<Message> {
  return client.post<Message>(`/v1/conversations/${id}/messages`, {
    idempotencyKey: clientMessageId,
    body: {
      client_message_id: clientMessageId,
      kind: 'gift',
      gift,
      gift_effect: effect,
      ...(replyToId ? { reply_to_message_id: replyToId } : {}),
    },
  });
}

/** DM-016: the recipient unwraps a gift (idempotent); returns the message with `opened_at`. */
export function openGift(client: ApiClient, id: string, messageId: string): Promise<Message> {
  return client.post<Message>(`/v1/conversations/${id}/messages/${messageId}/gift/open`);
}

/** SCR-083: replies in a group chat thread, oldest first (GCHAT-004). */
export function listThread(client: ApiClient, id: string, rootId: string): Promise<MessageList> {
  return client.get<MessageList>(`/v1/conversations/${id}/threads/${rootId}`, {
    query: { limit: 200 },
  });
}

/** A reply in a thread; idempotent on `clientMessageId` like any send (DM-005). */
export function sendThreadReply(
  client: ApiClient,
  id: string,
  clientMessageId: string,
  rootId: string,
  body: string,
): Promise<Message> {
  return client.post<Message>(`/v1/conversations/${id}/messages`, {
    idempotencyKey: clientMessageId,
    body: { client_message_id: clientMessageId, body, thread_root_id: rootId },
  });
}

/** `PUT /v1/conversations/{id}/mute`: no push until `until` (null unmutes); in-app badges stay. */
export function muteConversation(
  client: ApiClient,
  id: string,
  until: Date | null,
): Promise<Conversation> {
  return client.put<Conversation>(`/v1/conversations/${id}/mute`, {
    body: { muted_until: until ? until.toISOString() : null },
  });
}

/** Quick reactions offered in the app (a subset of the server's allow-list). */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '🎉'] as const;

/** `PUT`/`DELETE …/reactions/{emoji}` (idempotent; the emoji is percent-encoded). */
export function setMessageReaction(
  client: ApiClient,
  id: string,
  messageId: string,
  emoji: string,
  on: boolean,
): Promise<unknown> {
  const path = `/v1/conversations/${id}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`;
  return on ? client.put(path) : client.delete(path);
}

/** `POST /v1/conversations/{id}/clear`: hides messages up to `throughSeq` for me only. */
export async function clearConversation(
  client: ApiClient,
  id: string,
  throughSeq: number,
): Promise<void> {
  await client.post(`/v1/conversations/${id}/clear`, { body: { through_seq: throughSeq } });
}

/** SCR-084: pinned messages (at most 10, newest pin first). */
export function listPins(client: ApiClient, id: string): Promise<MessageList> {
  return client.get<MessageList>(`/v1/conversations/${id}/pins`);
}

export function pinMessage(client: ApiClient, id: string, messageId: string): Promise<unknown> {
  return client.put(`/v1/conversations/${id}/pins/${messageId}`);
}

export function unpinMessage(client: ApiClient, id: string, messageId: string): Promise<unknown> {
  return client.delete(`/v1/conversations/${id}/pins/${messageId}`);
}

/** "I'm writing" / "I stopped" without a live connection (lasts 8 s on the server). */
export function setTyping(client: ApiClient, id: string, typing: boolean): Promise<unknown> {
  return client.put(`/v1/conversations/${id}/typing`, { body: { typing } });
}

export function markRead(client: ApiClient, id: string, seq: number): Promise<unknown> {
  return client.put(`/v1/conversations/${id}/receipts`, {
    body: { read_through_seq: seq, delivered_through_seq: seq },
  });
}

export function deleteMessage(
  client: ApiClient,
  conversationId: string,
  messageId: string,
): Promise<void> {
  return client.delete(`/v1/conversations/${conversationId}/messages/${messageId}`);
}

/** DM-010: the sender may edit a text message for 15 minutes after sending it. */
export const EDIT_WINDOW_MS = 15 * 60_000;

/** Whether `message` is the user's own and still editable at `now` (the server re-checks). */
export function canEditMessage(message: Message, me: string | undefined, now: number): boolean {
  return (
    me !== undefined &&
    message.sender?.id === me &&
    message.kind === 'text' &&
    !isHidden(message) &&
    now - Date.parse(message.created_at) < EDIT_WINDOW_MS
  );
}

/** `PATCH …/messages/{id}`: new text for one of my messages (shown with "edited"). */
export function editMessage(
  client: ApiClient,
  conversationId: string,
  messageId: string,
  body: string,
): Promise<Message> {
  return client.patch<Message>(`/v1/conversations/${conversationId}/messages/${messageId}`, {
    body: { body },
  });
}

/** Why a moderator removes a message (GCHAT-004); labels reuse the report reasons. */
export const REMOVAL_REASONS = [
  'spam',
  'harassment',
  'hate',
  'sexual_content',
  'violence',
  'scam',
  'privacy_violation',
  'other',
] as const;
export type RemovalReason = (typeof REMOVAL_REASONS)[number];

/** A group moderator (`messages.remove`) removes someone else's message, with a reason. */
export function removeMessage(
  client: ApiClient,
  conversationId: string,
  messageId: string,
  reason: RemovalReason,
): Promise<void> {
  return client.delete(`/v1/conversations/${conversationId}/messages/${messageId}`, {
    query: { reason_code: reason },
  });
}

export type NotificationLevel = Conversation['notification_level'];

/**
 * Per-chat push level (all, mentions only, none). The server stores it with the mute, so the
 * current mute is sent back unchanged.
 */
export function setNotificationLevel(
  client: ApiClient,
  id: string,
  level: NotificationLevel,
  mutedUntil: string | null,
): Promise<Conversation> {
  return client.put<Conversation>(`/v1/conversations/${id}/mute`, {
    body: { muted_until: mutedUntil, notification_level: level },
  });
}

// ───────────────────────────── @mentions (GCHAT-002) ─────────────────────────────

/** The handle being typed after a trailing `@` ("Hi @an" → "an"), or null when there is none. */
export function mentionQuery(draft: string): string | null {
  const match = /(?:^|\s)@([A-Za-z0-9_.]*)$/.exec(draft);
  return match ? (match[1] ?? '') : null;
}

/** Replace the `@partial` at the end of the draft with the chosen handle. */
export function applyMention(draft: string, handle: string): string {
  return draft.replace(/@[A-Za-z0-9_.]*$/, `@${handle} `);
}

const MENTION = /@([A-Za-z0-9_.]+)/g;

/** The ids of chosen people whose `@handle` is still in the text (at most 20, no repeats). */
export function mentionsIn(body: string, chosen: Map<string, string>): string[] {
  const ids = new Set<string>();
  for (const match of body.matchAll(MENTION)) {
    const id = chosen.get((match[1] ?? '').replace(/\.+$/, '').toLowerCase());
    if (id) ids.add(id);
  }
  return [...ids].slice(0, 20);
}

export type MentionSegment = { text: string; userId?: string };

/** Split a body into plain text and `@handle`s of people the message mentions. */
export function mentionSegments(
  body: string,
  mentioned: readonly string[],
  idByHandle: Map<string, string>,
): MentionSegment[] {
  if (mentioned.length === 0) return [{ text: body }];
  const segments: MentionSegment[] = [];
  let last = 0;
  for (const match of body.matchAll(MENTION)) {
    const handle = (match[1] ?? '').replace(/\.+$/, '');
    const userId = idByHandle.get(handle.toLowerCase());
    if (!userId || !mentioned.includes(userId)) continue;
    const start = match.index ?? 0;
    if (start > last) segments.push({ text: body.slice(last, start) });
    segments.push({ text: `@${handle}`, userId });
    last = start + handle.length + 1;
  }
  if (last < body.length) segments.push({ text: body.slice(last) });
  return segments;
}

/** Tombstones, removed messages and messages of deleted accounts show no content. */
export function isHidden(
  message: Pick<Message, 'deleted_at' | 'moderation_state' | 'body' | 'attachments' | 'gift'>,
): boolean {
  return (
    message.deleted_at !== null ||
    message.moderation_state !== 'visible' ||
    (message.body === null && message.attachments.length === 0 && !message.gift)
  );
}
