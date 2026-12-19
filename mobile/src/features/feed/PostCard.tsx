import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { getApiClient } from '@/api';
import { showActions } from '@/components/ActionSheet';
import { PhotoCredit, PhotoGallery } from '@/features/feed/PhotoGallery';
import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';

import { type FeedFeedback, sendFeedFeedback, setBookmark, setReaction, shareLink } from './api';
import { updateCachedPost } from './cache';
import { timeAgo } from './time';
import { TranslatableBody } from './TranslatableBody';
import type { Post, UserSummary } from './types';

const RING_GAP = 2;
const RING_WIDTH = 1.5;

/** A member's picture, or their initial. `ring` adds the accent halo used on cards and profiles. */
export function Avatar({
  user,
  size = 40,
  ring = false,
}: {
  user: UserSummary | null;
  size?: number;
  ring?: boolean;
}) {
  const theme = useAppTheme();
  const url = user?.avatar?.status === 'ready' ? user.avatar.url : null;
  const initial = (user?.display_name ?? '?').trim().charAt(0).toUpperCase() || '?';
  const shape = { width: size, height: size, borderRadius: size / 2 };
  const face = url ? (
    <Image
      source={{ uri: url }}
      style={[shape, { backgroundColor: theme.colors.surfaceRaised }]}
      accessibilityIgnoresInvertColors
    />
  ) : (
    <View
      style={[shape, styles.center, { backgroundColor: theme.colors.primaryMuted }]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Text
        style={{
          fontFamily: theme.fonts.serif,
          fontSize: Math.round(size * 0.42),
          color: theme.colors.onPrimaryMuted,
        }}
      >
        {initial}
      </Text>
    </View>
  );
  if (!ring) return face;
  return (
    <View
      style={[
        styles.ring,
        { borderColor: theme.colors.primary, borderRadius: size / 2 + RING_GAP + RING_WIDTH },
      ]}
    >
      {face}
    </View>
  );
}

export interface PostCardProps {
  post: Post;
  onOpen?: (post: Post) => void;
  /** Tapping the author opens their profile (signed in only). */
  onOpenAuthor?: (userId: string) => void;
  /** Guests can read but not react. */
  interactive?: boolean;
}

/** One story in a feed (SCR-021 card). */
export function PostCard({ post, onOpen, onOpenAuthor, interactive = true }: PostCardProps) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  // The story as cached is the truth, so the feed and the story screen show the same likes. A
  // tap shows its result at once; that guess holds only while the story it was made on is still
  // the one shown (it gives way as soon as the cache, or a reload, brings the server's numbers).
  const [likeGuess, setLikeGuess] = useState<{
    on: Post;
    liked: boolean;
    count: number;
  } | null>(null);
  const [savedGuess, setSavedGuess] = useState<{ on: Post; saved: boolean } | null>(null);
  const liked = likeGuess?.on === post ? likeGuess.liked : Boolean(post.viewer?.reaction);
  const count = likeGuess?.on === post ? likeGuess.count : post.counts.reactions;
  const saved = savedGuess?.on === post ? savedGuess.saved : Boolean(post.viewer?.bookmarked);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const [dismissed, setDismissed] = useState(false);
  const isAuthor = post.viewer?.is_author ?? false;

  const feedback = (kind: FeedFeedback) => {
    setDismissed(true); // gone from this list at once; the feed learns from it
    void sendFeedFeedback(getApiClient(), post.id, kind).catch(() => undefined);
  };
  const more = () =>
    showActions(t('post.moreTitle'), undefined, [
      { text: t('post.hide'), onPress: () => feedback('hide') },
      { text: t('post.notInterested'), onPress: () => feedback('not_interested') },
      {
        text: t('post.seeLessAuthor', { name: post.author.display_name }),
        onPress: () => feedback('see_less_author'),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  const share = async () => {
    try {
      const url = await shareLink(getApiClient(), post.id);
      await Share.share({ message: t('post.shareMessage', { url }) });
    } catch {
      // nothing to undo: the share sheet was dismissed or the link couldn't be made
    }
  };

  const toggleSaved = async () => {
    if (saving) return;
    const next = !saved;
    setSaving(true);
    setSavedGuess({ on: post, saved: next });
    try {
      await setBookmark(getApiClient(), post.id, next);
      updateCachedPost(queryClient, post.id, (cached) => ({
        ...cached,
        counts: {
          ...cached.counts,
          bookmarks: Math.max(
            0,
            cached.counts.bookmarks +
              (next === Boolean(cached.viewer?.bookmarked) ? 0 : next ? 1 : -1),
          ),
        },
        viewer: cached.viewer ? { ...cached.viewer, bookmarked: next } : cached.viewer,
      }));
    } catch {
      setSavedGuess({ on: post, saved: !next }); // the server didn't change it
    } finally {
      setSaving(false);
    }
  };

  const toggle = async () => {
    if (busy) return;
    const next = !liked;
    setBusy(true);
    setLikeGuess({ on: post, liked: next, count: Math.max(0, count + (next ? 1 : -1)) });
    try {
      const counts = await setReaction(getApiClient(), post.id, next ? 'like' : null);
      // Every copy of the story gets the new numbers: the server's when it sent them.
      updateCachedPost(queryClient, post.id, (cached) => {
        const was = Boolean(cached.viewer?.reaction);
        const reactions =
          counts?.reactions ??
          Math.max(0, cached.counts.reactions + (was === next ? 0 : next ? 1 : -1));
        return {
          ...cached,
          counts: counts ? { ...cached.counts, ...counts } : { ...cached.counts, reactions },
          viewer: cached.viewer
            ? { ...cached.viewer, reaction: next ? 'like' : null }
            : cached.viewer,
        };
      });
    } catch {
      setLikeGuess({ on: post, liked, count }); // the server state did not change
    } finally {
      setBusy(false);
    }
  };

  // A tagged spot reads better than its city: "Belém Tower" rather than "Lisbon" (POST-002).
  const place = post.place?.name ?? post.primary_destination?.name;
  // In lists the first photo is the card's cover and carries the place; the story shows them all.
  const inList = onOpen !== undefined;
  const cover = inList && post.media.some((item) => item.kind === 'image');
  const photos = post.media.filter((item) => item.kind === 'image');
  const coverPhoto = photos[0];
  // A ready cover makes the card a photo card: the story is told over its picture.
  const immersive = cover && coverPhoto?.status === 'ready' && Boolean(coverPhoto.url);
  const when = timeAgo(post.published_at, t, i18n.language);
  if (dismissed) {
    return (
      <View
        style={[
          styles.card,
          styles.content,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderAccent },
        ]}
        testID={`post-dismissed-${post.id}`}
      >
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {t('post.dismissed')}
        </Text>
      </View>
    );
  }
  const likeButton = (onPhoto: boolean) => (
    <Pressable
      onPress={interactive ? toggle : undefined}
      disabled={!interactive}
      accessibilityRole="button"
      accessibilityState={{ selected: liked, disabled: !interactive }}
      accessibilityLabel={liked ? t('post.unlike') : t('post.like')}
      hitSlop={8}
      style={styles.action}
      testID={`post-like-${post.id}`}
    >
      <Ionicons
        name={liked ? 'heart' : 'heart-outline'}
        size={onPhoto ? 22 : 20}
        color={
          onPhoto ? scrims.onPhotoAccent : liked ? theme.colors.primary : theme.colors.textSecondary
        }
      />
      <Text
        style={[
          theme.typography.label,
          { color: onPhoto ? scrims.onPhotoAccent : theme.colors.textSecondary },
        ]}
        testID={`post-likes-${post.id}`}
      >
        {count}
      </Text>
    </Pressable>
  );
  const saveButton = (onPhoto: boolean) =>
    interactive ? (
      <Pressable
        onPress={toggleSaved}
        accessibilityRole="button"
        accessibilityState={{ selected: saved }}
        accessibilityLabel={saved ? t('post.unsave') : t('post.save')}
        hitSlop={8}
        style={[styles.action, onPhoto ? null : styles.end]}
        testID={`post-save-${post.id}`}
      >
        <Ionicons
          name={saved ? 'bookmark' : 'bookmark-outline'}
          size={onPhoto ? 22 : 19}
          color={
            onPhoto
              ? scrims.onPhotoAccent
              : saved
                ? theme.colors.primary
                : theme.colors.textSecondary
          }
        />
      </Pressable>
    ) : null;

  if (immersive && coverPhoto?.url) {
    return (
      <Pressable
        onPress={() => onOpen?.(post)}
        accessibilityRole="button"
        accessibilityLabel={t('post.openA11y', { name: post.author.display_name })}
        style={[
          styles.card,
          styles.photoCard,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderAccent },
        ]}
        testID={`post-card-${post.id}`}
      >
        <Image
          source={{ uri: coverPhoto.url }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          accessibilityLabel={coverPhoto.alt_text ?? t('post.photo')}
          testID={`post-cover-${post.id}`}
        />
        <LinearGradient colors={scrims.photoTop} style={styles.topScrim} pointerEvents="none" />
        <LinearGradient
          colors={scrims.photoDeep}
          locations={[0, 0.45, 1]}
          style={styles.bottomScrim}
          pointerEvents="none"
        />
        <View style={styles.photoTopRow}>
          <Pressable
            style={styles.header}
            onPress={onOpenAuthor ? () => onOpenAuthor(post.author.id) : undefined}
            disabled={!onOpenAuthor}
            accessibilityRole={onOpenAuthor ? 'link' : undefined}
            accessibilityLabel={
              onOpenAuthor ? t('post.authorA11y', { name: post.author.display_name }) : undefined
            }
            testID={`post-author-${post.id}`}
          >
            <Avatar user={post.author} ring />
            <View style={styles.headerText}>
              <Text
                style={[theme.typography.bodyStrong, { color: scrims.onPhoto }]}
                numberOfLines={1}
              >
                {post.author.display_name}
              </Text>
              <Text
                style={[theme.typography.caption, { color: scrims.onPhotoQuiet }]}
                numberOfLines={1}
              >
                {[post.primary_destination?.name ?? `@${post.author.handle}`, when]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </Pressable>
          {photos.length > 1 ? (
            <View style={styles.photoCount} testID={`post-photo-count-${post.id}`}>
              <Ionicons name="images-outline" size={13} color={scrims.onPhoto} />
              <Text style={[theme.typography.caption, { color: scrims.onPhoto }]}>
                {`+${photos.length - 1}`}
              </Text>
            </View>
          ) : null}
          {saveButton(true)}
        </View>
        <View style={styles.photoBottom}>
          <Text style={[theme.typography.overline, styles.kicker, { color: scrims.onPhotoAccent }]}>
            {t(`post.kinds.${post.kind}`)}
          </Text>
          {post.body ? (
            <TranslatableBody post={post} enabled={interactive} onPhoto numberOfLines={3} />
          ) : null}
          <View style={styles.photoFooter}>
            {place ? (
              <View style={styles.placeRow} testID={`post-place-${post.id}`}>
                <Ionicons name="location-sharp" size={14} color={scrims.onPhotoAccent} />
                <Text
                  style={[theme.typography.label, { color: scrims.onPhotoAccent }]}
                  numberOfLines={1}
                >
                  {place}
                </Text>
              </View>
            ) : (
              <View style={styles.placeRow} />
            )}
            {likeButton(true)}
            <View
              style={styles.action}
              accessibilityLabel={t('post.commentsCount', { count: post.counts.comments })}
              testID={`post-comments-${post.id}`}
            >
              <Ionicons name="chatbubble-outline" size={19} color={scrims.onPhoto} />
              <Text style={[theme.typography.label, { color: scrims.onPhoto }]}>
                {post.counts.comments}
              </Text>
            </View>
            {interactive && !isAuthor ? (
              <Pressable
                onPress={more}
                accessibilityRole="button"
                accessibilityLabel={t('post.moreTitle')}
                hitSlop={8}
                style={styles.action}
                testID={`post-more-${post.id}`}
              >
                <Ionicons name="ellipsis-horizontal" size={19} color={scrims.onPhoto} />
              </Pressable>
            ) : null}
          </View>
          <PhotoCredit media={coverPhoto} onPhoto testID={`post-cover-credit-${post.id}`} />
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={() => onOpen?.(post)}
      accessibilityRole="button"
      accessibilityLabel={t('post.openA11y', { name: post.author.display_name })}
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderAccent },
      ]}
      testID={`post-card-${post.id}`}
    >
      {cover ? <PhotoGallery media={post.media} compact place={place} /> : null}
      <View style={styles.content}>
        <Pressable
          style={styles.header}
          onPress={onOpenAuthor ? () => onOpenAuthor(post.author.id) : undefined}
          disabled={!onOpenAuthor}
          accessibilityRole={onOpenAuthor ? 'link' : undefined}
          accessibilityLabel={
            onOpenAuthor ? t('post.authorA11y', { name: post.author.display_name }) : undefined
          }
          testID={`post-author-${post.id}`}
        >
          <Avatar user={post.author} ring />
          <View style={styles.headerText}>
            <Text
              style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
              numberOfLines={1}
            >
              {post.author.display_name}
            </Text>
            <Text
              style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
              numberOfLines={1}
            >
              {[`@${post.author.handle}`, cover ? undefined : place, when]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        </Pressable>
        <Text style={[theme.typography.overline, styles.kicker, { color: theme.colors.primary }]}>
          {t(`post.kinds.${post.kind}`)}
        </Text>
        {post.body ? <TranslatableBody post={post} enabled={interactive} /> : null}
        {cover ? null : <PhotoGallery media={post.media} compact={inList} />}
        {post.tags.length > 0 ? (
          <Text style={[theme.typography.caption, { color: theme.colors.primary }]}>
            {post.tags.map((tag) => `#${tag}`).join('  ')}
          </Text>
        ) : null}
        <View style={[styles.footer, { borderTopColor: theme.colors.divider }]}>
          {likeButton(false)}
          <View
            style={styles.action}
            accessibilityLabel={t('post.commentsCount', { count: post.counts.comments })}
            testID={`post-comments-${post.id}`}
          >
            <Ionicons name="chatbubble-outline" size={18} color={theme.colors.textSecondary} />
            <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
              {post.counts.comments}
            </Text>
          </View>
          {interactive && post.visibility === 'public' ? (
            <Pressable
              onPress={() => void share()}
              accessibilityRole="button"
              accessibilityLabel={t('post.share')}
              hitSlop={8}
              style={styles.action}
              testID={`post-share-${post.id}`}
            >
              <Ionicons name="share-outline" size={19} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
          {interactive && onOpen && !isAuthor ? (
            <Pressable
              onPress={more}
              accessibilityRole="button"
              accessibilityLabel={t('post.moreTitle')}
              hitSlop={8}
              style={styles.action}
              testID={`post-more-${post.id}`}
            >
              <Ionicons name="ellipsis-horizontal" size={19} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
          {saveButton(false)}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  photoCard: { aspectRatio: 0.92, justifyContent: 'space-between' },
  topScrim: { position: 'absolute', left: 0, right: 0, top: 0, height: '35%' },
  bottomScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '70%' },
  photoTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  photoCount: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: scrims.photoChip,
  },
  photoBottom: { padding: 16, gap: 10 },
  photoFooter: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  placeRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 },
  content: { padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerText: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: RING_WIDTH, padding: RING_GAP },
  kicker: { textTransform: 'uppercase', marginBottom: -6 },
  footer: {
    flexDirection: 'row',
    gap: 24,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  end: { marginLeft: 'auto' },
});
