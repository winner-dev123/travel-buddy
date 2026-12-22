import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { LocaleCode } from '@travelbuddy/i18n';
import { Container } from '@travelbuddy/ui';
import { BrowserNotifications } from '@/features/notifications/browser-notifications';
import { BlockedUsers } from '@/features/settings/blocked-users';
import { PrivacySettingsForm } from '@/features/settings/privacy-settings';
import { getMe } from '@/server/viewer';
import { getWebPushPublicKey } from '@/server/web-push';

export default async function SettingsPage({ params }: { params: Promise<{ locale: LocaleCode }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [me, t, vapidKey] = await Promise.all([getMe(locale), getTranslations('settings'), getWebPushPublicKey(locale)]);
  return (
    <Container className="flex max-w-3xl flex-col gap-6 py-8">
      <h1 className="font-display text-3xl font-semibold">{t('title')}</h1>
      <section aria-labelledby="privacy-heading" className="flex flex-col gap-3">
        <h2 id="privacy-heading" className="text-lg font-semibold">
          {t('privacy.heading')}
        </h2>
        <PrivacySettingsForm initial={me.privacy} />
      </section>
      <section aria-labelledby="push-heading" className="flex flex-col gap-3">
        <h2 id="push-heading" className="text-lg font-semibold">
          {t('push.heading')}
        </h2>
        <BrowserNotifications vapidKey={vapidKey} />
      </section>
      <section aria-labelledby="blocked-heading" className="flex flex-col gap-3">
        <h2 id="blocked-heading" className="text-lg font-semibold">
          {t('blocked.heading')}
        </h2>
        <BlockedUsers />
      </section>
      <p className="text-sm text-muted-foreground">{t('more')}</p>
    </Container>
  );
}
