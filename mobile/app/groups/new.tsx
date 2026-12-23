import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice } from '@/components/Form';
import { useServerFlags } from '@/features/flags/serverFlags';
import { createGroup } from '@/features/groups/api';
import { createBody, GroupForm, type GroupFormValues } from '@/features/groups/GroupForm';
import {
  fetchCreationCost,
  formatCoins,
  isCoinPriceChanged,
  isInsufficientCoins,
  problemNumber,
  walletKeys,
} from '@/features/wallet/api';
import { NotEnoughCoins } from '@/features/wallet/NotEnoughCoins';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-092 New group (GRP-001..003): premium only; the server re-checks the entitlement. A
 * cover photo, dates, interests and a linked trip are optional. While coins are on (ADR-0042),
 * every new group costs coins (more past the groups Premium includes): the price is shown and
 * sent back, so nobody pays a price they didn't see. */
export default function NewGroupScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const key = useRef(getApiClient().newIdempotencyKey());
  const isOn = useServerFlags();
  const coinsOn = isOn('coins');
  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const premium = useSessionStore(
    (state) => state.me?.entitlements?.features?.['groups.create'] ?? false,
  );
  const cost = useQuery({
    queryKey: walletKeys.creationCost,
    queryFn: () => fetchCreationCost(getApiClient()),
    enabled: coinsOn && premium,
  });
  const price = coinsOn && typeof cost.data?.coins === 'number' ? cost.data : null;

  const create = useMutation({
    mutationFn: (values: GroupFormValues) =>
      createGroup(getApiClient(), key.current, {
        ...createBody(values),
        ...(price ? { coin_cost: price.coins } : {}),
      }),
    onSuccess: (group) => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      void queryClient.invalidateQueries({ queryKey: walletKeys.wallet });
      router.replace({ pathname: '/groups/[id]', params: { id: group.id } });
    },
    onError: (error) => {
      // The price or the balance moved: show the current ones before asking again.
      if (isCoinPriceChanged(error) || isInsufficientCoins(error)) void cost.refetch();
    },
  });
  const needsPremium =
    create.error instanceof ApiProblem && create.error.code === 'entitlement_required';
  const shortOfCoins = isInsufficientCoins(create.error);
  const priceChanged = isCoinPriceChanged(create.error);
  const newPrice = priceChanged ? (problemNumber(create.error, 'coins') ?? price?.coins) : null;
  const error =
    shortOfCoins || priceChanged
      ? null
      : needsPremium
        ? t('groups.premiumNote')
        : create.error instanceof ApiProblem && create.error.code === 'quota_exceeded'
          ? t('groups.quota')
          : create.error instanceof ApiProblem && create.error.code === 'validation_failed'
            ? t('groups.form.invalid')
            : create.error instanceof ApiProblem && create.error.code === 'feature_disabled'
              ? t('groups.form.accessUnavailable')
              : create.isError
                ? t('user.actionFailed')
                : null;
  const notAllowed = price !== null && !price.allowed;

  const costLine =
    price && price.coins > 0 ? (
      <View
        style={[
          styles.cost,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.borderAccent,
            borderRadius: theme.radii.md,
            padding: theme.spacing[3],
            gap: theme.spacing[1],
          },
        ]}
        testID="group-coin-cost"
      >
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {t('coins.create.cost', {
            count: price.coins,
            n: formatCoins(price.coins, i18n.language),
            balance: formatCoins(price.balance, i18n.language),
          })}
        </Text>
        {price.extra_group ? (
          <Text
            style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
            testID="group-coin-extra"
          >
            {t('coins.create.extra', { count: price.included })}
          </Text>
        ) : null}
      </View>
    ) : null;

  // Only Premium travellers create groups (GRP-001): a link straight here asks first.
  if (!premium) {
    return (
      <SafeAreaView
        edges={['bottom']}
        style={[styles.fill, { backgroundColor: theme.colors.background }]}
      >
        <Stack.Screen options={{ headerShown: true, title: t('groups.create') }} />
        <View style={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
          <Notice tone="info" testID="group-create-gate">
            {signedIn ? t('groups.premiumNote') : t('groups.signInToCreate')}
          </Notice>
          {signedIn ? (
            <Button
              label={t('paywall.seePremium')}
              icon="diamond-outline"
              onPress={() =>
                router.replace({ pathname: '/paywall', params: { reason: 'groups.create' } })
              }
              testID="group-create-see-premium"
            />
          ) : (
            <Button
              label={t('account.goToSignIn')}
              onPress={() => router.replace('/sign-in')}
              testID="group-create-sign-in"
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('groups.create') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
      >
        <GroupForm
          submitLabel={t('groups.create')}
          onSubmit={(values) => create.mutate(values)}
          busy={create.isPending}
          error={error}
          submitTestID="group-create"
          footer={
            <>
              {costLine}
              {notAllowed ? (
                <Notice tone="info" testID="group-coin-not-allowed">
                  {t('coins.create.notAllowed')}
                </Notice>
              ) : null}
              {priceChanged && newPrice !== null && newPrice !== undefined ? (
                <Notice tone="info" testID="group-coin-price-changed">
                  {t('coins.create.priceChanged', {
                    count: newPrice,
                    n: formatCoins(newPrice, i18n.language),
                  })}
                </Notice>
              ) : null}
              {shortOfCoins ? (
                <NotEnoughCoins error={create.error} testID="group-coins-short" />
              ) : null}
            </>
          }
          // Wait for the price while coins are on, so the one shown is the one sent.
          submitDisabled={(coinsOn && cost.isPending) || notAllowed || cost.isRefetching}
        />
        {needsPremium ? (
          <Button
            label={t('paywall.seePremium')}
            variant="secondary"
            icon="diamond-outline"
            onPress={() =>
              router.push({ pathname: '/paywall', params: { reason: 'groups.create' } })
            }
            testID="group-see-premium"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cost: { borderWidth: 1 },
});
