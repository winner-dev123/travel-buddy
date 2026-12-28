import type { QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { getPurchaseMode } from '@/config/env';
import { accountKeys } from '@/features/account/api';
import { walletKeys } from '@/features/wallet/api';

import { settlePending } from './store';

/**
 * Store builds only: once signed in, hand the backend any purchase the store still holds (paid
 * while offline, approved later, or the app closed mid-purchase), then refresh Premium and the
 * coin balance if anything was granted. A failure leaves it with the store for the next start.
 */
export function useStoreSettlement(queryClient: QueryClient): void {
  const status = useSessionStore((state) => state.status);
  useEffect(() => {
    if (status !== 'signed_in' || getPurchaseMode() !== 'store') return;
    settlePending(getApiClient())
      .then((granted) => {
        if (granted === 0) return;
        void queryClient.invalidateQueries({ queryKey: accountKeys.entitlements });
        void queryClient.invalidateQueries({ queryKey: walletKeys.wallet });
      })
      .catch(() => undefined);
  }, [status, queryClient]);
}
