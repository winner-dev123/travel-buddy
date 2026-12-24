import 'server-only';
import { WEB_APP_VERSION } from './legal';
import { publicApi } from './platform';

/** What the traveler app needs from the platform's client-config (cached 5 minutes). */
export interface PlatformConfig {
  /** Web Push key (NOTIF-005); null when Web Push is off on the platform. */
  webPushKey: string | null;
  /** Machine translation of posts (POST-010, flag `post_translation`). */
  postTranslation: boolean;
  /** Social sign-in methods enabled on the platform (`auth_providers`); empty when unreachable. */
  authProviders: ('google' | 'apple')[];
}

const OFF: PlatformConfig = { webPushKey: null, postTranslation: false, authProviders: [] };

/** Unreachable platform → everything optional is off; the UI then says so instead of failing. */
export async function getPlatformConfig(locale = 'en'): Promise<PlatformConfig> {
  try {
    const api = await publicApi(locale);
    const config = await api.config.get({ platform: 'web', app_version: WEB_APP_VERSION }, { revalidate: 300, tags: ['client-config'] });
    return {
      webPushKey: config.web_push_vapid_public_key ?? null,
      postTranslation: config.feature_flags.post_translation === true,
      authProviders: (config.auth_providers ?? []).filter((p) => p === 'google' || p === 'apple'),
    };
  } catch {
    return OFF;
  }
}
