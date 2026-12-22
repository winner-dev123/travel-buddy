import Ionicons from '@expo/vector-icons/Ionicons';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { FeatureGate } from '@/components/FeatureGate';
import { Button, Notice } from '@/components/Form';
import { NotificationBell } from '@/components/NotificationBell';
import { OfflineBadge } from '@/components/OnlineOnlyBadge';
import { UnderlineTabs } from '@/components/UnderlineTabs';
import { Wordmark } from '@/components/Wordmark';
import { feedKeys, fetchFeed, fetchPublicPosts } from '@/features/feed/api';
import { FeedFilterSheet } from '@/features/feed/FeedFilterSheet';
import {
  activeFilterCount,
  appliesTo,
  CATEGORY_FILTERS,
  DEFAULT_FILTERS,
  useFeedFilters,
  useTabFilters,
  type FeedFilters,
} from '@/features/feed/filters';
import { PostCard } from '@/features/feed/PostCard';
import { getCoarsePosition, isFresh, type CoarsePosition } from '@/features/feed/location';
import { languageName } from '@/features/feed/TranslatableBody';
import type { FeedPage, FeedTab, Post, PostKind } from '@/features/feed/types';
import type { Suggestion } from '@/features/search/api';
import { PlaceSearchSheet } from '@/features/search/PlaceSearchSheet';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

/** SCR-020 Home: destination-based travel feed (Phase 1). */
// The compose button: how far it slides out, and the scrolling that moves it.
const COMPOSE_HIDE_DISTANCE = 120;
const COMPOSE_TOP_ZONE = 80;
const COMPOSE_SCROLL_STEP = 6;

export default function HomeScreen() {
  return (
    <FeatureGate feature="feed">
      <HomeFeed />
    </FeatureGate>
  );
}

const TABS = ['for_you', 'nearby', 'following', 'destinations'] as const satisfies FeedTab[];

