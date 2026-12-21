import { useQuery } from '@tanstack/react-query';

import { getApiClient } from '@/api';
import { useRealtimeStore } from '@/features/realtime/store';

import { accountKeys, unreadCount } from './api';

/**
 * How often the unread count is re-read while the realtime connection is down. With realtime
 * online, `notification.new` frames keep the count current and no polling happens. Without it
 * (the serverless staging API has no WebSocket gateway), new notifications would otherwise show
 * only after a screen change.
 */
export const UNREAD_POLL_MS = 30_000;

/** The signed-in member's unread notification count, shared by the bell and the Profile tab. */
export function useUnreadCount() {
  const live = useRealtimeStore((state) => state.status === 'online');
  return useQuery({
    queryKey: accountKeys.unread,
    queryFn: () => unreadCount(getApiClient()),
    refetchInterval: live ? false : UNREAD_POLL_MS,
  });
}
