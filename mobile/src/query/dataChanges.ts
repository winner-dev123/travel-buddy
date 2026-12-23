import type { Query, QueryClient } from '@tanstack/react-query';

/**
 * Calls `changed` when a query whose key passes `matches` gets data it didn't have before. A poll
 * that brings back the same data doesn't count: structural sharing keeps the previous object, so
 * the files kept on the device aren't rewritten every few seconds for nothing.
 * Returns the unsubscribe function.
 */
export function onQueryDataChanged(
  queryClient: QueryClient,
  matches: (key: readonly unknown[]) => boolean,
  changed: (query: Query) => void,
): () => void {
  const seen = new WeakMap<Query, unknown>();
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || !matches(event.query.queryKey)) return;
    const data: unknown = event.query.state.data;
    if (data === undefined || (seen.has(event.query) && seen.get(event.query) === data)) return;
    seen.set(event.query, data);
    changed(event.query);
  });
}
