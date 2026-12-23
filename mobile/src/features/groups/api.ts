import type { ApiClient } from '@/api';
import type { DestinationSummary, MediaRef, Page, UserSummary } from '@/features/feed/types';

export type GroupRole = 'owner' | 'admin' | 'moderator' | 'member';

/** Contract `Group` (the fields the app uses). */
export interface Group {
  id: string;
  name: string;
  description: string | null;
  cover: MediaRef | null;
  primary_destination: DestinationSummary;
  start_date: string | null;
  end_date: string | null;
  member_capacity: number;
  /** Seats the group may have: 50 unless more were bought with coins (ADR-0042). */
  capacity_limit?: number;
  member_count: number;
  /** GRP-003: interest keys (the onboarding interests) and an optional linked trip. */
  interests?: string[];
  trip_id?: string | null;
  visibility?: GroupVisibility;
  /** GRP-006: `request_to_join` groups take join requests (behind `group_join_requests`). */
  join_policy?: GroupJoinPolicy;
  owner: UserSummary;
  status: 'active' | 'archived' | 'suspended';
  conversation_id: string;
  premium_features_active: boolean;
  my_membership: {
    role: GroupRole;
    status: 'active' | 'restricted' | 'removed' | 'left';
    permissions: string[];
    restricted_until: string | null;
  } | null;
  version: number;
  /** The pending ownership transfer I offered or was offered (null for everyone else). */
  pending_transfer?: OwnershipTransfer | null;
}

export interface GroupSummary {
  id: string;
  name: string;
  cover: MediaRef | null;
  primary_destination: DestinationSummary;
  member_count: number;
}

export interface GroupMember {
  group_id: string;
  user: UserSummary;
  role: GroupRole;
  status: 'active' | 'restricted' | 'removed' | 'left';
  joined_at: string;
  restricted_until: string | null;
}

export interface GroupInvitation {
  id: string;
  group: GroupSummary;
  kind: 'direct' | 'link';
  invitee?: UserSummary | null;
  created_by: UserSummary | null;
  max_uses?: number | null;
  use_count?: number;
  expires_at: string;
  status: string;
}

export interface CreatedInvitation {
  invitation: GroupInvitation;
  token: string | null;
  url: string | null;
}

export interface InvitationPreview {
  group: GroupSummary;
  inviter: UserSummary | null;
  expires_at: string;
  is_member: boolean;
}

export const groupKeys = {
  mine: ['groups', 'mine'] as const,
  invitations: ['groups', 'invitations'] as const,
  detail: (id: string) => ['groups', 'detail', id] as const,
  members: (id: string) => ['groups', 'members', id] as const,
  settings: (id: string) => ['groups', 'settings', id] as const,
  sentInvitations: (id: string) => ['groups', 'sent-invitations', id] as const,
  joinRequests: (id: string) => ['groups', 'join-requests', id] as const,
  card: (id: string) => ['groups', 'card', id] as const,
  destination: (destinationId: string) => ['groups', 'destination', destinationId] as const,
};

export type GroupVisibility = 'private' | 'unlisted' | 'public';
export type GroupJoinPolicy = 'invite_only' | 'request_to_join';

/** Contract `GroupCard` (GRP-004): what anyone may see of a public or unlisted group. Never its
 * members, chat or owner. */
export interface GroupCard {
  id: string;
  name: string;
  description: string | null;
  cover: MediaRef | null;
  primary_destination: DestinationSummary;
  start_date: string | null;
  end_date: string | null;
  visibility: GroupVisibility;
  join_policy: GroupJoinPolicy;
  member_count: number;
  member_capacity: number;
  interests: string[];
  status: 'active' | 'archived' | 'suspended';
  is_member: boolean;
  /** My own pending request, which I can withdraw. */
  my_join_request: { id: string; status: JoinRequest['status']; created_at: string } | null;
}

/** A calendar day (`YYYY-MM-DD`) read as a local day, not a UTC midnight. */
export function groupDay(iso: string, locale: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).toLocaleDateString(locale, {
    dateStyle: 'medium',
  });
}

/** `GET /v1/groups/{id}/card`: members always; others for public and unlisted groups. */
export function getGroupCard(client: ApiClient, id: string): Promise<GroupCard> {
  return client.get<GroupCard>(`/v1/groups/${id}/card`);
}

/** `GET /v1/destinations/{id}/groups`: public groups for a destination (behind
 * `group_public_visibility`), newest first. */
export function listDestinationGroups(
  client: ApiClient,
  destinationId: string,
): Promise<Page<GroupCard>> {
  return client.get<Page<GroupCard>>(`/v1/destinations/${destinationId}/groups`, {
    query: { limit: 10 },
  });
}

