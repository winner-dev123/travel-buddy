import { createContentApi } from './content';
import { newIdempotencyKey, type Query, type RequestOptions } from './http';
import type {
  AdminChallengeReward,
  AdminCoinPrices,
  AdminDataRequest,
  AdminDestination,
  AdminDestinationUpdate,
  AdminOverview,
  AdminProduct,
  AdminProvider,
  AdminProviderSummary,
  AdminReport,
  AdminReportMediaList,
  AdminTransaction,
  AdminUser,
  AdminUserSummary,
  AdminWallet,
  AuditLogEntry,
  BillingPolicy,
  ChallengeReward,
  DestinationSummary as Destination,
  EditorialMedia,
  EditorialRights,
  EditorialRightsRequest,
  EntitlementGrant,
  Me,
  MessageFilterPolicy,
  ModerationAction,
  ModerationActionRequest,
  OpsSummary,
  Page,
  PlatformRole,
  ProviderDecisionRequest,
  ProviderDocumentFileLink,
  ProviderKind,
  ProviderStatus,
  ReportStatus,
  UpdateBillingPolicy,
  UpdateCoinPrices,
  Uuid,
} from './types';

/** An authenticated JSON call (the session adds the token and the audit justification). */
export type Requester = <T>(path: string, options?: RequestOptions) => Promise<T>;

export interface ReportFilters {
  status?: ReportStatus;
  reason?: string;
  target_type?: string;
  assigned_to?: string;
}

export interface ResolveReportBody {
  status: 'actioned' | 'dismissed';
  resolution_note: string;
  action?: ModerationActionRequest;
}

export interface ProviderFilters {
  status?: ProviderStatus;
  kind?: ProviderKind;
}

export interface UserSearch {
  q?: string;
  status?: string;
  staff?: boolean;
}

