import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice } from '@/components/Form';
import { exploreKeys, getDestination, listGuides } from '@/features/explore/api';
import { DestinationHeader } from '@/features/explore/DestinationHeader';
import { GuideRow } from '@/features/explore/GuideRow';
import {
  browseDestinationKey,
  feedKeys,
  fetchBrowseDestination,
  fetchFeed,
  fetchPublicPosts,
  setBrowseDestination,
} from '@/features/feed/api';
import { PostCard } from '@/features/feed/PostCard';
import type { FeedPage, Post } from '@/features/feed/types';
import { useServerFlags } from '@/features/flags/serverFlags';
import { DestinationGroups } from '@/features/groups/DestinationGroups';
import { useAppTheme } from '@/theme/useAppTheme';

/** Guides shown on the page; the rest are one tap away on the guides list (SCR-044). */
const GUIDES_ON_PAGE = 3;

/** SCR-024 Destination: its cover, its stories, its guides, public groups going there (GRP-004),
 * and a way to follow it in the feed. */
export default function DestinationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const status = useSessionStore((state) => state.status);
  const signedIn = status === 'signed_in';
  const isOn = useServerFlags();

  const destination = useQuery({
    queryKey: exploreKeys.destination(id),
    queryFn: () => getDestination(getApiClient(), id),
  });
  const guides = useQuery({
    queryKey: ['guides', 'destination', id],
    queryFn: () => listGuides(getApiClient(), id),
    enabled: isOn('guides'),
  });
  const browse = useQuery({
    queryKey: browseDestinationKey,
    queryFn: () => fetchBrowseDestination(getApiClient()),
    enabled: signedIn,
  });
  const following = browse.data?.destination.id === id;
  const follow = useMutation({
    mutationFn: () => setBrowseDestination(getApiClient(), following ? null : id),
    onSuccess: (saved) => {
      queryClient.setQueryData(browseDestinationKey, saved);
      // The Destinations tab now follows (or no longer follows) this place.
      void queryClient.invalidateQueries({ queryKey: [...feedKeys.all, 'destinations'] });
    },
  });
  // The destination's stories: signed in, the feed filtered to it; guests, its public stories.
  const stories = useInfiniteQuery({
    queryKey: feedKeys.list(signedIn ? 'for_you' : 'guest', `destination:${id}`),
    queryFn: ({ pageParam }) =>
      signedIn
        ? fetchFeed(getApiClient(), 'for_you', pageParam, { destinationId: id })
        : fetchPublicPosts(getApiClient(), pageParam, id),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: FeedPage) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
    enabled: status !== 'restoring',
  });
  const posts: Post[] = (stories.data?.pages ?? []).flatMap((page) => page.data);
  const guideList = guides.data ?? [];
  const missing =
    destination.error instanceof ApiProblem &&
    (destination.error.status === 404 || destination.error.status === 422);

  const heading = (text: string) => (
    <Text
      accessibilityRole="header"
      style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
    >
      {text}
    </Text>
  );

  const header = destination.isPending ? (
    <ActivityIndicator color={theme.colors.primary} testID="destination-loading" />
  ) : !destination.data ? (
    <View style={{ gap: theme.spacing[3] }}>
      <Notice tone="error" testID="destination-error">
        {missing ? t('destinationPage.missing') : t('destinationPage.loadFailed')}
      </Notice>
      {missing ? null : (
        <Button
          label={t('common.retry')}
          variant="secondary"
          onPress={() => void destination.refetch()}
          testID="destination-retry"
        />
      )}
    </View>
  ) : (
    <View style={{ gap: theme.spacing[4], paddingBottom: theme.spacing[4] }}>
      <DestinationHeader destination={destination.data} testID="destination-header" />
      {signedIn ? (
        <View style={{ gap: theme.spacing[2] }}>
          <Button
            label={following ? t('destinationPage.following') : t('destinationPage.follow')}
            icon={following ? 'checkmark-circle-outline' : 'add-circle-outline'}
            variant={following ? 'secondary' : 'primary'}
            onPress={() => follow.mutate()}
            busy={follow.isPending}
            disabled={browse.isPending}
            testID="destination-follow"
          />
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {following ? t('destinationPage.followingHint') : t('destinationPage.followHint')}
          </Text>
          {follow.isError ? (
            <Notice tone="error" testID="destination-follow-error">
              {t('destinationPage.followFailed')}
            </Notice>
          ) : null}
        </View>
      ) : null}
      <Button
        label={t('destinationPage.explore', { place: destination.data.name })}
        icon="map-outline"
        variant="secondary"
        onPress={() =>
          router.push({
            pathname: '/explore',
            params: {
              destination: JSON.stringify(destination.data),
              at: String(Date.now()),
            },
          })
        }
        testID="destination-explore"
      />
      {guideList.length > 0 ? (
        <View testID="destination-guides">
          {heading(t('guides.title'))}
          {guideList.slice(0, GUIDES_ON_PAGE).map((guide) => (
            <GuideRow
              key={guide.id}
              guide={guide}
              onOpen={() => router.push({ pathname: '/guides/[id]', params: { id: guide.id } })}
              testID={`destination-guide-${guide.id}`}
            />
          ))}
          <Button
            label={t('destinationPage.allGuides', { count: guideList.length })}
            variant="ghost"
            onPress={() => router.push({ pathname: '/destinations/[id]/guides', params: { id } })}
            testID="destination-all-guides"
          />
        </View>
      ) : null}
      <DestinationGroups destinationId={id} />
      {heading(t('destinationPage.stories'))}
    </View>
  );

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen
        options={{ headerShown: true, title: destination.data?.name ?? t('destinationPage.title') }}
      />
      <FlatList
        data={destination.data ? posts : []}
        keyExtractor={(post) => post.id}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            onOpen={(post) => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
            onOpenAuthor={
              signedIn
                ? (userId) => router.push({ pathname: '/user/[id]', params: { id: userId } })
                : undefined
            }
            interactive={signedIn}
          />
        )}
        ItemSeparatorComponent={() => <View style={{ height: theme.spacing[5] }} />}
        ListHeaderComponent={header}
        contentContainerStyle={{ padding: theme.spacing[4], paddingBottom: theme.spacing[12] }}
        onEndReached={() => {
          if (stories.hasNextPage && !stories.isFetchingNextPage) void stories.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          !destination.data ? undefined : stories.isPending ? (
            <ActivityIndicator color={theme.colors.primary} testID="destination-stories-loading" />
          ) : stories.isError ? (
            <Notice tone="error" testID="destination-stories-error">
              {t('feed.error')}
            </Notice>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textSecondary }]}
              testID="destination-stories-empty"
            >
              {t('feed.nearby.empty', { place: destination.data.name })}
            </Text>
          )
        }
        ListFooterComponent={
          stories.isFetchingNextPage ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : undefined
        }
        testID="destination-list"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
