import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { useSession } from '../auth/session';
import { Badge, Card, ErrorNotice, Loading, PriorityBadge, Stat } from '../components/ui';
import { useI18n } from '../i18n/I18n';

/** Moderation service levels, outbox lag and job failures (ADM-006); refreshed every minute. */
export function OpsPage() {
  const { t, number, age, dateTime } = useI18n();
  const { api, can } = useSession();
  const ops = useQuery({ queryKey: ['ops'], queryFn: api.ops, refetchInterval: 60_000 });
  const duration = (seconds: number | null | undefined) =>
    seconds === null || seconds === undefined ? t('ops.none') : age(seconds);
  const count = (value: number | undefined) => number(value ?? 0);

  const moderation = ops.data?.moderation;
  const outbox = ops.data?.outbox;
  const jobs = ops.data?.jobs;
  const priorities = Object.entries(moderation?.open_by_priority ?? {}).sort(([a], [b]) => Number(b) - Number(a));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('ops.title')}</h1>
          <p className="muted">{t('ops.help')}</p>
        </div>
        {ops.data && <span className="muted">{t('overview.updated', { time: dateTime(ops.data.generated_at) })}</span>}
      </div>

      {ops.isPending && <Loading />}
      {ops.isError && <ErrorNotice error={ops.error} onRetry={() => void ops.refetch()} />}

      {moderation && (
        <section className="stack" aria-label={t('ops.moderation')}>
          <h2>{t('ops.moderation')}</h2>
          <div className="grid">
            <Stat
              label={t('ops.openReports')}
              value={count(moderation.open_reports)}
              sub={
                <>
                  {t('overview.unassigned', { count: count(moderation.unassigned_reports) })}
                  {can('moderation.reports.read') && (
                    <>
                      {' · '}
                      <Link to="/reports">{t('overview.openQueue')}</Link>
                    </>
                  )}
                </>
              }
            />
            <Stat
              label={t('ops.urgent')}
              value={count(moderation.urgent_open)}
              sub={(moderation.urgent_open ?? 0) > 0 ? <Badge tone="danger">{t('ops.urgentHint')}</Badge> : undefined}
            />
            <Stat label={t('ops.oldest')} value={duration(moderation.oldest_open_age_seconds)} />
            <Stat
              label={t('ops.over24h')}
              value={count(moderation.open_older_than_24h)}
              sub={(moderation.open_older_than_24h ?? 0) > 0 ? <Badge tone="warning">{t('ops.overdue')}</Badge> : undefined}
            />
            <Stat label={t('ops.resolved7d')} value={count(moderation.resolved_last_7d)} />
            <Stat
              label={t('ops.median')}
              value={duration(moderation.median_resolution_seconds_7d)}
              sub={t('ops.p90', { value: duration(moderation.p90_resolution_seconds_7d) })}
            />
          </div>
          <Card title={t('ops.byPriority')}>
            {priorities.length === 0 ? (
              <p className="muted">{t('overview.queueClear')}</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('ops.col.priority')}</th>
                      <th className="num">{t('ops.col.waiting')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {priorities.map(([priority, waiting]) => (
                      <tr key={priority}>
                        <td>
                          <PriorityBadge priority={Number(priority)} />
                        </td>
                        <td className="num">{number(waiting)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </section>
      )}

      {outbox && jobs && (
        <section className="stack" aria-label={t('ops.system')}>
          <h2>{t('ops.system')}</h2>
          <div className="grid">
            <Stat
              label={t('overview.outbox')}
              value={count(outbox.unpublished_events)}
              sub={t('ops.oldestItem', { age: duration(outbox.oldest_unpublished_age_seconds) })}
            />
            <Stat
              label={t('overview.jobsDue')}
              value={count(jobs.queued_due)}
              sub={t('ops.oldestItem', { age: duration(jobs.oldest_due_age_seconds) })}
            />
            <Stat label={t('ops.running')} value={count(jobs.running)} />
            <Stat
              label={t('ops.failed')}
              value={count(jobs.failed_last_24h)}
              sub={(jobs.failed_last_24h ?? 0) > 0 ? <Badge tone="warning">{t('ops.check')}</Badge> : undefined}
            />
            <Stat
              label={t('ops.dead')}
              value={count(jobs.dead_last_24h)}
              sub={(jobs.dead_last_24h ?? 0) > 0 ? <Badge tone="danger">{t('ops.check')}</Badge> : undefined}
            />
          </div>
        </section>
      )}
    </>
  );
}
