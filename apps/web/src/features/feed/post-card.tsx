'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useLocale, useNow, useTranslations } from 'next-intl';
import { Bookmark, ChevronDown, EyeOff, Flag, Heart, Lightbulb, MapPin, MessageCircle, MoreHorizontal, Share2, ShieldAlert, ShieldBan, Sparkles, ThumbsDown, ThumbsUp, UserMinus, type LucideIcon } from 'lucide-react';
import type { FeedFeedbackKind } from '@travelbuddy/api-client';
import type { Post, PostCounts, ReactionType } from '@travelbuddy/domain-types';
import { Avatar, Badge, cn } from '@travelbuddy/ui';
import { DestinationArt } from '@/components/destination-art';
import { Link } from '@/i18n/navigation';
import { browserApi } from '@/lib/api-browser';
import { localizedPath } from '@/lib/paths';
import { qk } from '@/lib/query-keys';
import { ReportDialog } from './report-dialog';
import { StarRating } from './star-rating';
import { TranslatableBody } from './translatable-body';

/** The four reaction types (contract ReactionType), in picker order. */
const REACTIONS: [ReactionType, LucideIcon][] = [
  ['like', ThumbsUp],
  ['love', Heart],
  ['helpful', Lightbulb],
  ['wow', Sparkles],
];
const REACTION_ICON = Object.fromEntries(REACTIONS) as Record<ReactionType, LucideIcon>;

function ReactionIcon({ type, className }: { type: ReactionType | null; className?: string }) {
  const Icon = type ? REACTION_ICON[type] : ThumbsUp;
  return <Icon className={className} aria-hidden="true" />;
}

/**
 * Feed post card. Reactions and bookmarks are optimistic (idempotent endpoints) with rollback on
 * error. Share is offered only for publicly listed posts (public + approved), so other content never gets a
 * shareable link; each share is recorded through the platform's share endpoint.
 */
