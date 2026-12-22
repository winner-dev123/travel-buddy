import { useQueries, useQuery } from '@tanstack/react-query';
import { useState, type KeyboardEvent } from 'react';

import type { AdminGuide, PlaceSummary } from '../../api/content';
import type { AdminProduct, Uuid } from '../../api/types';
import { useSession } from '../../auth/session';
import { Button, Empty, ErrorNotice, Field, Loading } from '../../components/ui';
import { useI18n } from '../../i18n/I18n';

/** Content products: one-time purchases, not the Premium plan. */
function contentProducts(products: AdminProduct[]): AdminProduct[] {
  return products.filter((p) => p.plan_key === null).sort((a, b) => a.sku.localeCompare(b.sku));
}

/**
 * The product that unlocks purchasable content. Staff who may read the billing catalog pick it from
 * the products list; others (the products API needs `billing.configure`) paste its ID.
 */
export function ProductField({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { t } = useI18n();
  const { api, can } = useSession();
  const allowed = can('billing.configure');
  const products = useQuery({ queryKey: ['admin', 'products'], queryFn: () => api.products(), enabled: allowed });
  if (!allowed || products.isError) {
    return (
      <Field
        label={t('content.productId')}
        hint={allowed ? t('content.productsFailed') : t('content.productHintPaste')}
      >
        {(props) => <input {...props} value={value} onChange={(e) => onChange(e.target.value)} />}
      </Field>
    );
  }
  const options = contentProducts(products.data?.data ?? []);
  const known = options.some((p) => p.id === value);
  return (
    <Field label={t('content.product')} hint={t('content.productHint')}>
      {(props) => (
        <select {...props} value={value} disabled={products.isPending} onChange={(e) => onChange(e.target.value)}>
          <option value="">{products.isPending ? t('common.loading') : t('content.noProduct')}</option>
          {value && !known && !products.isPending && (
            <option value={value}>{t('content.unknownProduct', { id: value })}</option>
          )}
          {options.map((product) => (
            <option key={product.id} value={product.id}>
              {[product.title?.en ?? product.sku, product.sku, product.platform].join(' · ')}
              {product.active ? '' : ` (${t('content.inactive')})`}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function guideLabel(guide: AdminGuide, language: (locale: string) => string, status: string): string {
  return `${guide.title} · ${language(guide.locale)} · v${guide.version} · ${status}`;
}

/** The guide a tour belongs to: the destination's guides (retired ones only when already linked). */
export function GuideLinkField({
  destinationId,
  value,
  onChange,
}: {
  destinationId: Uuid;
  value: string;
  onChange: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const { api } = useSession();
  const guides = useQuery({
    queryKey: ['content', 'guides', { destination_id: destinationId }],
    queryFn: () => api.content.guides({ destination_id: destinationId }),
  });
  const all = guides.data?.data ?? [];
  const options = all
    .filter((g) => g.status !== 'retired' || g.id === value)
    .sort((a, b) => a.title.localeCompare(b.title) || a.locale.localeCompare(b.locale) || b.version - a.version);
  const known = options.some((g) => g.id === value);
  return (
    <Field label={t('content.guide')} hint={guides.isError ? t('content.guidesFailed') : t('content.guideIdHint')}>
      {(props) => (
        <select {...props} value={value} disabled={guides.isPending} onChange={(e) => onChange(e.target.value)}>
          <option value="">{guides.isPending ? t('common.loading') : t('content.noGuide')}</option>
          {value && !known && !guides.isPending && <option value={value}>{t('content.unknownGuide', { id: value })}</option>}
          {options.map((guide) => (
            <option key={guide.id} value={guide.id}>
              {guideLabel(guide, language, t(`contentStatus.${guide.status}`))}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

const MAX_SECTION_PLACES = 50;

/** The catalog places a guide section links to: named, removable, and found by search in the destination. */
export function SectionPlaces({
  destinationId,
  placeIds,
  editable,
  onChange,
}: {
  destinationId: Uuid;
  placeIds: Uuid[];
  editable: boolean;
  onChange: (placeIds: Uuid[]) => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const named = useQueries({
    queries: placeIds.map((id) => ({
      queryKey: ['content', 'place', id],
      queryFn: () => api.content.place(id),
      staleTime: 5 * 60_000,
    })),
  });
  const results = useQuery({
    queryKey: ['content', 'places', destinationId, q],
    queryFn: () => api.content.places(q, destinationId),
    enabled: q.length >= 2,
  });
  const search = () => {
    if (text.trim().length >= 2) setQ(text.trim());
  };
  // Inside the guide form: Enter searches instead of saving the draft.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      search();
    }
  };
  const link = (place: PlaceSummary) => {
    if (!placeIds.includes(place.id) && placeIds.length < MAX_SECTION_PLACES) onChange([...placeIds, place.id]);
  };

  return (
    <div className="stack">
      <strong>{t('content.linkedPlaces', { count: placeIds.length })}</strong>
      {placeIds.length > 0 && (
        <ul className="stack" aria-label={t('content.linkedPlacesList')}>
          {placeIds.map((id, index) => {
            const place = named[index];
            return (
              <li key={id} className="row">
                {place?.data ? (
                  <span>
                    {place.data.name} <span className="muted">{place.data.category}</span>
                  </span>
                ) : place?.isError ? (
                  <span className="muted">
                    {t('content.placeGone')} <span className="mono">{id}</span>
                  </span>
                ) : (
                  <span className="mono muted">{id}</span>
                )}
                {editable && (
                  <Button
                    small
                    variant="quiet"
                    aria-label={t('content.unlinkPlace', { name: place?.data?.name ?? id })}
                    onClick={() => onChange(placeIds.filter((other) => other !== id))}
                  >
                    {t('content.remove')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editable && placeIds.length < MAX_SECTION_PLACES && (
        <div className="row">
          <Field label={t('content.linkPlace')} hint={t('content.addStopHint')}>
            {(props) => (
              <input
                {...props}
                value={text}
                maxLength={80}
                onKeyDown={onKeyDown}
                onChange={(e) => setText(e.target.value)}
              />
            )}
          </Field>
          <Button disabled={text.trim().length < 2} onClick={search}>
            {t('content.findPlace')}
          </Button>
        </div>
      )}
      {editable && results.isFetching && <Loading />}
      {editable && results.isError && <ErrorNotice error={results.error} />}
      {editable && results.data && results.data.data.length === 0 && <Empty>{t('content.noPlaces')}</Empty>}
      {editable && results.data && results.data.data.length > 0 && (
        <ul className="stack" aria-label={t('content.placeResults')}>
          {results.data.data.map((place) => (
            <li key={place.id} className="row">
              <Button
                small
                disabled={placeIds.includes(place.id)}
                onClick={() => {
                  link(place);
                  setQ('');
                  setText('');
                }}
              >
                {placeIds.includes(place.id)
                  ? t('content.placeLinked', { name: place.name })
                  : t('content.linkPlaceNamed', { name: place.name })}
              </Button>
              <span className="muted">{place.category}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
