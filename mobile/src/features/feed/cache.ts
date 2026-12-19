import type { QueryClient } from '@tanstack/react-query';

import type { Post } from './types';

/**
 * Keeps one story's likes, comments and saves the same wherever it is cached: the feed tabs,
 * the story screen, saved stories, profiles. A story is copied into each of those lists, so a
 * change made on one screen is written into every copy instead of waiting for each list to
 * be loaded again.
 */

function isPost(value: object, id: string): value is Post {
  return (value as Post).id === id && typeof (value as Post).counts === 'object';
}

/** A copy of `value` with the story replaced, or `value` itself when it doesn't hold the story
 * (so untouched queries keep their data and don't render again). */
function replaceIn(value: unknown, id: string, change: (post: Post) => Post): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const replaced = replaceIn(item, id, change);
      if (replaced !== item) changed = true;
      return replaced;
    });
    return changed ? next : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  if (isPost(value, id)) return change(value);
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const replaced = replaceIn(item, id, change);
    if (replaced !== item) changed = true;
    next[key] = replaced;
  }
  return changed ? next : value;
}

/** Applies `change` to every cached copy of the story `id`. */
export function updateCachedPost(
  queryClient: QueryClient,
  id: string,
  change: (post: Post) => Post,
): void {
  for (const query of queryClient.getQueryCache().getAll()) {
    const data = query.state.data;
    if (data === undefined) continue;
    const next = replaceIn(data, id, change);
    if (next !== data) queryClient.setQueryData(query.queryKey, next);
  }
}

/** The comment count moved by `by` (a comment written or deleted). */
export function countComment(queryClient: QueryClient, id: string, by: 1 | -1): void {
  updateCachedPost(queryClient, id, (post) => ({
    ...post,
    counts: { ...post.counts, comments: Math.max(0, post.counts.comments + by) },
  }));
}
