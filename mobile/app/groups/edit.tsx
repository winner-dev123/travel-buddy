import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Notice } from '@/components/Form';
import { useServerFlags } from '@/features/flags/serverFlags';
import { getGroup, groupKeys, updateGroup } from '@/features/groups/api';
import { changedFields, GroupForm, type GroupFormValues } from '@/features/groups/GroupForm';
import {
  buyCapacity,
  capacityCost,
  FREE_CAPACITY,
  fetchWallet,
  formatCoins,
  isCoinPriceChanged,
  isInsufficientCoins,
  walletKeys,
} from '@/features/wallet/api';
import { NotEnoughCoins } from '@/features/wallet/NotEnoughCoins';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-072 Edit group (GRP-003): admins with `group.edit` change the name, plan, cover, dates,
 * interests, linked trip, capacity, and (when the server allows it) who can find and join the
 * group (GRP-004, GRP-006). Only changed fields are sent, with the version read. Seats above the
 * group's limit (50 unless bought) cost coins (ADR-0042): the price is shown under the capacity,
 * and saving buys them first; the other changes then follow as a `PATCH`. */
export default function EditGroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const seatsKey = useRef(getApiClient().newIdempotencyKey());
  const isOn = useServerFlags();
  const group = useQuery({
    queryKey: groupKeys.detail(id),
    queryFn: () => getGroup(getApiClient(), id),
  });
  const canEdit = group.data?.my_membership?.permissions.includes('group.edit') ?? false;
  const coinsOn = isOn('coins');
  const wallet = useQuery({
    queryKey: walletKeys.wallet,
    queryFn: () => fetchWallet(getApiClient()),
    enabled: coinsOn && canEdit,
  });
  const prices = coinsOn ? wallet.data?.prices : undefined;
  const limit = group.data?.capacity_limit ?? FREE_CAPACITY;
  const save = useMutation({
    mutationFn: async (values: GroupFormValues) => {
      let current = group.data!;
      const changes = changedFields(current, values);
      const wanted = changes.member_capacity;
      const seats = wanted !== undefined && prices ? capacityCost(prices, limit, wanted) : null;
      if (wanted !== undefined && wanted > limit && seats) {
        // Seats first: if they can't be bought, nothing else has changed yet.
        current = await buyCapacity(getApiClient(), id, seatsKey.current, wanted, seats.coins);
        seatsKey.current = getApiClient().newIdempotencyKey();
        queryClient.setQueryData(groupKeys.detail(id), current);
        void queryClient.invalidateQueries({ queryKey: walletKeys.wallet });
        delete changes.member_capacity;
      }
      if (Object.keys(changes).length === 0) return current;
      return updateGroup(getApiClient(), id, current.version, changes);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(groupKeys.detail(id), updated);
      void queryClient.invalidateQueries({ queryKey: groupKeys.mine });
      router.back();
    },
    onError: (error) => {
      if (error instanceof ApiProblem && error.code === 'precondition_failed') {
        void queryClient.invalidateQueries({ queryKey: groupKeys.detail(id) });
      }
      if (isCoinPriceChanged(error) || isInsufficientCoins(error)) {
        void queryClient.invalidateQueries({ queryKey: walletKeys.wallet });
      }
    },
  });
  const code = save.error instanceof ApiProblem ? save.error.code : null;
  const error =
    code === 'insufficient_coins'
      ? null
      : code === 'coin_price_changed'
        ? t('coins.seats.priceChanged')
        : code === 'precondition_failed'
          ? t('groups.form.stale')
          : code === 'entitlement_required'
            ? t('groups.form.capacityPremium')
            : code === 'validation_failed'
              ? t('groups.form.invalid')
              : code === 'feature_disabled'
                ? t('groups.form.accessUnavailable')
                : save.isError
                  ? t('user.actionFailed')
                  : null;

  if (group.isPending) {
    return <ActivityIndicator color={theme.colors.primary} style={styles.loading} />;
  }
  const data = group.data;
  // With coins on, seats above the limit can be bought up to the staff maximum.
  const maxCapacity = prices ? Math.max(prices.max_capacity, limit) : limit;
  const seatsNote = (capacity: number) => {
    if (!prices || capacity <= limit) return null;
    const seats = capacityCost(prices, limit, capacity);
    if (!seats) return null;
    return (
      <View
        style={[
          styles.seats,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.borderAccent,
            borderRadius: theme.radii.md,
            padding: theme.spacing[3],
            gap: theme.spacing[1],
          },
        ]}
        testID="group-buy-seats"
      >
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {t('coins.seats.cost', {
            count: seats.coins,
            n: formatCoins(seats.coins, i18n.language),
            limit: formatCoins(limit, i18n.language),
          })}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {t('coins.seats.detail', {
            seats: formatCoins(seats.newLimit, i18n.language),
            max: formatCoins(prices.max_capacity, i18n.language),
            balance: formatCoins(wallet.data?.balance ?? 0, i18n.language),
          })}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('groups.form.editTitle') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
      >
        {!data ? (
          <Notice tone="error">{t('groups.notFound')}</Notice>
        ) : !canEdit ? (
          <Notice tone="info" testID="group-edit-forbidden">
            {t('groups.form.notAllowed')}
          </Notice>
        ) : (
          // Keyed by version: a reload after someone else's change starts from their values.
          <GroupForm
            key={data.version}
            initial={data}
            submitLabel={t('groups.form.save')}
            onSubmit={(values) => save.mutate(values)}
            busy={save.isPending}
            error={error}
            submitTestID="group-save"
            maxCapacity={maxCapacity}
            capacityNote={seatsNote}
            footer={
              isInsufficientCoins(save.error) ? (
                <NotEnoughCoins error={save.error} testID="group-seats-short" />
              ) : null
            }
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  seats: { borderWidth: 1 },
});