export function PostCard({ post, onHidden }: { post: Post; onHidden?: (postId: string) => void }) {
  const t = useTranslations('post');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [reaction, setReaction] = useState<ReactionType | null>(post.viewer.reaction);
  const [counts, setCounts] = useState<PostCounts>(post.counts);
  const [bookmarked, setBookmarked] = useState(post.viewer.bookmarked);
  const [reportOpen, setReportOpen] = useState(false);
  const [shared, setShared] = useState(false);
  const reactionMenu = useRef<HTMLDetailsElement>(null);

  const react = useMutation({
    mutationFn: async (next: ReactionType | null) => (next ? browserApi().posts.react(post.id, next) : browserApi().posts.unreact(post.id)),
    onMutate: (next) => {
      const previous = { reaction, counts };
      const delta = (next ? 1 : 0) - (reaction ? 1 : 0);
      setReaction(next);
      setCounts((c) => {
        const byType = { ...c.reactions_by_type };
        if (reaction) byType[reaction] = Math.max(0, (byType[reaction] ?? 0) - 1);
        if (next) byType[next] = (byType[next] ?? 0) + 1;
        return { ...c, reactions: Math.max(0, c.reactions + delta), reactions_by_type: byType };
      });
      return previous;
    },
    onError: (_e, _v, previous) => {
      if (previous) {
        setReaction(previous.reaction);
        setCounts(previous.counts);
      }
    },
    onSuccess: (result) => {
      if (result && 'counts' in result) setCounts(result.counts);
    },
  });

  const bookmark = useMutation({
    mutationFn: async (next: boolean) => (next ? browserApi().posts.bookmark(post.id) : browserApi().posts.unbookmark(post.id)),
    onMutate: (next) => {
      setBookmarked(next);
      return !next;
    },
    onError: (_e, _v, previous) => setBookmarked(Boolean(previous)),
  });

  const block = useMutation({
    mutationFn: () => browserApi().users.block(post.author.id),
    onSuccess: () => {
      onHidden?.(post.id);
      void queryClient.invalidateQueries({ queryKey: qk.feedAll() });
      void queryClient.invalidateQueries({ queryKey: qk.blocks() });
    },
  });

  // FEED-007, feed only: the card disappears once the platform recorded the feedback.
  const feedback = useMutation({
    mutationFn: (kind: FeedFeedbackKind) => browserApi().feed.feedback(post.id, kind),
    onSuccess: () => onHidden?.(post.id),
  });

  const share = async () => {
    const url = `${window.location.origin}${localizedPath(locale, `/stories/${post.id}`)}`;
    // Records the share (contract: increments the share count). Not awaited before the share sheet, which
    // must open within the click's user activation; a failure here never blocks sharing.
    void browserApi().posts.share(post.id).catch(() => undefined);
    try {
      if (navigator.share) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        setShared(true);
        setTimeout(() => setShared(false), 2500);
      }
    } catch {
      // user cancelled the share sheet
    }
  };

  // Only publicly listed posts have a working guest link: public and approved. `moderation_state` is sent
  // only to the author; for everyone else it is absent and the post is approved by definition.
  const shareable = post.visibility === 'public' && (post.moderation_state ?? 'approved') === 'approved';
  const published = new Date(post.published_at);
  const destination = post.primary_destination;

  return (
    <article className="cv-auto overflow-hidden rounded-card border border-border bg-surface shadow-card" aria-labelledby={`post-${post.id}-author`}>
      <header className="flex items-center gap-3 px-4 pt-4">
        <Avatar name={post.author.display_name} src={post.author.avatar?.url} size={42} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span id={`post-${post.id}-author`} className="truncate font-semibold">
            {post.author.display_name}
          </span>
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            {destination ? (
              <span className="flex items-center gap-1">
                <MapPin className="size-3" aria-hidden="true" />
                {post.place ? `${post.place.name} · ` : ''}
                {destination.name}
              </span>
            ) : null}
            <span aria-hidden="true">·</span>
            <time dateTime={post.published_at} title={format.dateTime(published, { dateStyle: 'medium', timeStyle: 'short' })}>
              {format.relativeTime(published, now)}
            </time>
            {post.visibility !== 'public' ? <Badge tone="outline" className="ms-1 py-0">{t(`visibility.${post.visibility}`)}</Badge> : null}
          </span>
        </div>
        <details className="relative">
          <summary className="flex size-9 cursor-pointer list-none items-center justify-center rounded-full text-muted-foreground hover:bg-surface-muted [&::-webkit-details-marker]:hidden" aria-label={t('moreActions')}>
            <MoreHorizontal className="size-5" aria-hidden="true" />
          </summary>
          <div className="absolute end-0 top-10 z-20 flex w-52 flex-col rounded-2xl border border-border bg-surface p-1.5 shadow-lift">
            {!post.viewer.is_author ? (
              <>
                {onHidden ? (
                  <>
                    <button type="button" onClick={() => feedback.mutate('hide')} className="flex items-center gap-2 rounded-xl px-3 py-2 text-start text-sm hover:bg-surface-muted">
                      <EyeOff className="size-4" aria-hidden="true" />
                      {t('hide')}
                    </button>
                    <button type="button" onClick={() => feedback.mutate('not_interested')} className="flex items-center gap-2 rounded-xl px-3 py-2 text-start text-sm hover:bg-surface-muted">
                      <ThumbsDown className="size-4" aria-hidden="true" />
                      {t('notInterested')}
                    </button>
                    <button type="button" onClick={() => feedback.mutate('see_less_author')} className="flex items-center gap-2 rounded-xl px-3 py-2 text-start text-sm hover:bg-surface-muted">
                      <UserMinus className="size-4" aria-hidden="true" />
                      {t('seeLess', { name: post.author.display_name })}
                    </button>
                  </>
                ) : null}
                <button type="button" onClick={() => setReportOpen(true)} className="flex items-center gap-2 rounded-xl px-3 py-2 text-start text-sm hover:bg-surface-muted">
                  <Flag className="size-4" aria-hidden="true" />
                  {t('report')}
                </button>
                <button type="button" onClick={() => block.mutate()} className="flex items-center gap-2 rounded-xl px-3 py-2 text-start text-sm text-danger hover:bg-surface-muted">
                  <ShieldBan className="size-4" aria-hidden="true" />
                  {t('block', { name: post.author.display_name })}
                </button>
              </>
            ) : (
              <span className="px-3 py-2 text-xs text-muted-foreground">{t('yourPost')}</span>
            )}
          </div>
        </details>
      </header>
      {/* SAFE-013: authors see moderation outcomes on their own posts (moderation_state is sent only to them). */}
      {post.moderation_state && post.moderation_state !== 'approved' ? (
        <p role="status" className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
          <ShieldAlert className="mt-px size-4 shrink-0 text-warning" aria-hidden="true" />
          {t(`moderation.${post.moderation_state}`)}
        </p>
      ) : null}
      {feedback.isError ? (
        <p role="alert" className="px-4 pt-2 text-xs text-danger">
          {t('feedbackError')}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 px-4 py-3">
        {post.kind === 'review' && post.rating ? <StarRating rating={post.rating} /> : null}
        <TranslatableBody post={post} />
        {post.tags.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={t('tags')}>
            {post.tags.map((tag) => (
              <li key={tag}>
                <Link href={`/feed?tag=${encodeURIComponent(tag)}`} aria-label={t('tagFilter', { tag })} className="rounded-pill focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Badge tone="secondary" className="hover:brightness-95">#{tag}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {post.media.length === 0 && destination ? (
        <div className="relative mx-4 mb-3 aspect-[16/7] overflow-hidden rounded-2xl" aria-hidden="true">
          <DestinationArt seed={post.id} categories={post.tags} />
        </div>
      ) : null}

      <footer className="flex items-center gap-1 border-t border-border px-2 py-1.5">
        <div className="flex items-center">
          <button
            type="button"
            aria-pressed={reaction !== null}
            aria-label={reaction === null ? t('like') : reaction === 'like' ? t('unlike') : t('removeReaction', { reaction: t(`reactions.${reaction}`) })}
            onClick={() => react.mutate(reaction ? null : 'like')}
            className={cn('flex items-center gap-1.5 rounded-s-pill py-2 ps-3 pe-2 text-sm font-semibold transition-colors hover:bg-surface-muted', reaction ? 'text-accent' : 'text-muted-foreground')}
          >
            <ReactionIcon type={reaction} className={cn('size-5', reaction && 'fill-current')} />
            {format.number(counts.reactions, { notation: 'compact' })}
          </button>
          <details ref={reactionMenu} className="relative">
            <summary className="flex h-9 cursor-pointer list-none items-center rounded-e-pill pe-2 ps-0.5 text-muted-foreground hover:bg-surface-muted [&::-webkit-details-marker]:hidden" aria-label={t('chooseReaction')}>
              <ChevronDown className="size-4" aria-hidden="true" />
            </summary>
            <div className="absolute bottom-11 start-0 z-20 flex gap-1 rounded-pill border border-border bg-surface p-1 shadow-lift">
              {REACTIONS.map(([type, Icon]) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={reaction === type}
                  aria-label={t('reactWith', { reaction: t(`reactions.${type}`), count: counts.reactions_by_type[type] ?? 0 })}
                  title={t(`reactions.${type}`)}
                  onClick={() => {
                    react.mutate(reaction === type ? null : type);
                    if (reactionMenu.current) reactionMenu.current.open = false;
                  }}
                  className={cn('flex flex-col items-center rounded-full px-2.5 py-1.5 text-xs hover:bg-surface-muted', reaction === type ? 'bg-primary-soft text-primary-strong' : 'text-muted-foreground')}
                >
                  <Icon className={cn('size-5', reaction === type && 'fill-current')} aria-hidden="true" />
                  <span className="tabular-nums">{format.number(counts.reactions_by_type[type] ?? 0, { notation: 'compact' })}</span>
                </button>
              ))}
            </div>
          </details>
        </div>
        <Link href={`/posts/${post.id}`} className="flex items-center gap-1.5 rounded-pill px-3 py-2 text-sm font-semibold text-muted-foreground hover:bg-surface-muted" aria-label={t('comments', { count: counts.comments })}>
          <MessageCircle className="size-5" aria-hidden="true" />
          {counts.comments}
        </Link>
        {shareable ? (
          <button type="button" onClick={share} className="flex items-center gap-1.5 rounded-pill px-3 py-2 text-sm font-semibold text-muted-foreground hover:bg-surface-muted" aria-label={t('share')}>
            <Share2 className="size-5" aria-hidden="true" />
            <span className="text-xs" role="status">
              {shared ? t('copied') : ''}
            </span>
          </button>
        ) : null}
        <button
          type="button"
          aria-pressed={bookmarked}
          aria-label={bookmarked ? t('unsave') : t('save')}
          onClick={() => bookmark.mutate(!bookmarked)}
          className={cn('ms-auto flex items-center rounded-pill px-3 py-2 hover:bg-surface-muted', bookmarked ? 'text-primary' : 'text-muted-foreground')}
        >
          <Bookmark className={cn('size-5', bookmarked && 'fill-current')} aria-hidden="true" />
        </button>
      </footer>

      <ReportDialog open={reportOpen} onOpenChange={setReportOpen} targetType="post" targetId={post.id} onBlocked={() => onHidden?.(post.id)} />
    </article>
  );
}
