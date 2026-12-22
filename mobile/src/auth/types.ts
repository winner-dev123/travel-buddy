/** Subset of the contract's `Me`, `AuthResult` and `SessionTokens` schemas used by the app. */

export interface SessionTokens {
  token_type: 'Bearer';
  access_token: string;
  access_token_expires_at: string;
  refresh_token: string;
  refresh_token_expires_at: string;
  session_id: string;
}

export type RestrictionKind =
  | 'posting_limited'
  | 'commenting_limited'
  | 'messaging_limited'
  | 'connection_requests_limited'
  | 'discovery_disabled'
  | 'media_upload_limited';

export interface AccountRestriction {
  kind: RestrictionKind;
  reason_code: string;
  until: string | null;
  appealable: boolean;
}

export type ConnectionRequestsFrom = 'everyone' | 'shared_context' | 'nobody';
/** Contract `LocationPrecision`: how precisely a new story is located by default. */
export type PostLocationDefault = 'none' | 'destination' | 'place';

export interface Me {
  account: {
    id: string;
    email: string | null;
    email_verified: boolean;
    status: 'active' | 'pending_deletion';
    primary_locale: string;
    deletion_scheduled_for?: string | null;
    restrictions?: AccountRestriction[];
  };
  profile: {
    id: string;
    handle: string;
    display_name: string;
    bio: string | null;
    account_visibility: 'public' | 'private';
    avatar?: { id: string; status: string; url: string | null } | null;
    /** ISO 3166-1 alpha-2, or null when not given (PROF-001/003). */
    home_country_code?: string | null;
    travel_styles?: string[];
    interests?: string[];
    /** BCP 47 tags (PROF-003). */
    languages_spoken?: string[];
  };
  /** `ui_locale_automatic`: true (or absent) until the person picks a language. */
  preferences: {
    ui_locale: string;
    ui_locale_automatic?: boolean;
    time_zone: string;
    content_languages?: string[];
    currency_code?: string;
  };
  privacy: {
    discovery_enabled: boolean;
    search_engine_indexing: boolean;
    discovery_granularity?: 'city' | 'neighborhood';
    connection_requests_from?: ConnectionRequestsFrom;
    profile_visibility?: 'public' | 'connections';
    show_trips_on_profile?: boolean;
    /** Reciprocal: off also hides when others read my messages. */
    read_receipts_enabled?: boolean;
    post_location_default?: PostLocationDefault;
  };
  roles: string[];
  onboarding_completed: boolean;
  /** Server-computed; the UI uses it only for display (every gate is server-side). */
  entitlements?: { plan: 'free' | 'premium'; features?: Record<string, boolean> };
}

export interface AuthResult {
  tokens: SessionTokens;
  user: Me;
  is_new_user: boolean;
}

export interface LegalDocuments {
  terms_version: string;
  privacy_version: string;
  terms_url: string;
  privacy_url: string;
  community_guidelines_url?: string;
}

/** Contract `ClientConfig.support`: ``url`` is null until the public help page is published. */
export interface SupportContact {
  email: string;
  url: string | null;
}
