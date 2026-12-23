import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { describeAuthError } from '@/auth/errors';
import { signOut } from '@/auth/session';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { Button, Notice } from '@/components/Form';
import { MenuGroup, MenuRow } from '@/components/MenuRow';
import { ScreenTitle } from '@/components/ScreenTitle';
import { accountKeys, cancelDeletion, fetchEntitlements } from '@/features/account/api';
import { useUnreadCount } from '@/features/account/useUnreadCount';
import { Avatar } from '@/features/feed/PostCard';
import type { UserSummary } from '@/features/feed/types';
import { useServerFlags } from '@/features/flags/serverFlags';
import { fetchWallet, formatCoins, walletKeys } from '@/features/wallet/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-100 Profile (Phase 1 slice): account, display name, privacy summary, sign out. */
export default function ProfileScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const status = useSessionStore((state) => state.status);
  const me = useSessionStore((state) => state.me);

  if (status === 'restoring') {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator color={theme.colors.primary} />
      </SafeAreaView>
    );
  }

  if (status !== 'signed_in' || !me) {
    return (
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
        <View
          style={{ padding: theme.spacing[6], gap: theme.spacing[4] }}
          testID="profile-signed-out"
        >
          <ScreenTitle brand title={t('account.signedOutTitle')} />
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('account.signedOutBody')}
          </Text>
          <Button
            label={t('account.goToSignIn')}
            onPress={() => router.push('/sign-in')}
            testID="profile-go-to-sign-in"
          />
        </View>
      </SafeAreaView>
    );
  }

  return <SignedInProfile me={me} />;
}

