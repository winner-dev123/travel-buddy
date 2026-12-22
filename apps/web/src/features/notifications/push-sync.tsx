'use client';

import { useEffect } from 'react';
import { useViewer } from '@/features/shell/viewer-context';
import { browserApi } from '@/lib/api-browser';
import { syncPush } from './web-push';

const SYNCED_KEY = 'tb-push-synced';

/**
 * Renews this browser's Web Push registration once per tab session (registrations belong to the
 * sign-in session). Does nothing unless the signed-in account turned notifications on here.
 */
export function PushSync({ vapidKey }: { vapidKey: string | null }) {
  const viewer = useViewer();
  useEffect(() => {
    if (!vapidKey) return;
    try {
      if (sessionStorage.getItem(SYNCED_KEY) === viewer.id) return;
      sessionStorage.setItem(SYNCED_KEY, viewer.id);
    } catch {
      return;
    }
    // Best effort: a failure only means no pushes until the next visit or a re-toggle.
    void syncPush(browserApi(), vapidKey, viewer.id).catch(() => undefined);
  }, [vapidKey, viewer.id]);
  return null;
}
