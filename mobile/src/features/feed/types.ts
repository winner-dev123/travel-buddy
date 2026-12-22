/** Subset of the contract's feed, post and comment schemas used by the app. */

export interface MediaRef {
  id: string;
  kind: 'image' | 'video' | 'audio';
  status: 'ready' | 'processing' | 'unavailable';
  url: string | null;
  /** Signed private media (chat photos, voice clips): when ``url`` stops working. */
  url_expires_at?: string | null;
  width?: number | null;
  height?: number | null;
  /** Video and audio: the length read from the file by the server (voice messages, DM-017). */
  duration_ms?: number | null;
  alt_text?: string | null;
  /** Who took a third-party photo and under which licence; shown wherever the photo is. */
  attribution?: MediaAttribution | null;
}

export interface MediaAttribution {
  text: string;
  license: string;
  url?: string | null;
}

export interface UserSummary {
  id: string;
  handle: string;
  display_name: string;
  avatar: MediaRef | null;
}

export interface DestinationSummary {
  id: string;
  kind: string;
  slug: string;
  path: string;
  name: string;
  country_code: string;
  country_name?: string | null;
  /** A town's state or province, or a neighbourhood's city (ADR-0035). */
  region_name?: string | null;
  /** Editorial cover with verified rights (DEST-007); most destinations have none. */
  cover?: MediaRef | null;
}

export type ReactionType = 'like' | 'love' | 'helpful' | 'wow';

export type PostKind =
  | 'text'
  | 'photo'
  | 'video'
  | 'story'
  | 'attraction_recommendation'
  | 'restaurant_recommendation'
  | 'review'
  | 'tip'
  | 'itinerary_summary'
  | 'experience';

export interface Post {
  id: string;
  author: UserSummary;
  kind: PostKind;
  body: string;
  language: string;
  visibility: string;
  primary_destination: DestinationSummary | null;
  /** A public place tagged with the 'place' precision (POST-002); null when none or taken down. */
  place?: { id: string; name: string; category: string; destination_id: string } | null;
  tags: string[];
  media: MediaRef[];
  published_at: string;
  edited_at: string | null;
  counts: {
    reactions: number;
    comments: number;
    bookmarks: number;
    shares: number;
    /** Reactions per kind (POST-005); absent on guest (public) posts. */
    reactions_by_type?: Partial<Record<ReactionType, number>>;
  };
  /** Reviews: 1 to 5 stars. */
  rating?: number | null;
  /** Itinerary summaries: the trip shared. */
  trip_id?: string | null;
  /** Absent on guest (public) posts. */
  viewer?: {
    reaction: ReactionType | null;
    bookmarked: boolean;
    is_author: boolean;
    can_comment: boolean;
    can_delete: boolean;
  };
}

export type FeedTab = 'for_you' | 'nearby' | 'following' | 'destinations';
export type FeedSource =
  'gps' | 'selected' | 'upcoming_trip' | 'interests' | 'global' | 'following';

export interface FeedPage {
  data: Post[];
  page: { next_cursor: string | null; has_more: boolean; reset?: boolean };
  context?: {
    destination: DestinationSummary | null;
    source: FeedSource;
    radius_km: number | null;
  };
}

export interface Comment {
  id: string;
  post_id: string;
  author: UserSummary | null;
  body: string | null;
  deleted: boolean;
  created_at: string;
  viewer?: { can_edit: boolean; can_delete: boolean };
  parent_comment_id?: string | null;
  reply_count?: number;
}

export interface Page<T> {
  data: T[];
  page: { next_cursor: string | null; has_more: boolean };
}
