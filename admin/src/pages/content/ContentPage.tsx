import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { CONTENT_STATUSES, type ContentStatus } from '../../api/content';
import type { DestinationSummary } from '../../api/types';
import { useSession } from '../../auth/session';
import { Button, Card, Dialog, Empty, ErrorNotice, Field, Loading } from '../../components/ui';
import { useI18n } from '../../i18n/I18n';
import { ContentStatusBadge, duration } from './shared';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** Guides and audio tours: pick a destination, see every version, start drafts. */
export function ContentPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const destinationId = params.get('destination') ?? '';
  const destinationName = params.get('name') ?? '';
  const statusParam = params.get('status') ?? '';
  const status = (CONTENT_STATUSES as string[]).includes(statusParam) ? (statusParam as ContentStatus) : '';
  const [creating, setCreating] = useState<'guide' | 'tour' | null>(null);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('content.title')}</h1>
          <p className="muted">{t('content.help')}</p>
        </div>
      </div>

      <Card title={t('content.destination')}>
        {destinationId ? (
          <div className="row">
            <strong>{destinationName || destinationId}</strong>
            <Button small onClick={() => update({ destination: null, name: null })}>
              {t('content.changeDestination')}
            </Button>
          </div>
        ) : (
          <>
            <p className="muted">{t('content.destinationHelp')}</p>
            <DestinationSearch onPick={(d) => update({ destination: d.id, name: d.name })} />
          </>
        )}
        <div className="filters">
          <Field label={t('content.status')}>
            {(props) => (
              <select {...props} value={status} onChange={(e) => update({ status: e.target.value })}>
                <option value="">{t('common.all')}</option>
                {CONTENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`contentStatus.${s}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </Card>

      <Guides destinationId={destinationId} status={status} onCreate={() => setCreating('guide')} />
      <Tours destinationId={destinationId} status={status} onCreate={() => setCreating('tour')} />

      <Dialog
        open={creating !== null}
        title={creating === 'tour' ? t('content.newTour') : t('content.newGuide')}
        onClose={() => setCreating(null)}
      >
        {creating && destinationId && (
          <CreateForm kind={creating} destinationId={destinationId} onCancel={() => setCreating(null)} />
        )}
      </Dialog>
    </>
  );
}

export function DestinationSearch({ onPick }: { onPick: (destination: DestinationSummary) => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const results = useQuery({
    queryKey: ['content', 'destinations', q],
    queryFn: () => api.content.destinations(q),
    enabled: q.length >= 2,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQ(text.trim());
  };
  return (
    <div className="stack">
      <form className="row" onSubmit={submit}>
        <Field label={t('content.destinationSearch')}>
          {(props) => <input {...props} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <Button type="submit" disabled={text.trim().length < 2}>
          {t('common.search')}
        </Button>
      </form>
      {results.isFetching && <Loading />}
      {results.isError && <ErrorNotice error={results.error} />}
      {results.data && results.data.data.length === 0 && <Empty>{t('content.noDestinations')}</Empty>}
      {results.data && results.data.data.length > 0 && (
        <ul className="stack" aria-label={t('content.destinationResults')}>
          {results.data.data.map((d) => (
            <li key={d.id}>
              <Button small onClick={() => onPick(d)}>
                {d.name}
              </Button>{' '}
              <span className="muted">{d.path}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Guides({
  destinationId,
  status,
  onCreate,
}: {
  destinationId: string;
  status: ContentStatus | '';
  onCreate: () => void;
}) {
  const { t, dateTime, language } = useI18n();
  const { api } = useSession();
  const guides = useQuery({
    queryKey: ['content', 'guides', { destinationId, status }],
    queryFn: () =>
      api.content.guides({ destination_id: destinationId || undefined, status: status || undefined }),
  });
  return (
    <Card
      title={t('content.guides')}
      actions={
        destinationId ? (
          <Button variant="primary" onClick={onCreate}>
            {t('content.newGuide')}
          </Button>
        ) : undefined
      }
    >
      {guides.isPending && <Loading />}
      {guides.isError && <ErrorNotice error={guides.error} onRetry={() => void guides.refetch()} />}
      {guides.data && guides.data.data.length === 0 && <Empty>{t('content.noGuides')}</Empty>}
      {guides.data && guides.data.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('content.col.title')}</th>
                <th>{t('content.col.language')}</th>
                <th className="num">{t('content.col.version')}</th>
                <th>{t('content.col.status')}</th>
                <th>{t('content.col.tier')}</th>
                <th>{t('content.col.updated')}</th>
              </tr>
            </thead>
            <tbody>
              {guides.data.data.map((g) => (
                <tr key={g.id}>
                  <td>
                    <Link to={`/content/guides/${g.id}`}>{g.title}</Link>
                    <div className="mono muted">{g.slug}</div>
                  </td>
                  <td>{language(g.locale)}</td>
                  <td className="num">v{g.version}</td>
                  <td>
                    <ContentStatusBadge status={g.status} />
                  </td>
                  <td>{t(`contentTier.${g.tier}`)}</td>
                  <td>{dateTime(g.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Tours({
  destinationId,
  status,
  onCreate,
}: {
  destinationId: string;
  status: ContentStatus | '';
  onCreate: () => void;
}) {
  const { t, dateTime, language } = useI18n();
  const { api } = useSession();
  const tours = useQuery({
    queryKey: ['content', 'tours', { destinationId, status }],
    queryFn: () =>
      api.content.tours({ destination_id: destinationId || undefined, status: status || undefined }),
  });
  return (
    <Card
      title={t('content.tours')}
      actions={
        destinationId ? (
          <Button variant="primary" onClick={onCreate}>
            {t('content.newTour')}
          </Button>
        ) : undefined
      }
    >
      {tours.isPending && <Loading />}
      {tours.isError && <ErrorNotice error={tours.error} onRetry={() => void tours.refetch()} />}
      {tours.data && tours.data.data.length === 0 && <Empty>{t('content.noTours')}</Empty>}
      {tours.data && tours.data.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('content.col.title')}</th>
                <th>{t('content.col.language')}</th>
                <th className="num">{t('content.col.version')}</th>
                <th>{t('content.col.status')}</th>
                <th>{t('content.col.tier')}</th>
                <th className="num">{t('content.col.stops')}</th>
                <th className="num">{t('content.col.length')}</th>
                <th>{t('content.col.updated')}</th>
              </tr>
            </thead>
            <tbody>
              {tours.data.data.map((tour) => (
                <tr key={tour.id}>
                  <td>
                    <Link to={`/content/tours/${tour.id}`}>{tour.title}</Link>
                    <div className="mono muted">{tour.slug}</div>
                  </td>
                  <td>{language(tour.locale)}</td>
                  <td className="num">v{tour.version}</td>
                  <td>
                    <ContentStatusBadge status={tour.status} />
                  </td>
                  <td>{t(`contentTier.${tour.tier}`)}</td>
                  <td className="num">{tour.stops.length}</td>
                  <td className="num">{duration(tour.total_duration_s)}</td>
                  <td>{dateTime(tour.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function CreateForm({
  kind,
  destinationId,
  onCancel,
}: {
  kind: 'guide' | 'tour';
  destinationId: string;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const navigate = useNavigate();
  const [slug, setSlug] = useState('');
  const [locale, setLocale] = useState('en');
  const [title, setTitle] = useState('');
  const [license, setLicense] = useState('');
  const create = useMutation({
    mutationFn: async () => {
      const body = {
        destination_id: destinationId,
        slug,
        locale,
        title: title.trim(),
        content_license: license.trim(),
      };
      if (kind === 'guide') return { id: (await api.content.createGuide(body)).id };
      return { id: (await api.content.createTour(body)).id };
    },
    onSuccess: ({ id }) => navigate(`/content/${kind === 'guide' ? 'guides' : 'tours'}/${id}`),
  });
  const slugOk = SLUG.test(slug) && slug.length >= 2 && slug.length <= 80;
  const localeOk = LOCALE.test(locale);
  const valid = slugOk && localeOk && title.trim().length > 0 && license.trim().length > 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) create.mutate();
  };
  return (
    <form className="stack" onSubmit={submit}>
      <Field label={t('content.titleField')}>
        {(props) => <input {...props} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <Field
        label={t('content.slug')}
        hint={t('content.slugHint')}
        error={slug && !slugOk ? t('content.slugInvalid') : undefined}
      >
        {(props) => (
          <input {...props} value={slug} maxLength={80} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
        )}
      </Field>
      <Field
        label={t('content.locale')}
        hint={t('content.localeHint')}
        error={!localeOk ? t('content.localeInvalid') : undefined}
      >
        {(props) => <input {...props} value={locale} maxLength={35} onChange={(e) => setLocale(e.target.value)} />}
      </Field>
      <Field label={t('content.license')} hint={t('content.licenseHint')}>
        {(props) => (
          <input {...props} value={license} maxLength={200} onChange={(e) => setLicense(e.target.value)} />
        )}
      </Field>
      {create.isError && <ErrorNotice error={create.error} />}
      <div className="dialog-actions">
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button type="submit" variant="primary" disabled={!valid || create.isPending}>
          {t('content.createDraft')}
        </Button>
      </div>
    </form>
  );
}