function SignedInProfile({ me }: { me: Me }) {
  const isOn = useServerFlags();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unread = useUnreadCount();
  // Only offered while billing is on and the member is on the free plan (BILL-004).
  const entitlements = useQuery({
    queryKey: accountKeys.entitlements,
    queryFn: () => fetchEntitlements(getApiClient()),
    enabled: isOn('billing'),
  });
  const offerPremium = isOn('billing') && entitlements.data?.plan === 'free';
  const wallet = useQuery({
    queryKey: walletKeys.wallet,
    queryFn: () => fetchWallet(getApiClient()),
    enabled: isOn('coins'),
  });
  const balance = typeof wallet.data?.balance === 'number' ? wallet.data.balance : undefined;
  const restrictions = me.account.restrictions ?? [];
  const pending = me.account.status === 'pending_deletion';

  async function undoDeletion(): Promise<void> {
    setError(null);
    setCancelling(true);
    try {
      await cancelDeletion(getApiClient());
    } catch (caught) {
      setError(describeAuthError(caught, t));
    } finally {
      setCancelling(false);
    }
  }

  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language);

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
      <ScrollView
        contentContainerStyle={{
          padding: theme.spacing[4],
          paddingBottom: theme.spacing[10],
          gap: theme.spacing[5],
        }}
        testID="profile-signed-in"
      >
        <ScreenTitle title={t('tabs.profile')} />
        <View style={[styles.hero, { gap: theme.spacing[4] }]}>
          <Avatar
            user={{
              id: me.profile.id,
              handle: me.profile.handle,
              display_name: me.profile.display_name,
              avatar: (me.profile.avatar as UserSummary['avatar']) ?? null,
            }}
            size={88}
            ring
          />
          <View style={styles.heroText}>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title1, { color: theme.colors.textPrimary }]}
              numberOfLines={2}
              testID="profile-display-name"
            >
              {me.profile.display_name}
            </Text>
            <Text
              style={[theme.typography.label, { color: theme.colors.primary }]}
              testID="profile-handle"
            >
              @{me.profile.handle}
              {me.profile.account_visibility === 'private' ? ` · ${t('account.private')}` : ''}
            </Text>
            <Text
              style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
              numberOfLines={1}
              testID="profile-email"
            >
              {`${me.account.email ?? '—'} · ${
                me.account.email_verified ? t('account.verified') : t('account.notVerified')
              }`}
            </Text>
          </View>
        </View>
        {me.profile.bio ? (
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
            {me.profile.bio}
          </Text>
        ) : null}
        {pending ? (
          <View style={{ gap: theme.spacing[2] }} testID="profile-deletion-pending">
            <Notice tone="error">
              {t('account.deletionPending', {
                date: me.account.deletion_scheduled_for
                  ? date(me.account.deletion_scheduled_for)
                  : '—',
              })}
            </Notice>
            <Button
              label={t('account.cancelDeletion')}
              onPress={() => void undoDeletion()}
              busy={cancelling}
              testID="profile-cancel-deletion"
            />
          </View>
        ) : null}
        {restrictions.map((restriction) => (
          <Notice
            tone="info"
            key={restriction.kind}
            testID={`profile-restriction-${restriction.kind}`}
          >
            {restriction.until
              ? t('account.restrictionUntil', {
                  what: t(`account.restrictions.${restriction.kind}`),
                  date: date(restriction.until),
                })
              : t('account.restriction', { what: t(`account.restrictions.${restriction.kind}`) })}
          </Notice>
        ))}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <MenuGroup title={t('profileMenu.account')}>
          <MenuRow
            icon="eye-outline"
            label={t('profileMenu.viewProfile')}
            description={t('profileMenu.describe.viewProfile')}
            onPress={() => router.push({ pathname: '/user/[id]', params: { id: me.profile.id } })}
            testID="profile-menu-view"
          />
          <MenuRow
            icon="notifications-outline"
            label={t('notifications.title')}
            description={t('profileMenu.describe.notifications')}
            detail={unread.data ? String(unread.data) : undefined}
            onPress={() => router.push('/notifications')}
            testID="profile-menu-notifications"
          />
          <MenuRow
            icon="person-outline"
            label={t('account.editProfile')}
            onPress={() => router.push('/settings/profile')}
            testID="profile-menu-edit"
          />
          {me.profile.account_visibility === 'private' ? (
            <MenuRow
              icon="person-add-outline"
              label={t('followRequests.title')}
              onPress={() => router.push('/settings/follow-requests')}
              testID="profile-menu-follow-requests"
            />
          ) : null}
          <MenuRow
            icon="lock-closed-outline"
            label={t('account.privacyHeading')}
            description={t('profileMenu.describe.privacy')}
            onPress={() => router.push('/settings/privacy')}
            testID="profile-menu-privacy"
          />
          <MenuRow
            icon="phone-portrait-outline"
            label={t('sessions.title')}
            onPress={() => router.push('/settings/sessions')}
            testID="profile-menu-sessions"
          />
          <MenuRow
            icon="star-outline"
            label={t('subscription.title')}
            onPress={() => router.push('/settings/subscription')}
            testID="profile-menu-subscription"
          />
          {isOn('coins') ? (
            <MenuRow
              icon="wallet-outline"
              label={t('coins.title')}
              description={t('profileMenu.describe.coins')}
              detail={balance !== undefined ? formatCoins(balance, i18n.language) : undefined}
              onPress={() => router.push('/coins')}
              testID="profile-menu-coins"
            />
          ) : null}
        </MenuGroup>
        <MenuGroup title={t('profileMenu.travel')}>
          <MenuRow
            icon="airplane-outline"
            label={t('upcoming.title')}
            description={t('profileMenu.describe.upcoming')}
            onPress={() => router.push('/settings/upcoming')}
            testID="profile-menu-upcoming"
          />
          <MenuRow
            icon="bookmark-outline"
            label={t('saved.title')}
            onPress={() => router.push('/saved')}
            testID="profile-menu-saved"
          />
          <MenuRow
            icon="albums-outline"
            label={t('bookmarks.title')}
            onPress={() => router.push('/bookmarks')}
            testID="profile-menu-bookmarks"
          />
          <MenuRow
            icon="ribbon-outline"
            label={t('challenges.badges.title')}
            description={t('profileMenu.describe.badges')}
            onPress={() => router.push({ pathname: '/user/badges', params: { id: me.profile.id } })}
            testID="profile-menu-badges"
          />
          <MenuRow
            icon="gift-outline"
            label={t('challenges.myRewards')}
            onPress={() => router.push('/rewards')}
            testID="profile-menu-rewards"
          />
          {isOn('provider_marketplace') ? (
            <MenuRow
              icon="compass-outline"
              label={t('providers.myRequests')}
              onPress={() => router.push('/provider-requests')}
              testID="profile-menu-provider-requests"
            />
          ) : null}
          {isOn('provider_marketplace') ? (
            <MenuRow
              icon="briefcase-outline"
              label={t('providers.mine.title')}
              onPress={() => router.push('/providers/mine')}
              testID="profile-menu-providers"
            />
          ) : null}
        </MenuGroup>
        <MenuGroup title={t('profileMenu.preferences')}>
          <MenuRow
            icon="moon-outline"
            label={t('appearance.title')}
            onPress={() => router.push('/settings/appearance')}
            testID="profile-menu-appearance"
          />
          <MenuRow
            icon="chatbubbles-outline"
            label={t('chatSettings.title')}
            onPress={() => router.push('/settings/chat')}
            testID="profile-menu-chat"
          />
          <MenuRow
            icon="options-outline"
            label={t('notificationSettings.title')}
            onPress={() => router.push('/settings/notifications')}
            testID="profile-menu-notification-settings"
          />
          <MenuRow
            icon="language-outline"
            label={t('languageSettings.title')}
            onPress={() => router.push('/settings/language')}
            testID="profile-menu-language"
          />
          <MenuRow
            icon="sparkles-outline"
            label={t('aiPersonalisation.title')}
            onPress={() => router.push('/settings/ai-personalisation')}
            testID="profile-menu-ai-personalisation"
          />
        </MenuGroup>
        <MenuGroup title={t('profileMenu.support')}>
          <MenuRow
            icon="shield-outline"
            label={t('safetyCenter.title')}
            onPress={() => router.push('/settings/safety')}
            testID="profile-menu-safety"
          />
          <MenuRow
            icon="ban-outline"
            label={t('account.blocked')}
            description={t('profileMenu.describe.blocked')}
            onPress={() => router.push('/settings/blocked')}
            testID="profile-menu-blocked"
          />
          <MenuRow
            icon="download-outline"
            label={t('account.yourData')}
            onPress={() => router.push('/settings/data')}
            testID="profile-menu-data"
          />
          <MenuRow
            icon="help-buoy-outline"
            label={t('help.title')}
            onPress={() => router.push('/settings/help')}
            testID="profile-menu-help"
          />
          {!pending ? (
            <MenuRow
              icon="trash-outline"
              label={t('account.deleteAccount')}
              description={t('profileMenu.describe.delete')}
              destructive
              onPress={() => router.push('/settings/delete-account')}
              testID="profile-menu-delete"
            />
          ) : null}
        </MenuGroup>
        {offerPremium ? (
          <Button
            label={t('paywall.getPremium')}
            icon="diamond-outline"
            onPress={() => router.push('/paywall')}
            testID="profile-get-premium"
          />
        ) : null}
        <Button
          variant="secondary"
          label={t('account.signOut')}
          onPress={() => void signOut(getApiClient())}
          testID="profile-sign-out"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hero: { flexDirection: 'row', alignItems: 'center' },
  heroText: { flex: 1, gap: 4 },
});
