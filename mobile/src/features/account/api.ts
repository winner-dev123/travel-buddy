import type { QueryClient } from '@tanstack/react-query';

import type { ApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { ConnectionRequestsFrom, Me, PostLocationDefault } from '@/auth/types';
import type { MediaRef, Page, Post, UserSummary } from '@/features/feed/types';

export const accountKeys = {
  blocks: ['me', 'blocks'] as const,
  notifications: ['me', 'notifications'] as const,
  unread: ['me', 'notifications', 'unread'] as const,
  /** The Messages inbox: every notification except new messages (the chats show those). */
  inboxNotifications: ['me', 'notifications', 'inbox'] as const,
  inboxUnread: ['me', 'notifications', 'unread', 'inbox'] as const,
  profile: (id: string) => ['user', id] as const,
  requests: (direction: 'incoming' | 'outgoing') =>
    ['me', 'connection-requests', direction] as const,
  connections: ['me', 'connections'] as const,
  posts: (id: string) => ['user', id, 'posts'] as const,
  badges: (id: string) => ['user', id, 'badges'] as const,
  dataRequests: ['me', 'data-requests'] as const,
  sessions: ['me', 'sessions'] as const,
  followRequests: ['me', 'follow-requests'] as const,
  entitlements: ['me', 'entitlements'] as const,
  transactions: ['me', 'billing-transactions'] as const,
};

/** Re-read `Me` after a settings change so every screen shows the saved state. */
export async function refreshMe(client: ApiClient): Promise<Me> {
  const me = await client.get<Me>('/v1/users/me');
  useSessionStore.getState().setMe(me);
  return me;
}

export async function updateProfile(
  client: ApiClient,
  changes: Partial<{
    display_name: string;
    bio: string | null;
    account_visibility: 'public' | 'private';
    avatar_media_id: string | null;
    home_country_code: string | null;
    travel_styles: string[];
    interests: string[];
    languages_spoken: string[];
  }>,
): Promise<Me> {
  const me = await client.patch<Me>('/v1/users/me', { body: changes });
  useSessionStore.getState().setMe(me);
  return me;
}

export async function updatePrivacy(
  client: ApiClient,
  changes: Partial<{
    search_engine_indexing: boolean;
    connection_requests_from: ConnectionRequestsFrom;
    profile_visibility: 'public' | 'connections';
    show_trips_on_profile: boolean;
    read_receipts_enabled: boolean;
    post_location_default: PostLocationDefault;
  }>,
): Promise<Me> {
  await client.patch('/v1/users/me/privacy', { body: changes });
  return refreshMe(client);
}

export function listBlocks(client: ApiClient): Promise<Page<UserSummary>> {
  return client.get<Page<UserSummary>>('/v1/users/me/blocks', { query: { limit: 100 } });
}

export function block(client: ApiClient, userId: string): Promise<void> {
  return client.put(`/v1/users/${userId}/block`);
}

export function unblock(client: ApiClient, userId: string): Promise<void> {
  return client.delete(`/v1/users/${userId}/block`);
}

export interface DeletionRequest {
  id: string;
  status: string;
  scheduled_for: string | null;
}

export async function requestDeletion(
  client: ApiClient,
  reason: string,
  idempotencyKey: string,
): Promise<DeletionRequest> {
  const request = await client.post<DeletionRequest>('/v1/users/me/deletion', {
    idempotencyKey,
    body: { confirm: true, ...(reason.trim() ? { reason: reason.trim() } : {}) },
  });
  await refreshMe(client);
  return request;
}

/** Contract `DataSubjectRequest` (exports and deletions, AUTH-010/011). */
export interface DataRequest {
  id: string;
  kind: 'export' | 'deletion' | 'rectification';
  status: 'received' | 'processing' | 'completed' | 'rejected' | 'cancelled';
  requested_at: string;
  completed_at: string | null;
  scheduled_for?: string | null;
  download?: { url: string; expires_at: string } | null;
}

export function requestDataExport(client: ApiClient, idempotencyKey: string): Promise<DataRequest> {
  return client.post<DataRequest>('/v1/users/me/data-exports', { idempotencyKey });
}

export function listDataRequests(client: ApiClient): Promise<Page<DataRequest>> {
  return client.get<Page<DataRequest>>('/v1/users/me/data-requests', { query: { limit: 20 } });
}

export async function cancelDeletion(client: ApiClient): Promise<void> {
  await client.delete('/v1/users/me/deletion');
  await refreshMe(client);
}

export interface AppNotification {
  id: string;
  type: string;
  actor: UserSummary | null;
  entity_type: string | null;
  entity_id: string | null;
  title: string;
  body: string;
  /** What the notification is about (request_id, invitation_id, group_id…), by type. */
  data?: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export function fetchNotifications(client: ApiClient): Promise<Page<AppNotification>> {
  return client.get<Page<AppNotification>>('/v1/notifications', { query: { limit: 50 } });
}

/** How long the server takes to settle notifications from an event (the job queue). */
const SETTLE_MS = 1500;

/**
 * Someone's request was answered: their "wants to connect" notification no longer asks for
 * anything. It shows as read here at once; the server settles it from the answer's event moments
 * later, and the list and badge are refreshed from it then.
 */
export function settleRequestNotifications(queryClient: QueryClient, requesterId: string): void {
  const now = new Date().toISOString();
  queryClient.setQueryData<Page<AppNotification>>(accountKeys.notifications, (page) =>
    page
      ? {
          ...page,
          data: page.data.map((notification) =>
            notification.type === 'connection_request' &&
            notification.actor?.id === requesterId &&
            !notification.read_at
              ? { ...notification, read_at: now }
              : notification,
          ),
        }
      : page,
  );
  setTimeout(() => {
    void queryClient.invalidateQueries({ queryKey: accountKeys.notifications });
  }, SETTLE_MS);
}

export async function unreadCount(client: ApiClient): Promise<number> {
  return (await client.get<{ count: number }>('/v1/notifications/unread-count')).count;
}

/** Kinds the Messages inbox leaves out: a new message already shows as its chat. */
export const INBOX_EXCLUDED_TYPES = ['new_message'] as const;

export async function fetchInboxNotifications(client: ApiClient): Promise<AppNotification[]> {
  const page = await client.get<Page<AppNotification>>('/v1/notifications', {
    query: { limit: 50, exclude_type: INBOX_EXCLUDED_TYPES },
  });
  // An API from before `exclude_type` sends everything: filter here too.
  return page.data.filter(
    (item) => !(INBOX_EXCLUDED_TYPES as readonly string[]).includes(item.type),
  );
}

export async function inboxUnreadCount(client: ApiClient): Promise<number> {
  return (
    await client.get<{ count: number }>('/v1/notifications/unread-count', {
      query: { exclude_type: INBOX_EXCLUDED_TYPES },
    })
  ).count;
}

export function markNotificationsRead(client: ApiClient, ids: string[]): Promise<void> {
  return client.post('/v1/notifications/read', { body: { ids } });
}

export function markAllRead(client: ApiClient): Promise<void> {
  return client.post('/v1/notifications/read', { body: { all: true } });
}

export interface PublicProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar: UserSummary['avatar'];
  bio: string | null;
  account_visibility: 'public' | 'private';
  is_restricted: boolean;
  counts: { posts: number; followers: number; following: number } | null;
  follow_status: 'none' | 'following' | 'requested';
  relationship:
    'none' | 'request_pending' | 'request_received' | 'connected' | 'declined' | 'blocked';
  can_request_connection: boolean;
  can_message?: boolean;
  /** Non-transferable badges from challenges and the platform (CHAL-012). */
  badges?: { id: string; key: string; name: string }[];
}

/** Contract `UserBadge` (CHAL-012, SCR-115). */
export interface UserBadge {
  badge: { id: string; key: string; name: string; icon?: MediaRef | null };
  awarded_at: string;
  source_type: 'challenge' | 'platform';
  source_id: string | null;
}

export async function fetchBadges(client: ApiClient, userId: string): Promise<UserBadge[]> {
  return (await client.get<{ data: UserBadge[] }>(`/v1/users/${userId}/badges`)).data;
}

export function fetchProfile(client: ApiClient, userId: string): Promise<PublicProfile> {
  return client.get<PublicProfile>(`/v1/users/${userId}`);
}

export function fetchUserPosts(client: ApiClient, userId: string): Promise<Page<Post>> {
  return client.get<Page<Post>>(`/v1/users/${userId}/posts`, { query: { limit: 20 } });
}

export async function setFollowing(
  client: ApiClient,
  userId: string,
  follow: boolean,
): Promise<'none' | 'following' | 'requested'> {
  if (!follow) {
    await client.delete(`/v1/users/${userId}/follow`);
    return 'none';
  }
  return (await client.put<{ status: 'following' | 'requested' }>(`/v1/users/${userId}/follow`))
    .status;
}

export type ReportTarget =
  | 'post'
  | 'comment'
  | 'user'
  | 'message'
  | 'group'
  | 'challenge'
  | 'provider'
  | 'provider_offering'
  | 'provider_review';
export const REPORT_REASONS = [
  'spam',
  'harassment',
  'hate',
  'scam',
  'impersonation',
  'sexual_content',
  'violence',
  'self_harm',
  'minor_safety',
  'privacy_violation',
  'illegal',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export function report(
  client: ApiClient,
  input: {
    targetType: ReportTarget;
    targetId: string;
    reason: ReportReason;
    details: string;
    alsoBlock: boolean;
  },
): Promise<{ id: string }> {
  return client.post<{ id: string }>('/v1/reports', {
    body: {
      target_type: input.targetType,
      target_id: input.targetId,
      reason: input.reason,
      also_block: input.alsoBlock,
      ...(input.details.trim() ? { details: input.details.trim() } : {}),
    },
  });
}

export interface ConnectionRequest {
  id: string;
  requester: UserSummary;
  recipient: UserSummary;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  note: string | null;
  created_at: string;
}

export interface Connection {
  user: UserSummary;
  connected_at: string;
}

export function sendConnectionRequest(
  client: ApiClient,
  recipientId: string,
  idempotencyKey: string,
  context: 'profile' | 'discovery' = 'profile',
  note?: string,
): Promise<ConnectionRequest> {
  const text = note?.trim();
  return client.post<ConnectionRequest>('/v1/connections/requests', {
    idempotencyKey,
    body: { recipient_id: recipientId, context, ...(text ? { note: text } : {}) },
  });
}

/** The longest note a connection request can carry (SCR-135). */
export const CONNECTION_NOTE_MAX = 140;

/** CONN-008: ends the connection between us (`DELETE /v1/connections/{user_id}`). */
export function removeConnection(client: ApiClient, userId: string): Promise<void> {
  return client.delete(`/v1/connections/${userId}`);
}

export function listConnectionRequests(
  client: ApiClient,
  direction: 'incoming' | 'outgoing',
): Promise<Page<ConnectionRequest>> {
  return client.get<Page<ConnectionRequest>>('/v1/connections/requests', {
    query: { direction, status: 'pending', limit: 50 },
  });
}

export function respondToRequest(
  client: ApiClient,
  requestId: string,
  action: 'accept' | 'decline' | 'cancel',
): Promise<unknown> {
  return client.post(`/v1/connections/requests/${requestId}/${action}`);
}

export function listConnections(client: ApiClient): Promise<Page<Connection>> {
  return client.get<Page<Connection>>('/v1/connections', { query: { limit: 100 } });
}

/** Contract `Session`: never carries IP addresses or tokens. */
export interface DeviceSession {
  id: string;
  platform: 'ios' | 'android' | 'web';
  device_name: string | null;
  app_version: string | null;
  created_at: string;
  last_used_at: string;
  is_current: boolean;
}

/** SCR-110: my signed-in devices. */
export async function listSessions(client: ApiClient): Promise<DeviceSession[]> {
  return (await client.get<{ data: DeviceSession[] }>('/v1/users/me/sessions')).data;
}

/** Signs that device out at its next token refresh. */
export async function revokeSession(client: ApiClient, sessionId: string): Promise<void> {
  await client.delete(`/v1/users/me/sessions/${sessionId}`);
}

export type QuotaKey =
  | 'ai.itinerary_generations'
  | 'ai.trip_replans'
  | 'ai.assistant_messages'
  | 'offline.packages'
  | 'groups.owned';

export interface QuotaStatus {
  limit: number;
  used: number;
  resets_at: string | null;
}

/** Contract `Entitlements` (docs/07): for display only, the server re-checks every action. */
export interface Entitlements {
  plan: 'free' | 'premium';
  status:
    'none' | 'active' | 'in_grace_period' | 'in_billing_retry' | 'paused' | 'expired' | 'revoked';
  premium_until: string | null;
  store_grace_until: string | null;
  features: Record<string, boolean>;
  /** Older servers may not report every quota (the assistant's arrived in 2026-12). */
  quotas: Partial<Record<QuotaKey, QuotaStatus>>;
  active_subscription?: {
    provider: 'apple' | 'google' | 'stripe' | 'dev';
    product_id: string;
    auto_renew: boolean;
    management: 'app_store' | 'google_play' | 'stripe_portal';
  } | null;
}

export function fetchEntitlements(client: ApiClient): Promise<Entitlements> {
  return client.get<Entitlements>('/v1/billing/entitlements');
}

/** One payment, refund or chargeback of mine (BILL-011). Amounts are in minor units. */
export interface BillingTransaction {
  id: string;
  provider: 'apple' | 'google' | 'stripe' | 'dev';
  kind: 'payment' | 'refund' | 'dispute';
  status: 'pending' | 'succeeded' | 'failed' | 'open' | 'won' | 'lost';
  amount_minor: number | null;
  currency: string | null;
  reason: string | null;
  receipt_url: string | null;
  product: {
    id: string;
    kind: 'auto_renewable' | 'non_renewing' | 'non_consumable';
    period: string | null;
    title: string | null;
  } | null;
  occurred_at: string;
}

export function fetchTransactions(
  client: ApiClient,
  cursor?: string,
): Promise<{
  data: BillingTransaction[];
  page: { next_cursor: string | null; has_more: boolean };
}> {
  return client.get('/v1/billing/transactions', { query: cursor ? { cursor } : {} });
}

/** Pending follow requests to my private account (POST-006). */
export function listFollowRequests(client: ApiClient): Promise<Page<UserSummary>> {
  return client.get<Page<UserSummary>>('/v1/users/me/follow-requests', { query: { limit: 50 } });
}

export async function answerFollowRequest(
  client: ApiClient,
  userId: string,
  approve: boolean,
): Promise<void> {
  await client.post(`/v1/users/me/follow-requests/${userId}/${approve ? 'approve' : 'decline'}`);
}

/** `GET /v1/users/{id}/followers|following`: hidden by the server for private accounts unless
 * I'm an approved follower. */
export function listFollows(
  client: ApiClient,
  userId: string,
  kind: 'followers' | 'following',
  cursor?: string,
): Promise<Page<UserSummary>> {
  return client.get<Page<UserSummary>>(`/v1/users/${userId}/${kind}`, {
    query: { cursor, limit: 30 },
  });
}

/** `GET /v1/users/search` by handle or display name (at least two characters). */
export function searchPeople(client: ApiClient, q: string): Promise<Page<UserSummary>> {
  return client.get<Page<UserSummary>>('/v1/users/search', { query: { q, limit: 20 } });
}
