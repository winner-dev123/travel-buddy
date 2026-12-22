import 'server-only';
import { WEB_APP_VERSION } from './legal';
import { publicApi } from './platform';

/**
 * The platform's Web Push key (client-config `web_push_vapid_public_key`, NOTIF-005). Null when
 * Web Push is off on the platform, or the platform is unreachable: the switch then says so.
 */
export async function getWebPushPublicKey(locale = 'en'): Promise<string | null> {
  try {
    const api = await publicApi(locale);
    const config = await api.config.get({ platform: 'web', app_version: WEB_APP_VERSION }, { revalidate: 300, tags: ['client-config'] });
    return config.web_push_vapid_public_key ?? null;
  } catch {
    return null;
  }
}
