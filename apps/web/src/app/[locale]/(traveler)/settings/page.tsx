import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { LocaleCode } from '@travelbuddy/i18n';
import { Container } from '@travelbuddy/ui';
import { BrowserNotifications } from '@/features/notifications/browser-notifications';
import { BlockedUsers } from '@/features/settings/blocked-users';
import { DeleteAccount } from '@/features/settings/delete-account';
import { renewsAt } from '@/features/settings/renews';
import { PrivacySettingsForm } from '@/features/settings/privacy-settings';
import { TranslationSetting } from '@/features/settings/translation-setting';
import { getMe } from '@/server/viewer';
import { getPlatformConfig } from '@/server/client-config';

export default async function SettingsPage({ params }: { params: Promise<{ locale: LocaleCode }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [me, t, platform] = await Promise.all([getMe(locale), getTranslations('settings'), getPlatformConfig(locale)]);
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
        <BrowserNotifications vapidKey={platform.webPushKey} />
      </section>
      {platform.postTranslation ? (
        <section aria-labelledby="translation-heading" className="flex flex-col gap-3">
          <h2 id="translation-heading" className="text-lg font-semibold">
            {t('translation.heading')}
          </h2>
          <TranslationSetting />
        </section>
      ) : null}
      <section aria-labelledby="blocked-heading" className="flex flex-col gap-3">
        <h2 id="blocked-heading" className="text-lg font-semibold">
          {t('blocked.heading')}
        </h2>
        <BlockedUsers />
      </section>
      <section aria-labelledby="delete-heading" className="flex flex-col gap-3">
        <h2 id="delete-heading" className="text-lg font-semibold">
          {t('deleteAccount.heading')}
        </h2>
        {/* Keyed on the server state so a refresh after a change elsewhere remounts it. */}
        <DeleteAccount
          key={me.account.deletion_scheduled_for ?? 'active'}
          scheduledFor={me.account.deletion_scheduled_for ?? null}
          renews={renewsAt(me.entitlements)}
        />
      </section>
      <p className="text-sm text-muted-foreground">{t('more')}</p>
    </Container>
  );
}
