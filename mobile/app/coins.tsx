import Ionicons from '@expo/vector-icons/Ionicons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { getPurchaseMode } from '@/config/env';
import {
  billingKeys,
  fetchCoinPacks,
  storePlatform,
  type Offer,
  verifyWithTestStore,
} from '@/features/billing/purchases';
import { buyWithStore, loadStoreProducts, StorePurchaseError } from '@/features/billing/store';
import { ServerFeature } from '@/features/flags/serverFlags';
import {
  type CoinEntry,
  fetchWallet,
  formatCoins,
  listCoinEntries,
  walletKeys,
} from '@/features/wallet/api';
import { useAppTheme } from '@/theme/useAppTheme';

/**
 * Coins (ADR-0042): my balance, the packs on sale and my coin history. Coins pay for group costs
 * and rewards and never turn back into money. Packs are bought through the App Store or Google
 * Play only (ADR-0031): no web prices and no link to buy elsewhere. Store builds show the store's
 * prices and buy through it; other release builds list the packs without a buy button;
 * development builds use the test store.
 */
export default function CoinsScreen() {
  return (
    <ServerFeature anyOf={['coins']}>
      <Coins />
    </ServerFeature>
  );
}

function Coins() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const mode = getPurchaseMode();
  const wallet = useQuery({
    queryKey: walletKeys.wallet,
    queryFn: () => fetchWallet(getApiClient()),
  });
  const packs = useQuery({
    queryKey: billingKeys.coinPacks(storePlatform()),
    queryFn: () => fetchCoinPacks(getApiClient()),
  });
  const history = useInfiniteQuery({
    queryKey: walletKeys.entries,
    queryFn: ({ pageParam }) => listCoinEntries(getApiClient(), pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
  });
  // Every pack bought is a new purchase: one key per tap, reused only by the client's own retry.
  // The store's own prices; a pack it doesn't know can't be bought (store builds only).
  const products = useQuery({
    queryKey: [
      ...billingKeys.storeProducts(storePlatform()),
      (packs.data ?? []).map((p) => p.sku).join(','),
    ],
    queryFn: () => loadStoreProducts(packs.data ?? []),
    enabled: mode === 'store' && packs.isSuccess,
  });
  const buy = useMutation({
    mutationFn: (pack: Offer) => {
      const key = getApiClient().newIdempotencyKey();
      if (mode !== 'store') return verifyWithTestStore(getApiClient(), pack, key);
      const product = products.data?.[pack.sku];
      if (!product) throw new StorePurchaseError('unavailable');
      return buyWithStore(getApiClient(), pack, product, key);
    },
    // The balance, the history and the group creation cost (it shows the balance) all refresh.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: walletKeys.wallet }),
  });
  const rows = history.data?.pages.flatMap((page) => page.data) ?? [];
  const balance = wallet.data?.balance;
  const card = {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderAccent,
    borderRadius: theme.radii.lg,
    padding: theme.spacing[4],
  };

  // Extra seats carry the limit before and after ("50→100"), not words someone wrote.
  const seats = (item: CoinEntry) =>
    item.kind === 'group_capacity' ? /^(\d+)→(\d+)$/.exec(item.note ?? '') : null;
  const describe = (item: CoinEntry): string => {
    const who = item.counterparty?.display_name;
    const limits = seats(item);
    const parts = [
      who ? t(item.kind === 'reward_sent' ? 'coins.to' : 'coins.from', { name: who }) : null,
      item.group?.name ?? null,
      limits
        ? t('coins.seatsLine', {
            from: formatCoins(Number(limits[1]), i18n.language),
            to: formatCoins(Number(limits[2]), i18n.language),
          })
        : null,
    ];
    return parts.filter(Boolean).join(' · ');
  };

  const renderItem = ({ item }: { item: CoinEntry }) => {
    const title = t(`coins.kind.${item.kind}`);
    const detail = describe(item);
    const amount = formatCoins(item.coins, i18n.language, true);
    const note = seats(item) ? null : item.note;
    const date = new Date(item.created_at).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    return (
      <View
        style={[styles.entry, { borderBottomColor: theme.colors.divider, gap: theme.spacing[1] }]}
        accessible
        accessibilityLabel={[title, detail, note, amount, date].filter(Boolean).join(', ')}
        testID={`coins-entry-${item.id}`}
      >
        <View style={styles.line}>
          <Text
            style={[theme.typography.bodyStrong, styles.fill, { color: theme.colors.textPrimary }]}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text
            style={[
              theme.typography.bodyStrong,
              { color: item.coins > 0 ? theme.colors.primary : theme.colors.textPrimary },
            ]}
            testID={`coins-entry-amount-${item.id}`}
          >
            {amount}
          </Text>
        </View>
        {detail ? (
          <Text
            style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
            numberOfLines={1}
          >
            {detail}
          </Text>
        ) : null}
        {note ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textPrimary }]}>
            “{note}”
          </Text>
        ) : null}
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {date}
        </Text>
      </View>
    );
  };

  const header = (
    <View style={{ gap: theme.spacing[4], paddingBottom: theme.spacing[2] }}>
      <View style={[styles.card, card, styles.center, { gap: theme.spacing[1] }]}>
        <View style={[styles.well, { backgroundColor: theme.colors.primaryMuted }]}>
          <Ionicons
            name="wallet-outline"
            size={22}
            color={theme.colors.onPrimaryMuted}
            accessible={false}
          />
        </View>
        <Text style={[theme.typography.overline, styles.upper, { color: theme.colors.primary }]}>
          {t('coins.balance')}
        </Text>
        {wallet.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {balance !== undefined ? (
          <Text
            accessibilityLabel={t('coins.amount', {
              count: balance,
              coins: formatCoins(balance, i18n.language),
            })}
            style={[
              theme.typography.display,
              { color: balance < 0 ? theme.colors.danger : theme.colors.textPrimary },
            ]}
            testID="coins-balance"
          >
            {formatCoins(balance, i18n.language)}
          </Text>
        ) : null}
        {balance !== undefined ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('coins.unit', { count: balance })}
          </Text>
        ) : null}
      </View>
      {wallet.isError ? (
        <Notice tone="error" testID="coins-error">
          {t('coins.loadError')}
        </Notice>
      ) : null}
      {balance !== undefined && balance < 0 ? (
        <Notice tone="info" testID="coins-negative">
          {t('coins.negative')}
        </Notice>
      ) : null}
      <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
        {t('coins.purpose')}
      </Text>

      <Text
        accessibilityRole="header"
        style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
      >
        {t('coins.packs')}
      </Text>
      {packs.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
      {packs.isError ? <Notice tone="error">{t('coins.packsError')}</Notice> : null}
      {packs.isSuccess && packs.data.length === 0 ? (
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('coins.noPacks')}
        </Text>
      ) : null}
      {(packs.data ?? []).map((pack) => (
        <View
          key={pack.id}
          style={[styles.card, card, { gap: theme.spacing[2] }]}
          testID={`coins-pack-${pack.sku}`}
        >
          <View style={styles.line}>
            <View style={[styles.fill, { gap: theme.spacing[1] }]}>
              <Text style={[theme.typography.title3, { color: theme.colors.textPrimary }]}>
                {pack.title ?? pack.sku}
              </Text>
              {pack.description ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {pack.description}
                </Text>
              ) : null}
            </View>
            {pack.coins ? (
              <View
                style={[
                  styles.pill,
                  { backgroundColor: theme.colors.primaryMuted, borderRadius: theme.radii.md },
                ]}
              >
                <Text style={[theme.typography.label, { color: theme.colors.onPrimaryMuted }]}>
                  {t('coins.amount', {
                    count: pack.coins,
                    coins: formatCoins(pack.coins, i18n.language),
                  })}
                </Text>
              </View>
            ) : null}
          </View>
          {mode === 'store' ? (
            <Button
              label={
                products.data?.[pack.sku]
                  ? t('coins.buyFor', { price: products.data[pack.sku]?.displayPrice })
                  : t('paywall.buy')
              }
              variant="secondary"
              icon="add-circle-outline"
              onPress={() => buy.mutate(pack)}
              disabled={buy.isPending || !products.data?.[pack.sku]}
              busy={buy.isPending && buy.variables?.id === pack.id}
              testID={`coins-buy-${pack.sku}`}
            />
          ) : mode === 'test' ? (
            <Button
              label={t('coins.buyTest')}
              variant="secondary"
              icon="add-circle-outline"
              onPress={() => buy.mutate(pack)}
              disabled={buy.isPending}
              busy={buy.isPending && buy.variables?.id === pack.id}
              testID={`coins-buy-${pack.sku}`}
            />
          ) : null}
        </View>
      ))}
      {mode === 'test' ? (
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="coins-test-note"
        >
          {t('paywall.testNote')}
        </Text>
      ) : mode === 'store' ? (
        products.isError ? (
          <Notice tone="info" testID="coins-store-missing">
            {t('paywall.storeUnavailable')}
          </Notice>
        ) : null
      ) : packs.isSuccess && packs.data.length > 0 ? (
        <Notice tone="info" testID="coins-soon">
          {t('coins.soon')}
        </Notice>
      ) : null}
      {buy.isSuccess ? (
        <Notice tone="success" testID="coins-bought">
          {buy.data.purchase.coins
            ? t('coins.bought', {
                count: buy.data.purchase.coins,
                n: formatCoins(buy.data.purchase.coins, i18n.language),
              })
            : t('coins.boughtGeneric')}
        </Notice>
      ) : null}
      {buy.isError &&
      !(buy.error instanceof StorePurchaseError && buy.error.reason === 'cancelled') ? (
        <Notice tone="error" testID="coins-buy-failed">
          {buy.error instanceof StorePurchaseError && buy.error.reason === 'pending'
            ? t('coins.pending')
            : buy.error instanceof StorePurchaseError && buy.error.reason === 'linked'
              ? t('paywall.linked')
              : buy.error instanceof StorePurchaseError && buy.error.reason === 'unavailable'
                ? t('paywall.storeUnavailable')
                : t('paywall.failed')}
        </Notice>
      ) : null}

      <Text
        accessibilityRole="header"
        style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
      >
        {t('coins.history')}
      </Text>
    </View>
  );

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('coins.title') }} />
      <FlatList
        testID="coins-list"
        data={rows}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        contentContainerStyle={{ padding: theme.spacing[4] }}
        onEndReached={() => {
          if (history.hasNextPage && !history.isFetchingNextPage) void history.fetchNextPage();
        }}
        ListEmptyComponent={
          history.isPending ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : history.isError ? (
            <Notice tone="error" testID="coins-history-error">
              {t('coins.historyError')}
            </Notice>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textSecondary }]}
              testID="coins-empty"
            >
              {t('coins.empty')}
            </Text>
          )
        }
        ListFooterComponent={
          history.isFetchingNextPage ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center' },
  upper: { textTransform: 'uppercase' },
  card: { borderWidth: 1 },
  well: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pill: { paddingHorizontal: 10, paddingVertical: 4 },
  entry: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