function HomeFeed() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  // The compose button steps aside while scrolling down (it would cover the stories' buttons)
  // and comes back on the way up, or at the top.
  const [composeHidden, setComposeHidden] = useState(false);
  const [composeOffset] = useState(() => new Animated.Value(0));
  const lastY = useRef(0);
  const showCompose = (show: boolean) => {
    if (show === !composeHidden) return;
    setComposeHidden(!show);
    const to = show ? 0 : COMPOSE_HIDE_DISTANCE;
    if (reduceMotion) composeOffset.setValue(to);
    else
      Animated.timing(composeOffset, { toValue: to, duration: 200, useNativeDriver: true }).start();
  };
  const onFeedScroll = (y: number) => {
    const delta = y - lastY.current;
    lastY.current = y;
    if (y < COMPOSE_TOP_ZONE) showCompose(true);
    else if (delta > COMPOSE_SCROLL_STEP) showCompose(false);
    else if (delta < -COMPOSE_SCROLL_STEP) showCompose(true);
  };
  const status = useSessionStore((state) => state.status);
  const signedIn = status === 'signed_in';
  // While the saved sign-in is checked, the screen is neither signed in nor a guest's.
  const restoring = status === 'restoring';
  // The tab and each tab's filters stay as chosen for the session (FEED-003).
  const tab = useFeedFilters((state) => state.tab);
  const setTab = useFeedFilters((state) => state.setTab);
  const setFilters = useFeedFilters((state) => state.setFilters);
  const resetFilters = useFeedFilters((state) => state.resetFilters);
  const filters = useTabFilters(tab);
  const category = filters.category;
  const setCategory = (value: PostKind | null) => setFilters(tab, { ...filters, category: value });
  const [filtering, setFiltering] = useState(false);
  const activeFilters = signedIn ? activeFilterCount(tab, filters) : 0;
  const destinationId =
    appliesTo(tab, 'destination') && filters.destination ? filters.destination.id : undefined;
  const [searching, setSearching] = useState(false);
  const nearby = signedIn && tab === 'nearby';
  const queryClient = useQueryClient();

  // Asked only when the user opens Nearby (LOC-001): no location prompt at launch.
  const position = useQuery({
    queryKey: ['device', 'coarse-position'],
    queryFn: getCoarsePosition,
    enabled: nearby,
    staleTime: 5 * 60_000,
  });
  const near = position.data?.status === 'granted' ? position.data.near : undefined;
  const deviceFix = position.data?.status === 'granted' ? position.data.fix : undefined;

  const query = useInfiniteQuery({
    queryKey: feedKeys.list(
      signedIn ? tab : 'guest',
      near,
      signedIn ? filterKey(tab, filters) : null,
    ),
    queryFn: async ({ pageParam }) => {
      if (!signedIn) return fetchPublicPosts(getApiClient(), pageParam);
      let fix = nearby ? deviceFix : undefined;
      if (fix && !isFresh(fix)) {
        // LOC-007: the API refuses fixes older than 15 minutes; locate again first.
        const again = await getCoarsePosition();
        queryClient.setQueryData<CoarsePosition>(['device', 'coarse-position'], again);
        fix = again.status === 'granted' ? again.fix : undefined;
      }
      return fetchFeed(getApiClient(), tab, pageParam, {
        near: nearby ? (fix?.near ?? near) : undefined,
        fix,
        radiusKm: filters.radiusKm,
        categories: category ? [category] : undefined,
        destinationId,
        sort: filters.sort,
        language: filters.language ?? undefined,
        tag: filters.tag ?? undefined,
      });
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: FeedPage) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
    enabled: status !== 'restoring' && (!nearby || near !== undefined),
  });
  const uncovered =
    query.error instanceof ApiProblem && query.error.code === 'location_unresolvable';

  // A snapshot reset means the ranking was recomputed: start over instead of appending.
  const pages = query.data?.pages ?? [];
  const resetAt = pages.findIndex((page, index) => index > 0 && page.page.reset);
  const visible = resetAt > 0 ? pages.slice(0, resetAt) : pages;
  const posts: Post[] = visible.flatMap((page) => page.data);
  const context = pages[0]?.context;
  // The Destinations tab follows the browse destination and upcoming trips; without either the
  // server falls back to interests or everyone's stories, and the tab says how to choose one.
  const followsDestinations = context?.source === 'selected' || context?.source === 'upcoming_trip';

  // "Lisbon · Most recent · #food": what the active filters are, beside the reset.
  const filterSummary = (on: FeedTab, chosen: FeedFilters) =>
    [
      appliesTo(on, 'destination') ? chosen.destination?.name : undefined,
      appliesTo(on, 'radiusKm') && chosen.radiusKm !== DEFAULT_FILTERS.radiusKm
        ? t('feed.filters.km', { km: chosen.radiusKm })
        : undefined,
      chosen.sort !== 'ranked' ? t(`feed.filters.sorts.${chosen.sort}`) : undefined,
      chosen.language ? languageName(chosen.language, i18n.language) : undefined,
      chosen.category ? t(`post.kinds.${chosen.category}`) : undefined,
      chosen.tag ? `#${chosen.tag}` : undefined,
    ]
      .filter(Boolean)
      .join(' · ');

  // Nearby needs this device's location; without it, offer the city feed instead of a dead end.
  const forYouInstead = (
    <Button
      label={t('feed.nearby.showForYou')}
      variant="ghost"
      onPress={() => setTab('for_you')}
      testID="feed-nearby-for-you"
    />
  );

  const open = (post: Post) => router.push({ pathname: '/post/[id]', params: { id: post.id } });
  const openAuthor = (userId: string) =>
    router.push({ pathname: '/user/[id]', params: { id: userId } });

  // Search from Home: a place opens its page; a town or country opens Explore there.
  const chooseSearch = (suggestion: Suggestion) => {
    setSearching(false);
    if (suggestion.type === 'place') {
      router.push({ pathname: '/places/[id]', params: { id: suggestion.place.id } });
    } else {
      router.push({
        pathname: '/explore',
        params: { destination: JSON.stringify(suggestion.destination), at: String(Date.now()) },
      });
    }
  };

  const header = (
    <View style={{ gap: theme.spacing[4], paddingBottom: theme.spacing[4] }}>
      <View style={[styles.headerRow, { gap: theme.spacing[2] }]}>
        <View style={styles.fill}>
          <Wordmark label={t('feed.title')} />
        </View>
        <Pressable
          onPress={() => setSearching(true)}
          accessibilityRole="button"
          accessibilityLabel={t('search.open')}
          hitSlop={8}
          style={styles.iconButton}
          testID="feed-search"
        >
          <Ionicons name="search-outline" size={24} color={theme.colors.primary} />
        </Pressable>
        {signedIn ? <NotificationBell testID="feed-notifications" /> : null}
      </View>
      <OfflineBadge testID="feed-offline" />
      {signedIn ? (
        <UnderlineTabs
          tabs={TABS.map((value) => ({
            value,
            label: t(`feed.tabs.${value}`),
            testID: `feed-tab-${value}`,
          }))}
          selected={tab}
          onSelect={setTab}
        />
      ) : restoring ? null : (
        <Notice tone="info" testID="feed-guest-notice">
          {t('feed.guestNotice')}
        </Notice>
      )}
      {signedIn ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          testID="feed-filters"
        >
          <Chip
            label={
              activeFilters > 0
                ? t('feed.filters.buttonActive', { count: activeFilters })
                : t('feed.filters.button')
            }
            icon="options-outline"
            onPress={() => setFiltering(true)}
            selected={activeFilters > 0}
            tone="quiet"
            testID="feed-filters-open"
          />
          {CATEGORY_FILTERS.map((value) => (
            <Chip
              key={value ?? 'all'}
              label={value ? t(`post.kinds.${value}`) : t('feed.filters.all')}
              onPress={() => setCategory(value)}
              selected={value === category}
              tone="quiet"
              accessibilityRole="radio"
              testID={`feed-filter-${value ?? 'all'}`}
            />
          ))}
        </ScrollView>
      ) : null}
      {activeFilters > 0 ? (
        <View style={[styles.headerRow, { gap: theme.spacing[3] }]} testID="feed-filters-active">
          <Text
            style={[styles.fill, theme.typography.caption, { color: theme.colors.textSecondary }]}
            numberOfLines={2}
            testID="feed-filters-summary"
          >
            {filterSummary(tab, filters)}
          </Text>
          <Pressable
            onPress={() => resetFilters(tab)}
            accessibilityRole="button"
            accessibilityLabel={t('feed.filters.resetA11y')}
            hitSlop={8}
            testID="feed-filters-reset"
          >
            <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
              {t('feed.filters.reset')}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {signedIn && tab === 'destinations' && context && !followsDestinations ? (
        <View style={{ gap: theme.spacing[2] }} testID="feed-destinations-none">
          <Notice tone="info">{t('feed.destinations.none')}</Notice>
          <Button
            label={t('feed.destinations.explore')}
            variant="secondary"
            icon="compass-outline"
            onPress={() => router.push('/explore')}
            testID="feed-destinations-explore"
          />
        </View>
      ) : null}
      {nearby ? (
        position.isPending || (position.isFetching && position.data?.status !== 'granted') ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('feed.nearby.locating')}
          </Text>
        ) : position.data?.status === 'denied' ? (
          <View style={{ gap: theme.spacing[2] }}>
            <Notice tone="info" testID="feed-nearby-denied">
              {t('feed.nearby.denied')}
            </Notice>
            <Button
              label={t('explore.openSettings')}
              variant="secondary"
              icon="settings-outline"
              onPress={() => void Linking.openSettings().catch(() => undefined)}
              testID="feed-nearby-settings"
            />
            {forYouInstead}
          </View>
        ) : position.data?.status === 'unavailable' ? (
          <View style={{ gap: theme.spacing[2] }}>
            <Notice tone="info" testID="feed-nearby-unavailable">
              {t('feed.nearby.unavailable')}
            </Notice>
            <Button
              label={t('common.retry')}
              variant="secondary"
              icon="locate-outline"
              onPress={() => void position.refetch()}
              testID="feed-nearby-retry"
            />
            {forYouInstead}
          </View>
        ) : uncovered ? (
          <Notice tone="info" testID="feed-nearby-uncovered">
            {t('feed.nearby.uncovered')}
          </Notice>
        ) : (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('feed.nearby.privacy')}
          </Text>
        )
      ) : null}
      {context ? (
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID="feed-context"
        >
          {context.destination
            ? t(`feed.source.${context.source}`, { place: context.destination.name })
            : t(`feed.source.${context.source}`, { place: '' })}
        </Text>
      ) : null}
      {!signedIn && !restoring ? (
        <Button
          label={t('account.goToSignIn')}
          onPress={() => router.push('/sign-in')}
          variant="secondary"
        />
      ) : null}
    </View>
  );

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <FlatList
        data={posts}
        keyExtractor={(post) => post.id}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            onOpen={open}
            onOpenAuthor={signedIn ? openAuthor : undefined}
            interactive={signedIn}
          />
        )}
        ItemSeparatorComponent={() => <View style={{ height: theme.spacing[5] }} />}
        ListHeaderComponent={header}
        contentContainerStyle={{ padding: theme.spacing[4], paddingBottom: theme.spacing[16] }}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching && !query.isFetchingNextPage}
            onRefresh={() => void query.refetch()}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
            progressBackgroundColor={theme.colors.surfaceRaised}
          />
        }
        ListEmptyComponent={
          restoring || query.isLoading || (nearby && position.isPending) ? (
            <ActivityIndicator color={theme.colors.primary} testID="feed-loading" />
          ) : nearby &&
            (uncovered || position.data?.status !== 'granted') ? undefined : query.isError ? (
            <Notice tone="error" testID="feed-error">
              {t('feed.error')}
            </Notice>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textSecondary }]}
              testID="feed-empty"
            >
              {tab === 'following'
                ? t('feed.emptyFollowing')
                : activeFilters > 0
                  ? t('feed.filters.empty')
                  : tab === 'destinations'
                    ? t('feed.destinations.empty')
                    : nearby && context?.destination
                      ? t('feed.nearby.empty', { place: context.destination.name })
                      : t('feed.empty')}
            </Text>
          )
        }
        ListFooterComponent={
          query.isFetchingNextPage ? <ActivityIndicator color={theme.colors.primary} /> : undefined
        }
        onScroll={(event) => onFeedScroll(event.nativeEvent.contentOffset.y)}
        scrollEventThrottle={32}
        testID="feed-list"
      />
      {filtering ? (
        <FeedFilterSheet
          tab={tab}
          value={filters}
          onApply={(chosen) => {
            setFilters(tab, chosen);
            setFiltering(false);
          }}
          onClose={() => setFiltering(false)}
        />
      ) : null}
      <PlaceSearchSheet
        visible={searching}
        onClose={() => setSearching(false)}
        onSelect={chooseSearch}
        testID="feed-search-sheet"
      />
      {signedIn ? (
        <Animated.View
          pointerEvents={composeHidden ? 'none' : 'auto'}
          accessibilityElementsHidden={composeHidden}
          importantForAccessibility={composeHidden ? 'no-hide-descendants' : 'auto'}
          style={[styles.fabSlot, { transform: [{ translateY: composeOffset }] }]}
        >
          <Pressable
            onPress={() => router.push('/compose')}
            accessibilityRole="button"
            accessibilityLabel={t('compose.open')}
            style={({ pressed }) => [
              styles.fab,
              theme.elevation[3],
              { backgroundColor: theme.colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
            testID="feed-compose"
          >
            <LinearGradient
              colors={theme.accentGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[StyleSheet.absoluteFill, styles.fabFill]}
            />
            <Ionicons name="add" size={28} color={theme.colors.onPrimary} />
          </Pressable>
        </Animated.View>
      ) : null}
    </SafeAreaView>
  );
}

/** The part of the query key that tells one tab's filters from another set. */
function filterKey(tab: FeedTab, filters: FeedFilters): string {
  return [
    appliesTo(tab, 'destination') ? (filters.destination?.id ?? '') : '',
    appliesTo(tab, 'radiusKm') ? filters.radiusKm : '',
    filters.sort,
    filters.language ?? '',
    filters.category ?? '',
    filters.tag ?? '',
  ].join('|');
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  chips: { flexDirection: 'row', gap: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  fabSlot: { position: 'absolute', right: 20, bottom: 20 },
  fab: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabFill: { borderRadius: 30 },
});
