'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Compass, LocateFixed, MapPin, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import { isApiError, type FeedQuery } from '@travelbuddy/api-client';
import { FEED_RADII_KM, FEED_TABS, POST_KINDS, type FeedTab, type PostKind } from '@travelbuddy/domain-types';
import { FEED_TAB_SLUGS, feedTabFromSlug } from '@travelbuddy/validation';
import { Alert, Button, EmptyState, NativeSelect, Skeleton, cn } from '@travelbuddy/ui';
import { DestinationSearch } from '@/components/destination-search';
import { usePathname, useRouter } from '@/i18n/navigation';
import { browserApi } from '@/lib/api-browser';
import { qk } from '@/lib/query-keys';
import { useViewer } from '@/features/shell/viewer-context';
import { Composer } from './composer';
import { applyFeedReset } from './feed-reset';
import { getFeedLocationPreference } from './location-preference';
import { PostCard } from './post-card';
import { useDeviceLocation } from './use-device-location';

const FEED_SORTS = ['ranked', 'recent', 'popular'] as const;
type FeedSort = (typeof FEED_SORTS)[number];
/** Content languages offered as a filter; labels come from Intl.DisplayNames in the viewer's locale. */
const FILTER_LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'it', 'ja'] as const;

function languageName(locale: string, code: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Location-based social feed (brief §10). Relevance comes from the selected destination or the
 * device's current (rounded, request-scoped) position — never nationality or IP address.
 */
export function FeedView() {
  const t = useTranslations('feed');
  const viewer = useViewer();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const tab = feedTabFromSlug(search.get('tab'));
  const destinationId = search.get('d');
  // Sort and filters live in the URL so a filtered feed can be shared or reloaded (?sort=&type=&lang=&tag=).
  const sortParam = search.get('sort');
  const sort: FeedSort = (FEED_SORTS as readonly string[]).includes(sortParam ?? '') ? (sortParam as FeedSort) : 'ranked';
  const typeParam = search.get('type');
  const kind = (POST_KINDS as readonly string[]).includes(typeParam ?? '') ? (typeParam as PostKind) : null;
  const langParam = search.get('lang');
  const language = (FILTER_LANGUAGES as readonly string[]).includes(langParam ?? '') ? langParam : null;
  // A tag from a post card (`#tag` links); commas would split it in the comma-joined `tag` parameter.
  const tagParam = search.get('tag')?.trim() ?? '';
  const tag = tagParam.length > 0 && tagParam.length <= 40 && !tagParam.includes(',') ? tagParam : null;
  const filtered = sort !== 'ranked' || kind !== null || language !== null || tag !== null;
  const locale = useLocale();
  const [radius, setRadius] = useState<number>(10);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const location = useDeviceLocation();
  const { locateIfGranted } = location;

  useEffect(() => {
    // Use device location automatically only when the user opted in on this browser AND the
    // permission was already granted — never surprise-prompt.
    if (getFeedLocationPreference()) void locateIfGranted();
  }, [locateIfGranted]);

  const setParam = (key: string, value: string | null) => {
    const params = new URLSearchParams(search.toString());
    if (value === null) params.delete(key);
    else params.set(key, value);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const clearFilters = () => {
    const params = new URLSearchParams(search.toString());
    for (const key of ['sort', 'type', 'lang', 'tag']) params.delete(key);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const useNear = tab === 'nearby' || (tab === 'for_you' && !destinationId && location.near !== null);
  const query: Omit<FeedQuery, 'cursor'> = useMemo(
    () => ({
      tab,
      destination_id: tab === 'for_you' || tab === 'destinations' ? destinationId : null,
      near: useNear ? location.near : null,
      radius_km: tab === 'nearby' ? radius : null,
      ...(sort !== 'ranked' ? { sort } : {}),
      ...(kind ? { category: [kind] } : {}),
      ...(language ? { language: [language] } : {}),
      ...(tag ? { tag: [tag] } : {}),
    }),
    [tab, destinationId, useNear, location.near, radius, sort, kind, language, tag],
  );

  const feed = useInfiniteQuery({
    queryKey: qk.feed(query),
    queryFn: ({ pageParam, signal }) => browserApi().feed.get({ ...query, cursor: pageParam, limit: 10 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
    enabled: tab !== 'nearby' || location.near !== null,
    select: applyFeedReset,
  });

  // An expired snapshot restarts the list (page.reset): say so and return to the top of the new list.
  // After applyFeedReset a restarted list begins with the reset page, which (unlike a first load) came from a cursor.
  const restartKey = feed.data?.pages[0]?.page.reset === true ? (feed.data.pageParams[0] ?? null) : null;
  const restarted = restartKey !== null;
  const listTop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (restartKey) listTop.current?.scrollIntoView({ block: 'start' });
  }, [restartKey]);

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [feed]);

  const context = feed.data?.pages[0]?.context;
  const posts = (feed.data?.pages.flatMap((p) => p.data) ?? []).filter((p) => !hidden.has(p.id));
  const hide = (id: string) => setHidden((s) => new Set(s).add(id));

  const contextLine = () => {
    if (!context) return null;
    if (context.source === 'following') return t('context.following');
    if (context.source === 'global') return t('context.global');
    if (context.source === 'interests') return t('context.interests');
    const name = context.destination?.name ?? '';
    if (context.source === 'gps') return tab === 'nearby' ? t('context.nearby', { radius: context.radius_km ?? radius }) : t('context.gps', { name });
    if (context.source === 'upcoming_trip') return t('context.trip', { name });
    return t('context.selected', { name });
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-3xl font-semibold">{t('title', { name: viewer.displayName.split(' ')[0] ?? '' })}</h1>
      </div>

      <nav aria-label={t('tabsLabel')} className="-mx-1 flex gap-1 overflow-x-auto px-1">
        {FEED_TABS.map((key: FeedTab) => (
          <button
            key={key}
            type="button"
            aria-current={tab === key ? 'page' : undefined}
            onClick={() => setParam('tab', key === 'for_you' ? null : FEED_TAB_SLUGS[key])}
            className={cn(
              'shrink-0 rounded-pill px-4 py-2 text-sm font-semibold transition-colors',
              tab === key ? 'bg-foreground text-background' : 'bg-surface-muted text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`tabs.${key}`)}
          </button>
        ))}
      </nav>

      {/* Location context: always tells the traveler WHY they see what they see. */}
      {tab !== 'following' ? (
        <section aria-label={t('locationLabel')} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-semibold" aria-live="polite">
              <MapPin className="size-4 text-primary" aria-hidden="true" />
              {feed.isPending && tab !== 'nearby' ? t('context.loading') : (contextLine() ?? t('context.pickPrompt'))}
            </p>
            <div className="flex flex-wrap gap-2">
              {tab !== 'nearby' ? (
                <Button size="sm" variant="secondary" onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
                  {t('changeDestination')}
                </Button>
              ) : null}
              {destinationId ? (
                <Button size="sm" variant="ghost" onClick={() => setParam('d', null)}>
                  <X aria-hidden="true" />
                  {t('clearDestination')}
                </Button>
              ) : null}
              {tab === 'for_you' && !destinationId ? (
                <Button size="sm" variant={location.near ? 'soft' : 'ghost'} onClick={location.near ? location.clear : location.locate} loading={location.status === 'locating'}>
                  <LocateFixed aria-hidden="true" />
                  {location.near ? t('stopUsingLocation') : t('useLocation')}
                </Button>
              ) : null}
            </div>
          </div>
          {picking ? (
            <DestinationSearch
              autoFocus
              label={t('changeDestination')}
              onSelect={(d) => {
                setPicking(false);
                setParam('d', d.id);
              }}
            />
          ) : null}
          {tab === 'nearby' ? (
            <div className="flex flex-wrap items-center gap-3">
              {location.near ? (
                <label className="flex items-center gap-2 text-sm">
                  {t('radius')}
                  <NativeSelect className="h-9 w-auto" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
                    {FEED_RADII_KM.map((r) => (
                      <option key={r} value={r}>
                        {t('radiusKm', { km: r })}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              ) : (
                <Button size="sm" onClick={location.locate} loading={location.status === 'locating'}>
                  <LocateFixed aria-hidden="true" />
                  {t('shareLocation')}
                </Button>
              )}
              <p className="text-xs text-muted-foreground">{t('locationPrivacy')}</p>
            </div>
          ) : null}
          {location.status === 'denied' ? <Alert tone="info">{t('locationDenied')}</Alert> : null}
          {location.status === 'unavailable' ? <Alert tone="info">{t('locationUnavailable')}</Alert> : null}
        </section>
      ) : null}

      <section aria-label={t('filters.label')} className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <SlidersHorizontal className="mb-2.5 hidden size-4 text-muted-foreground sm:block" aria-hidden="true" />
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t('filters.sort')}
          <NativeSelect className="h-9 w-full sm:w-auto" value={sort} onChange={(e) => setParam('sort', e.target.value === 'ranked' ? null : e.target.value)}>
            {FEED_SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`filters.sorts.${s}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t('filters.type')}
          <NativeSelect className="h-9 w-full sm:w-auto" value={kind ?? ''} onChange={(e) => setParam('type', e.target.value || null)}>
            <option value="">{t('filters.allTypes')}</option>
            {POST_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`filters.kinds.${k}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t('filters.language')}
          <NativeSelect className="h-9 w-full sm:w-auto" value={language ?? ''} onChange={(e) => setParam('lang', e.target.value || null)}>
            <option value="">{t('filters.myLanguages')}</option>
            {FILTER_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {languageName(locale, l)}
              </option>
            ))}
          </NativeSelect>
        </label>
        {tag ? (
          <Button size="sm" variant="soft" className="self-end" onClick={() => setParam('tag', null)} aria-label={t('filters.removeTag', { tag })}>
            #{tag}
            <X aria-hidden="true" />
          </Button>
        ) : null}
        {filtered ? (
          <Button size="sm" variant="ghost" onClick={clearFilters}>
            <X aria-hidden="true" />
            {t('filters.clear')}
          </Button>
        ) : null}
      </section>

      <Composer defaultDestination={context?.destination ?? viewer.browseDestination ?? null} />

      {tab === 'nearby' && !location.near ? (
        <EmptyState icon={<LocateFixed />} title={t('empty.nearbyTitle')} description={t('empty.nearbyBody')} />
      ) : feed.isPending ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-card border border-border bg-surface p-4">
              <div className="flex items-center gap-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-3 w-1/4" />
                </div>
              </div>
              <Skeleton className="mt-4 h-16 w-full" />
            </div>
          ))}
        </div>
      ) : feed.isError && isApiError(feed.error) && feed.error.code === 'location_unresolvable' ? (
        <Alert tone="warning" title={t('error.locationTitle')}>
          <p>{t('error.locationBody')}</p>
        </Alert>
      ) : feed.isError ? (
        <Alert tone="danger" title={t('error.title')}>
          <p>{isApiError(feed.error) && feed.error.requestId ? t('error.bodyRef', { id: feed.error.requestId }) : t('error.body')}</p>
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => void feed.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('error.retry')}
          </Button>
        </Alert>
      ) : posts.length === 0 && filtered ? (
        <EmptyState
          icon={<SlidersHorizontal />}
          title={t('filters.emptyTitle')}
          description={t('filters.emptyBody')}
          action={
            <Button variant="secondary" onClick={clearFilters}>
              {t('filters.clear')}
            </Button>
          }
        />
      ) : posts.length === 0 ? (
        <EmptyState
          icon={<Compass />}
          title={t(`empty.${tab}Title`, { name: context?.destination?.name ?? '' })}
          description={t(`empty.${tab}Body`)}
          action={
            destinationId ? (
              <Button variant="secondary" onClick={() => setParam('d', null)}>
                {t('clearDestination')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div ref={listTop} className="flex scroll-mt-4 flex-col gap-4">
          {restarted ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t('refreshed')}
            </p>
          ) : null}
          {posts.map((p) => (
            <PostCard key={p.id} post={p} onHidden={hide} />
          ))}
          <div ref={sentinel} />
          {feed.hasNextPage ? (
            <Button variant="secondary" onClick={() => void feed.fetchNextPage()} loading={feed.isFetchingNextPage}>
              {t('loadMore')}
            </Button>
          ) : (
            <p className="py-4 text-center text-sm text-muted-foreground">{t('end')}</p>
          )}
        </div>
      )}
    </div>
  );
}
