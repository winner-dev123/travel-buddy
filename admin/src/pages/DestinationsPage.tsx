import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';

import { usePaged } from '../api/hooks';
import type { AdminDestination, AdminDestinationUpdate } from '../api/types';
import { useSession } from '../auth/session';
import { Badge, Button, Dialog, Empty, ErrorNotice, Field, Loading, LoadMore } from '../components/ui';
import { useI18n } from '../i18n/I18n';

const STATUSES = ['', 'active', 'hidden'] as const;

/** Destination catalog for content staff (DEST-004, DEST-007): feature, hide and set covers. */
export function DestinationsPage() {
  const { t } = useI18n();
  const { api } = useSession();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const status = (params.get('status') ?? '') as (typeof STATUSES)[number];
  const featured = params.get('featured') === 'true';
  const [text, setText] = useState(q);
  const [covering, setCovering] = useState<AdminDestination | null>(null);
  const filters = {
    q: q || undefined,
    status: status || undefined,
    featured: featured ? true : undefined,
  };
  const list = usePaged(['destinations', filters], (cursor) => api.destinations(filters, cursor));

  const setParam = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  };
  const search = (event: FormEvent) => {
    event.preventDefault();
    setParam('q', text.trim());
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('destinations.title')}</h1>
          <p className="muted">{t('destinations.help')}</p>
        </div>
      </div>
      <form className="filters" onSubmit={search}>
        <Field label={t('destinations.search')}>
          {(props) => <input {...props} type="search" value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <Field label={t('destinations.status')}>
          {(props) => (
            <select {...props} value={status} onChange={(e) => setParam('status', e.target.value)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s ? t(`destinationStatus.${s}`) : t('common.all')}
                </option>
              ))}
            </select>
          )}
        </Field>
        <label className="choice">
          <input
            type="checkbox"
            checked={featured}
            onChange={(e) => setParam('featured', e.target.checked ? 'true' : '')}
          />
          {t('destinations.featuredOnly')}
        </label>
        <Button type="submit">{t('common.search')}</Button>
      </form>

      {list.isPending && <Loading />}
      {list.isError && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}
      {list.isSuccess && list.items.length === 0 && <Empty>{t('destinations.empty')}</Empty>}
      {list.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('destinations.col.name')}</th>
                <th>{t('destinations.col.status')}</th>
                <th>{t('destinations.col.cover')}</th>
                <th>{t('destinations.col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((destination) => (
                <DestinationRow key={destination.id} destination={destination} onCover={setCovering} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <LoadMore
        hasMore={Boolean(list.hasNextPage)}
        loading={list.isFetchingNextPage}
        onClick={() => void list.fetchNextPage()}
      />
      {covering && <CoverDialog destination={covering} onClose={() => setCovering(null)} />}
    </>
  );
}

function useUpdateDestination(id: string) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AdminDestinationUpdate) => api.updateDestination(id, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['destinations'] }),
  });
}

function DestinationRow({
  destination,
  onCover,
}: {
  destination: AdminDestination;
  onCover: (destination: AdminDestination) => void;
}) {
  const { t, country } = useI18n();
  const update = useUpdateDestination(destination.id);
  const hidden = destination.status === 'hidden';
  return (
    <tr>
      <td>
        <strong>{destination.name}</strong>
        <div className="muted">
          {[destination.region_name, country(destination.country_code)].filter(Boolean).join(', ')} ·{' '}
          <span className="mono">{destination.path}</span>
        </div>
        {!destination.listed && <Badge tone="info">{t('destinations.notListed')}</Badge>}
      </td>
      <td>
        <div className="row">
          <Badge tone={hidden ? 'warning' : 'success'}>{t(`destinationStatus.${destination.status}`)}</Badge>
          {destination.is_featured && <Badge tone="accent">{t('destinations.featured')}</Badge>}
        </div>
      </td>
      <td>
        {destination.cover?.url ? (
          <img className="thumb" src={destination.cover.url} alt={destination.cover.alt_text || destination.name} />
        ) : destination.cover_media_id ? (
          <Badge tone="danger">{t('destinations.coverUnavailable')}</Badge>
        ) : (
          <span className="muted">{t('common.none')}</span>
        )}
      </td>
      <td>
        <div className="row">
          <Button
            small
            disabled={update.isPending}
            onClick={() => update.mutate({ is_featured: !destination.is_featured })}
          >
            {destination.is_featured ? t('destinations.unfeature') : t('destinations.feature')}
          </Button>
          <Button
            small
            variant={hidden ? 'default' : 'danger'}
            disabled={update.isPending}
            onClick={() => update.mutate({ status: hidden ? 'active' : 'hidden' })}
          >
            {hidden ? t('destinations.unhide') : t('destinations.hide')}
          </Button>
          <Button small onClick={() => onCover(destination)}>
            {t('destinations.setCover')}
          </Button>
        </div>
        {update.isError && <ErrorNotice error={update.error} />}
      </td>
    </tr>
  );
}

/** Pick a cover among editorial images with verified rights, or remove it. */
function CoverDialog({ destination, onClose }: { destination: AdminDestination; onClose: () => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const update = useUpdateDestination(destination.id);
  const media = usePaged(['editorial-media', 'verified'], (cursor) => api.editorialMedia('verified', cursor));
  const [chosen, setChosen] = useState<string | null>(destination.cover_media_id);
  const save = (coverMediaId: string | null) => update.mutate({ cover_media_id: coverMediaId }, { onSuccess: onClose });
  return (
    <Dialog open title={t('destinations.coverTitle', { name: destination.name })} onClose={onClose}>
      <div className="stack">
        <p className="muted">{t('destinations.coverHelp')}</p>
        {media.isPending && <Loading />}
        {media.isError && <ErrorNotice error={media.error} />}
        {media.isSuccess && media.items.length === 0 && <Empty>{t('destinations.noVerifiedMedia')}</Empty>}
        <div className="cover-grid" role="radiogroup" aria-label={t('destinations.col.cover')}>
          {media.items.map((item) => (
            <label key={item.id} className={`cover-option ${chosen === item.id ? 'selected' : ''}`}>
              <input
                type="radio"
                name="cover"
                checked={chosen === item.id}
                onChange={() => setChosen(item.id)}
                aria-label={item.attribution.text}
              />
              {item.ref?.url ? (
                <img className="thumb" src={item.ref.url} alt="" />
              ) : (
                <span className="muted">{t('media.noPreview')}</span>
              )}
              <span className="muted">{item.attribution.text}</span>
            </label>
          ))}
        </div>
        <LoadMore
          hasMore={Boolean(media.hasNextPage)}
          loading={media.isFetchingNextPage}
          onClick={() => void media.fetchNextPage()}
        />
        {update.isError && <ErrorNotice error={update.error} />}
        <div className="dialog-actions">
          {destination.cover_media_id && (
            <Button variant="danger" disabled={update.isPending} onClick={() => save(null)}>
              {t('destinations.removeCover')}
            </Button>
          )}
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={update.isPending || !chosen || chosen === destination.cover_media_id}
            onClick={() => save(chosen)}
          >
            {t('destinations.useCover')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
