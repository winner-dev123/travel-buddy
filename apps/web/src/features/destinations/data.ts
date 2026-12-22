import 'server-only';
import { cache } from 'react';
import { isApiError } from '@travelbuddy/api-client';
import type { AudioTourSummary, Destination, GroupCard, Guide, PublicPost } from '@travelbuddy/domain-types';
import { publicApi } from '@/server/platform';

const CATALOG = { revalidate: 3600, tags: ['destinations'] };

export const getDestination = cache(async (locale: string, path: string): Promise<Destination | null> => {
  const api = await publicApi(locale);
  try {
    // The slug (e.g. rio-de-janeiro-br) is unknown until the response arrives, so this fetch can't carry
    // `destination:<slug>`; the revalidation receiver maps destination:* to the `destinations` tag instead.
    return await api.destinations.lookup(path, CATALOG);
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
});

/** The destination's FREE editorial guide (anonymous per contract), if any. */
export const getFreeGuide = cache(async (locale: string, destinationId: string): Promise<Guide | null> => {
  const api = await publicApi(locale);
  try {
    const { data } = await api.destinations.guides(destinationId, CATALOG);
    const free = data.find((g) => g.tier === 'free');
    return free ? await api.guides.get(free.id, { ...CATALOG, tags: ['destinations', `guide:${free.id}`] }) : null;
  } catch (error) {
    if (isApiError(error) && (error.status === 401 || error.status === 403 || error.status === 404)) return null;
    throw error;
  }
});

export async function getDestinationStories(locale: string, destinationId: string, limit = 6): Promise<PublicPost[]> {
  const api = await publicApi(locale);
  const page = await api.publicPosts.list({ destination_id: destinationId, limit }, { revalidate: 60, tags: ['stories'] }).catch(() => null);
  return page?.data ?? [];
}

export async function getChildren(locale: string, destinationId: string) {
  const api = await publicApi(locale);
  const page = await api.destinations.children(destinationId, { limit: 50 }, CATALOG).catch(() => null);
  return page?.data ?? [];
}

/**
 * Public travel groups heading to this destination (GRP-004). Empty while the platform keeps
 * `group_public_visibility` off (403), or when groups are unavailable: the section is then hidden.
 */
export async function getDestinationGroups(locale: string, destinationId: string): Promise<GroupCard[]> {
  const api = await publicApi(locale);
  const page = await api.destinations.groups(destinationId, { limit: 6 }, { revalidate: 300, tags: ['groups'] }).catch(() => null);
  return page?.data.filter((g) => g.status === 'active') ?? [];
}

/** Audio tours for this destination (GUIDE-005); empty when there are none or they're unavailable. */
export async function getDestinationAudioTours(locale: string, destinationId: string): Promise<AudioTourSummary[]> {
  const api = await publicApi(locale);
  const result = await api.destinations.audioTours(destinationId, CATALOG).catch(() => null);
  return result?.data ?? [];
}
