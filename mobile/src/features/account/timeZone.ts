import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';

import { deviceTimeZone, preferencesKey, updatePreferences } from './preferences';

/**
 * Keeps the account's time zone on the phone's, so quiet hours and challenge deadlines follow the
 * traveller across time zones instead of staying on the UTC every account starts with.
 */
export function useAccountTimeZone(queryClient: QueryClient): void {
  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const accountZone = useSessionStore((state) => state.me?.preferences.time_zone);
  const device = deviceTimeZone();
  const outOfStep =
    signedIn && accountZone !== undefined && device !== null && accountZone !== device;
  // One try per phone time zone: a failed save (say, a zone the server doesn't know) is retried
  // on the next launch, not in a loop.
  const tried = useRef<string | null>(null);

  useEffect(() => {
    if (!outOfStep || device === null || tried.current === device) return;
    tried.current = device;
    updatePreferences(getApiClient(), { time_zone: device })
      .then((saved) => {
        queryClient.setQueryData(preferencesKey, saved);
        const { me, setMe } = useSessionStore.getState();
        if (me) setMe({ ...me, preferences: { ...me.preferences, time_zone: saved.time_zone } });
      })
      .catch(() => undefined);
  }, [outOfStep, device, queryClient]);
}
