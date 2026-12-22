import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';

import type { BillingPolicy, QuotaKey, UpdateBillingPolicy } from '../api/types';
import { useSession } from '../auth/session';
import { Button, Card, ErrorNotice, Field, Loading } from '../components/ui';
import { useI18n } from '../i18n/I18n';

const MAX_QUOTA = 100_000;
const MAX_GRACE_DAYS = 90;

/** Free and Premium quotas and the group admin grace, effective at once (BL-6.02). */
export function BillingPolicyPage() {
  const { t } = useI18n();
  const { api } = useSession();
  const policy = useQuery({ queryKey: ['billing-policy'], queryFn: api.billingPolicy });
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('policy.title')}</h1>
          <p className="muted">{t('policy.help')}</p>
        </div>
      </div>
      {policy.isPending && <Loading />}
      {policy.isError && <ErrorNotice error={policy.error} onRetry={() => void policy.refetch()} />}
      {/* Not keyed by version: the form keeps its values and the "saved" notice after a save. */}
      {policy.data && <PolicyForm policy={policy.data} />}
    </>
  );
}

type Limits = Record<QuotaKey, { free: string; premium: string }>;

function whole(value: string, max: number): number | null {
  if (!/^\d+$/.test(value.trim())) return null;
  const number = Number(value);
  return number <= max ? number : null;
}

function PolicyForm({ policy }: { policy: BillingPolicy }) {
  const { t, dateTime } = useI18n();
  const { api } = useSession();
  const queryClient = useQueryClient();
  const [limits, setLimits] = useState<Limits>(
    () =>
      Object.fromEntries(
        policy.quotas.map((q) => [q.key, { free: String(q.free), premium: String(q.premium) }]),
      ) as Limits,
  );
  const [grace, setGrace] = useState(String(policy.group_admin_grace_days));

  const parsed = policy.quotas.map((q) => ({
    quota: q,
    free: whole(limits[q.key].free, MAX_QUOTA),
    premium: whole(limits[q.key].premium, MAX_QUOTA),
  }));
  const graceDays = whole(grace, MAX_GRACE_DAYS);
  const valid = graceDays !== null && parsed.every((p) => p.free !== null && p.premium !== null);

  const save = useMutation({
    mutationFn: () => {
      // Only values that differ from the defaults are stored; the rest follow the defaults.
      const quotas: UpdateBillingPolicy['quotas'] = {};
      for (const { quota, free, premium } of parsed) {
        if (free !== quota.default_free || premium !== quota.default_premium) {
          quotas[quota.key] = { free: free ?? quota.default_free, premium: premium ?? quota.default_premium };
        }
      }
      return api.updateBillingPolicy({
        version: policy.version,
        quotas,
        group_admin_grace_days: graceDays === policy.default_group_admin_grace_days ? null : graceDays,
      });
    },
    onSuccess: (updated) => queryClient.setQueryData(['billing-policy'], updated),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) save.mutate();
  };
  const reset = () => {
    setLimits(
      Object.fromEntries(
        policy.quotas.map((q) => [q.key, { free: String(q.default_free), premium: String(q.default_premium) }]),
      ) as Limits,
    );
    setGrace(String(policy.default_group_admin_grace_days));
  };
  const setLimit = (key: QuotaKey, tier: 'free' | 'premium', value: string) =>
    setLimits((current) => ({ ...current, [key]: { ...current[key], [tier]: value } }));

  return (
    <form onSubmit={submit} className="stack">
      <Card title={t('policy.quotas')}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('policy.col.quota')}</th>
                <th>{t('policy.col.free')}</th>
                <th>{t('policy.col.premium')}</th>
                <th>{t('policy.col.default')}</th>
              </tr>
            </thead>
            <tbody>
              {parsed.map(({ quota, free, premium }) => {
                const name = t(`quota.${quota.key}`);
                return (
                  <tr key={quota.key}>
                    <td>
                      <strong>{name}</strong>
                      <div className="muted">{t(`quotaPeriod.${quota.period}`)}</div>
                    </td>
                    <td>
                      <input
                        aria-label={t('policy.freeFor', { name })}
                        aria-invalid={free === null ? true : undefined}
                        inputMode="numeric"
                        value={limits[quota.key].free}
                        onChange={(e) => setLimit(quota.key, 'free', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={t('policy.premiumFor', { name })}
                        aria-invalid={premium === null ? true : undefined}
                        inputMode="numeric"
                        value={limits[quota.key].premium}
                        onChange={(e) => setLimit(quota.key, 'premium', e.target.value)}
                      />
                    </td>
                    <td className="muted">
                      {t('policy.defaults', { free: quota.default_free, premium: quota.default_premium })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={t('policy.grace')}>
        <Field
          label={t('policy.graceDays')}
          hint={t('policy.graceHint', { days: policy.default_group_admin_grace_days })}
          error={graceDays === null ? t('policy.graceInvalid', { max: MAX_GRACE_DAYS }) : undefined}
        >
          {(props) => <input {...props} inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value)} />}
        </Field>
      </Card>
      {!valid && (
        <div className="notice danger" role="alert">
          {t('policy.invalid', { max: MAX_QUOTA })}
        </div>
      )}
      {save.isError && <ErrorNotice error={save.error} />}
      {save.isSuccess && (
        <div className="notice success" role="status">
          {t('policy.saved')}
        </div>
      )}
      <div className="row spread">
        <span className="muted">{policy.updated_at ? t('policy.updated', { when: dateTime(policy.updated_at) }) : ''}</span>
        <div className="row">
          <Button onClick={reset}>{t('policy.useDefaults')}</Button>
          <Button type="submit" variant="primary" disabled={!valid || save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </div>
    </form>
  );
}