export function createAdminApi(request: Requester) {
  const page = <T>(path: string, query: Query, cursor?: string | null) =>
    request<Page<T>>(path, { query: { ...query, cursor: cursor ?? undefined, limit: 25 } });

  return {
    me: () => request<Me>('/v1/users/me'),

    overview: () => request<AdminOverview>('/v1/admin/metrics/overview'),
    ops: () => request<OpsSummary>('/v1/admin/ops/summary'),
    /** Guides and audio tours authoring (see `content.ts`). */
    content: createContentApi(request),

    reports: (filters: ReportFilters, cursor?: string | null) =>
      page<AdminReport>('/v1/admin/reports', { ...filters }, cursor),
    report: (id: Uuid) => request<AdminReport>(`/v1/admin/reports/${id}`),
    /** Photos and voice clips of the reported message, post or challenge, with 5-minute links (audited). */
    reportMedia: (id: Uuid) => request<AdminReportMediaList>(`/v1/admin/reports/${id}/media`),
    assignReport: (id: Uuid, assigneeId: Uuid) =>
      request<AdminReport>(`/v1/admin/reports/${id}/assign`, {
        method: 'POST',
        body: { assignee_id: assigneeId },
      }),
    resolveReport: (id: Uuid, body: ResolveReportBody) =>
      request<AdminReport>(`/v1/admin/reports/${id}/resolve`, { method: 'POST', body }),

    actions: (targetType: string, targetId: Uuid, cursor?: string | null) =>
      page<ModerationAction>(
        '/v1/admin/moderation-actions',
        { target_type: targetType, target_id: targetId },
        cursor,
      ),
    createAction: (body: ModerationActionRequest) =>
      request<ModerationAction>('/v1/admin/moderation-actions', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': newIdempotencyKey() },
      }),

    users: (search: UserSearch, cursor?: string | null) =>
      page<AdminUserSummary>('/v1/admin/users', { ...search }, cursor),
    user: (id: Uuid) => request<AdminUser>(`/v1/admin/users/${id}`),
    suspend: (id: Uuid, body: { reason_code: string; notes: string; until: string | null }) =>
      request<AdminUser>(`/v1/admin/users/${id}/suspend`, { method: 'POST', body }),
    reinstate: (id: Uuid, notes: string) =>
      request<AdminUser>(`/v1/admin/users/${id}/reinstate`, { method: 'POST', body: { notes } }),
    grants: (id: Uuid) =>
      request<{ data: EntitlementGrant[] }>(`/v1/admin/users/${id}/entitlement-grants`),
    grant: (id: Uuid, body: { entitlement_key: string; ends_at: string; reason: string }) =>
      request<EntitlementGrant>(`/v1/admin/users/${id}/entitlement-grants`, {
        method: 'POST',
        body,
      }),
    revokeGrant: (grantId: Uuid) =>
      request<EntitlementGrant>(`/v1/admin/entitlement-grants/${grantId}/revoke`, {
        method: 'POST',
      }),
    assignRole: (id: Uuid, role: PlatformRole) =>
      request<AdminUser>(`/v1/admin/users/${id}/roles/${role}`, { method: 'PUT' }),
    removeRole: (id: Uuid, role: PlatformRole) =>
      request<AdminUser>(`/v1/admin/users/${id}/roles/${role}`, { method: 'DELETE' }),

    transactions: (filters: { user_id?: Uuid; status?: string }, cursor?: string | null) =>
      page<AdminTransaction>('/v1/admin/billing/transactions', { ...filters }, cursor),
    products: () => request<{ data: AdminProduct[] }>('/v1/admin/products'),
    updateProduct: (id: Uuid, body: { active?: boolean; sort_order?: number }) =>
      request<AdminProduct>(`/v1/admin/products/${id}`, { method: 'PATCH', body }),

    dataRequests: (
      filters: { state?: string; kind?: string; user_id?: Uuid },
      cursor?: string | null,
    ) => page<AdminDataRequest>('/v1/admin/data-requests', { ...filters }, cursor),
    /** A deletion someone asked for by email or post: the same 30 days as in the app. */
    recordDeletionRequest: (userId: Uuid, body: { channel: 'email' | 'other'; details: string }) =>
      request<AdminDataRequest>(`/v1/admin/users/${userId}/data-requests`, {
        method: 'POST',
        body: { kind: 'deletion', ...body },
      }),
    resolveDataRequest: (id: Uuid, body: { status: 'completed' | 'rejected'; resolution: string }) =>
      request<AdminDataRequest>(`/v1/admin/data-requests/${id}/resolve`, {
        method: 'POST',
        body,
      }),

    auditLogs: (
      filters: { resource_type?: string; resource_id?: string; actor_id?: string },
      cursor?: string | null,
    ) => page<AuditLogEntry>('/v1/admin/audit-logs', { ...filters }, cursor),

    providers: (filters: ProviderFilters, cursor?: string | null) =>
      page<AdminProviderSummary>('/v1/admin/providers', { ...filters }, cursor),
    provider: (id: Uuid) => request<AdminProvider>(`/v1/admin/providers/${id}`),
    /** A 5-minute signed link (audited). Open it at once; never keep it. */
    providerDocumentFile: (id: Uuid, documentId: Uuid) =>
      request<ProviderDocumentFileLink>(`/v1/admin/providers/${id}/documents/${documentId}/file`),
    decideProvider: (id: Uuid, body: ProviderDecisionRequest) =>
      request<AdminProvider>(`/v1/admin/providers/${id}/decision`, { method: 'POST', body }),
    suspendProvider: (id: Uuid, reason: string) =>
      request<AdminProvider>(`/v1/admin/providers/${id}/suspend`, { method: 'POST', body: { reason } }),
    reinstateProvider: (id: Uuid) =>
      request<AdminProvider>(`/v1/admin/providers/${id}/reinstate`, { method: 'POST' }),

    destinations: (
      filters: { q?: string; status?: 'active' | 'hidden'; featured?: boolean },
      cursor?: string | null,
    ) => page<AdminDestination>('/v1/admin/destinations', { ...filters }, cursor),
    updateDestination: (id: Uuid, body: AdminDestinationUpdate) =>
      request<Destination>(`/v1/admin/destinations/${id}`, { method: 'PATCH', body }),

    editorialMedia: (rights: EditorialRights, cursor?: string | null) =>
      page<EditorialMedia>('/v1/admin/media/editorial', { rights }, cursor),
    setEditorialRights: (id: Uuid, body: EditorialRightsRequest) =>
      request<EditorialMedia>(`/v1/admin/media/${id}/rights`, { method: 'POST', body }),

    challengeRewards: (reviewStatus: 'pending' | 'approved' | 'rejected' | 'all', cursor?: string | null) =>
      page<AdminChallengeReward>('/v1/admin/challenge-rewards', { review_status: reviewStatus }, cursor),
    reviewChallengeReward: (id: Uuid, body: { decision: 'approved' | 'rejected'; note?: string }) =>
      request<ChallengeReward>(`/v1/admin/challenge-rewards/${id}/review`, { method: 'POST', body }),

    billingPolicy: () => request<BillingPolicy>('/v1/admin/billing/policy'),
    updateBillingPolicy: (body: UpdateBillingPolicy) =>
      request<BillingPolicy>('/v1/admin/billing/policy', { method: 'PUT', body }),

    coinPrices: () => request<AdminCoinPrices>('/v1/admin/coin-prices'),
    updateCoinPrices: (body: UpdateCoinPrices) =>
      request<AdminCoinPrices>('/v1/admin/coin-prices', { method: 'PUT', body }),
    /** The balance and the latest 50 entries (audited). */
    wallet: (userId: Uuid) => request<AdminWallet>(`/v1/admin/users/${userId}/wallet`),
    /** A support credit (+) or correction (−); the note is shown to the traveller. */
    adjustWallet: (userId: Uuid, body: { coins: number; note: string }) =>
      request<AdminWallet>(`/v1/admin/users/${userId}/wallet/adjustments`, { method: 'POST', body }),

    messageFilter: () => request<MessageFilterPolicy>('/v1/admin/safety/message-filter'),
    updateMessageFilter: (body: { terms: string[]; new_connection_days: number; version: number }) =>
      request<MessageFilterPolicy>('/v1/admin/safety/message-filter', { method: 'PUT', body }),
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
