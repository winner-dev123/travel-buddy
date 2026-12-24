'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { PlatformConfig } from '@/server/client-config';

/** Off by default, so components rendered outside the traveler shell (and tests) offer nothing extra. */
const PlatformContext = createContext<PlatformConfig>({ webPushKey: null, postTranslation: false, authProviders: [] });

export function PlatformProvider({ config, children }: { config: PlatformConfig; children: ReactNode }) {
  return <PlatformContext.Provider value={config}>{children}</PlatformContext.Provider>;
}

/** Platform feature switches from client-config (UI only; the API enforces them). */
export function usePlatform(): PlatformConfig {
  return useContext(PlatformContext);
}