/** Interests a group can carry (the onboarding interests, with their labels). */
export const GROUP_INTERESTS = [
  'food',
  'culture',
  'history',
  'nature',
  'hiking',
  'beaches',
  'nightlife',
  'art',
  'photography',
  'budget',
] as const;
export type GroupInterest = (typeof GROUP_INTERESTS)[number];

export function isGroupInterest(value: string): value is GroupInterest {
  return (GROUP_INTERESTS as readonly string[]).includes(value);
}

/** What a group's form edits (GRP-003); dates are `YYYY-MM-DD`. */
export interface GroupFields {
  name: string;
  description?: string | null;
  primary_destination_id: string;
  member_capacity: number;
  cover_media_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  interests?: string[];
  trip_id?: string | null;
  /** GRP-004/006: only sent when the server flags allow them. */
  visibility?: GroupVisibility;
  join_policy?: GroupJoinPolicy;
  /** Create only (ADR-0042): the coin price shown from `GET /v1/groups/creation-cost`. */
  coin_cost?: number;
}

/** Link invitations carry the token after `#t=`; people may paste the whole link or the code. */
export function tokenFrom(input: string): string {
  const trimmed = input.trim();
  const fragment = trimmed.match(/[#&]t=([A-Za-z0-9_-]+)/);
  return fragment?.[1] ?? trimmed;
}

export function listMyGroups(client: ApiClient): Promise<Page<Group>> {
  return client.get<Page<Group>>('/v1/groups', { query: { limit: 50 } });
}

export function listMyInvitations(client: ApiClient): Promise<Page<GroupInvitation>> {
  return client.get<Page<GroupInvitation>>('/v1/users/me/group-invitations', {
    query: { limit: 50 },
  });
}

export function getGroup(client: ApiClient, id: string): Promise<Group> {
  return client.get<Group>(`/v1/groups/${id}`);
}

export function listMembers(client: ApiClient, id: string): Promise<Page<GroupMember>> {
  return client.get<Page<GroupMember>>(`/v1/groups/${id}/members`, { query: { limit: 100 } });
}

export function createGroup(
  client: ApiClient,
  idempotencyKey: string,
  body: GroupFields,
): Promise<Group> {
  return client.post<Group>('/v1/groups', { idempotencyKey, body });
}

/** `PATCH /v1/groups/{id}` (`group.edit`): only the changed fields, with the version read. */
export function updateGroup(
  client: ApiClient,
  groupId: string,
  version: number,
  changes: Partial<GroupFields>,
): Promise<Group> {
  return client.patch<Group>(`/v1/groups/${groupId}`, { body: changes, ifMatchVersion: version });
}

/** GRP-005: invite one person (one of my connections) by name; they answer in the app. */
export function inviteDirect(
  client: ApiClient,
  groupId: string,
  userId: string,
): Promise<CreatedInvitation> {
  return client.post<CreatedInvitation>(`/v1/groups/${groupId}/invitations`, {
    body: { kind: 'direct', invitee_user_id: userId },
  });
}

/** Contract `GroupJoinRequest` (GRP-006). */
export interface JoinRequest {
  id: string;
  group_id: string;
  user: UserSummary;
  message: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  created_at: string;
  reviewed_at: string | null;
}

export function listJoinRequests(client: ApiClient, groupId: string): Promise<Page<JoinRequest>> {
  return client.get<Page<JoinRequest>>(`/v1/groups/${groupId}/join-requests`, {
    query: { limit: 100 },
  });
}

/** Withdraw my pending request (idempotent). */
export function cancelJoinRequest(
  client: ApiClient,
  groupId: string,
  requestId: string,
): Promise<void> {
  return client.post(`/v1/groups/${groupId}/join-requests/${requestId}/cancel`);
}

export function requestToJoin(
  client: ApiClient,
  groupId: string,
  idempotencyKey: string,
  message?: string,
): Promise<JoinRequest> {
  return client.post<JoinRequest>(`/v1/groups/${groupId}/join-requests`, {
    idempotencyKey,
    ...(message ? { body: { message } } : {}),
  });
}

export function reviewJoinRequest(
  client: ApiClient,
  groupId: string,
  requestId: string,
  approve: boolean,
): Promise<unknown> {
  return client.post(
    `/v1/groups/${groupId}/join-requests/${requestId}/${approve ? 'approve' : 'reject'}`,
  );
}

export function respondToInvitation(
  client: ApiClient,
  id: string,
  accept: boolean,
): Promise<unknown> {
  return client.post(`/v1/group-invitations/${id}/${accept ? 'accept' : 'decline'}`);
}

export function previewInvitation(client: ApiClient, token: string): Promise<InvitationPreview> {
  return client.post<InvitationPreview>('/v1/group-invitations/preview', { body: { token } });
}

export function redeemInvitation(client: ApiClient, token: string): Promise<GroupMember> {
  return client.post<GroupMember>('/v1/group-invitations/redeem', { body: { token } });
}

export function createInviteLink(client: ApiClient, groupId: string): Promise<CreatedInvitation> {
  return client.post<CreatedInvitation>(`/v1/groups/${groupId}/invitations`, {
    body: { kind: 'link' },
  });
}

export function leaveGroup(client: ApiClient, groupId: string): Promise<void> {
  return client.post(`/v1/groups/${groupId}/leave`);
}

/** Contract `OwnershipTransfer`. */
export interface OwnershipTransfer {
  id: string;
  group_id: string;
  from_user: UserSummary;
  to_user: UserSummary;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  created_at: string;
  expires_at: string;
  responded_at: string | null;
}

/** Contract `GroupSettings`. */
export interface GroupSettings {
  members_can_invite: boolean;
  chat_mode: 'everyone' | 'admins_only';
  new_member_history: 'full' | 'from_join';
  version: number;
}

export type AssignableRole = 'admin' | 'moderator' | 'member';

/** Role ranks (docs/02 groups): nobody assigns a rank at or above their own. */
export const ROLE_RANK: Record<GroupRole, number> = {
  owner: 100,
  admin: 80,
  moderator: 50,
  member: 10,
};

export function getGroupSettings(client: ApiClient, groupId: string): Promise<GroupSettings> {
  return client.get<GroupSettings>(`/v1/groups/${groupId}/settings`);
}

export function updateGroupSettings(
  client: ApiClient,
  groupId: string,
  version: number,
  changes: Partial<Omit<GroupSettings, 'version'>>,
): Promise<GroupSettings> {
  return client.patch<GroupSettings>(`/v1/groups/${groupId}/settings`, {
    body: changes,
    ifMatchVersion: version,
  });
}

export function changeMemberRole(
  client: ApiClient,
  groupId: string,
  userId: string,
  role: AssignableRole,
): Promise<GroupMember> {
  return client.patch<GroupMember>(`/v1/groups/${groupId}/members/${userId}`, { body: { role } });
}

export function removeMember(client: ApiClient, groupId: string, userId: string): Promise<void> {
  return client.delete(`/v1/groups/${groupId}/members/${userId}`);
}

export function offerTransfer(
  client: ApiClient,
  groupId: string,
  toUserId: string,
): Promise<OwnershipTransfer> {
  return client.post<OwnershipTransfer>(`/v1/groups/${groupId}/ownership-transfers`, {
    body: { to_user_id: toUserId },
  });
}

export function answerTransfer(
  client: ApiClient,
  groupId: string,
  transferId: string,
  action: 'accept' | 'decline' | 'cancel',
): Promise<OwnershipTransfer> {
  return client.post<OwnershipTransfer>(
    `/v1/groups/${groupId}/ownership-transfers/${transferId}/${action}`,
  );
}

/** Stop a member posting until a time (`members.restrict`, never paywalled; GCHAT-004). */
export function restrictMember(
  client: ApiClient,
  groupId: string,
  userId: string,
  until: Date,
): Promise<GroupMember> {
  return client.put<GroupMember>(`/v1/groups/${groupId}/members/${userId}/restriction`, {
    body: { until: until.toISOString() },
  });
}

export function liftRestriction(client: ApiClient, groupId: string, userId: string): Promise<void> {
  return client.delete(`/v1/groups/${groupId}/members/${userId}/restriction`);
}

/** `POST /v1/groups/{id}/announcements` (`announcements.post`): highlighted in the group chat
 * and optionally pinned. One client message id per announcement makes retries safe. */
export async function postAnnouncement(
  client: ApiClient,
  groupId: string,
  clientMessageId: string,
  body: string,
  pin: boolean,
): Promise<void> {
  await client.post(`/v1/groups/${groupId}/announcements`, {
    idempotencyKey: clientMessageId,
    body: { client_message_id: clientMessageId, body, pin },
  });
}

/** A group's active invitations (`members.invite`). */
export function listGroupInvitations(
  client: ApiClient,
  groupId: string,
): Promise<Page<GroupInvitation>> {
  return client.get<Page<GroupInvitation>>(`/v1/groups/${groupId}/invitations`, {
    query: { status: 'active', limit: 50 },
  });
}

export function revokeInvitation(
  client: ApiClient,
  groupId: string,
  invitationId: string,
): Promise<void> {
  return client.delete(`/v1/groups/${groupId}/invitations/${invitationId}`);
}

/** The owner archives the group: members keep reading, the chat becomes read-only. */
export function archiveGroup(client: ApiClient, groupId: string): Promise<Group> {
  return client.post<Group>(`/v1/groups/${groupId}/archive`);
}
