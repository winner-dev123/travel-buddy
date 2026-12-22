import { create } from 'zustand';

import type { DestinationSummary, FeedTab, PostKind } from './types';

/** `GET /v1/feed` `sort`: the ranking (default), newest first, or most reactions first. */
export type FeedSort = 'ranked' | 'recent' | 'popular';

/** What the feed filter sheet chooses (FEED-003), kept per tab for the session. */
export interface FeedFilters {
  /** A town, neighbourhood or country (For you and Destinations only). */
  destination: DestinationSummary | null;
  sort: FeedSort;
  /** Nearby only; the API accepts 1 to 50 km. */
  radiusKm: number;
  /** A primary language subtag (`pt`), or null for the languages set in the account. */
  language: string | null;
  category: PostKind | null;
  /** One tag, normalized as the API stores it (`street food`). */
  tag: string | null;
}

export const DEFAULT_FILTERS: FeedFilters = {
  destination: null,
  sort: 'ranked',
  radiusKm: 10,
  language: null,
  category: null,
  tag: null,
};

export const SORTS: readonly FeedSort[] = ['ranked', 'recent', 'popular'];
export const RADII_KM: readonly number[] = [5, 10, 25, 50];
/** The story types offered as filters (null: all of them). */
export const CATEGORY_FILTERS: readonly (PostKind | null)[] = [
  null,
  'tip',
  'experience',
  'attraction_recommendation',
  'restaurant_recommendation',
  'review',
  'itinerary_summary',
];
/** The app's languages; stories are matched on the primary subtag. */
export const CONTENT_LANGUAGES: readonly string[] = ['en', 'es', 'pt', 'fr', 'de'];

/** Whether a filter means anything on a tab: the API ignores a destination on Nearby and
 * Following, and the radius everywhere but Nearby. */
export function appliesTo(tab: FeedTab, filter: 'destination' | 'radiusKm'): boolean {
  if (filter === 'radiusKm') return tab === 'nearby';
  return tab === 'for_you' || tab === 'destinations';
}

/** How many filters differ from the defaults on this tab (the indicator on the button). */
export function activeFilterCount(tab: FeedTab, filters: FeedFilters): number {
  let count = 0;
  if (appliesTo(tab, 'destination') && filters.destination) count += 1;
  if (appliesTo(tab, 'radiusKm') && filters.radiusKm !== DEFAULT_FILTERS.radiusKm) count += 1;
  if (filters.sort !== DEFAULT_FILTERS.sort) count += 1;
  if (filters.language) count += 1;
  if (filters.category) count += 1;
  if (filters.tag) count += 1;
  return count;
}

/** The API's tag rules (social `clean_tags`): no `#`, single spaces, lower case, 40 at most. */
export function normalizeTag(raw: string): string {
  return raw.replace(/^#+/, '').trim().split(/\s+/).join(' ').toLowerCase();
}

export const TAG_MAX_LENGTH = 40;

interface FeedFilterState {
  tab: FeedTab;
  filters: Partial<Record<FeedTab, FeedFilters>>;
  setTab: (tab: FeedTab) => void;
  setFilters: (tab: FeedTab, filters: FeedFilters) => void;
  resetFilters: (tab: FeedTab) => void;
  /** A tag tapped on a story: For you, filtered by that tag only. */
  openTag: (tag: string) => void;
  /** Back to For you without filters. */
  resetAll: () => void;
}

/** In memory only: a new session starts unfiltered. */
export const useFeedFilters = create<FeedFilterState>()((set) => ({
  tab: 'for_you',
  filters: {},
  setTab: (tab) => set({ tab }),
  setFilters: (tab, filters) => set((state) => ({ filters: { ...state.filters, [tab]: filters } })),
  resetFilters: (tab) =>
    set((state) => ({ filters: { ...state.filters, [tab]: DEFAULT_FILTERS } })),
  openTag: (tag) =>
    set((state) => ({
      tab: 'for_you',
      filters: { ...state.filters, for_you: { ...DEFAULT_FILTERS, tag: normalizeTag(tag) } },
    })),
  resetAll: () => set({ tab: 'for_you', filters: {} }),
}));

/** The filters of one tab, the defaults until some are chosen. */
export function useTabFilters(tab: FeedTab): FeedFilters {
  return useFeedFilters((state) => state.filters[tab] ?? DEFAULT_FILTERS);
}
