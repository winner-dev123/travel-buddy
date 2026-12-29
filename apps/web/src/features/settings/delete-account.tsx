'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { isApiError, newIdempotencyKey } from '@travelbuddy/api-client';
import type { Me } from '@travelbuddy/domain-types';
import { Alert, Button, Card, FormField, Textarea } from '@travelbuddy/ui';
import { browserApi } from '@/lib/api-browser';

type Entitlements = Me['entitlements'];
type Management = NonNullable<Entitlements['active_subscription']>['management'];
export type Renews = Management | 'unknown' | null;

const APP_STORE_SUBSCRIPTIONS = 'https://apps.apple.com/account/subscriptions';
const GOOGLE_PLAY_SUBSCRIPTIONS = 'https://play.google.com/store/account/subscriptions?package=com.travelbuddy.app';

/**
 * Who goes on charging for Premium after a deletion request: the store a renewing subscription was
 * bought in, `unknown` for one that is paused or waiting for a payment, or null when nothing more
 * will be charged. Same rule as the app (mobile/src/features/billing/manage.ts). Apple and Google
 * keep charging until the person cancels there (their account deletion rules ask apps to say so);
 * a website (Stripe) subscription stops renewing when the deletion is requested.
 */
export function renewsAt(entitlements: Entitlements): Renews {
  const subscription = entitlements.active_subscription;
  if (subscription) return subscription.auto_renew ? subscription.management : null;
  return entitlements.status === 'paused' || entitlements.status === 'in_billing_retry' ? 'unknown' : null;
}

/**
 * Settings → Delete account (AUTH-010), the same flow as the app: a 30-day grace period during
 * which signing in again, or "Keep my account" here, cancels the deletion. The platform signs out
 * every other session and keeps this one.
 */
export function DeleteAccount({ scheduledFor, renews = null }: { scheduledFor: string | null; renews?: Renews }) {
  const t = useTranslations('settings.deleteAccount');
  const format = useFormatter();
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(scheduledFor);
  const [understood, setUnderstood] = useState(false);
  const [reason, setReason] = useState('');
  // One key per attempt: a retry after a network error must not schedule twice.
  const key = useRef(newIdempotencyKey());

  const request = useMutation({
    mutationFn: () => browserApi().me.requestDeletion({ confirm: true, ...(reason.trim() ? { reason: reason.trim() } : {}) }, key.current),
    onSuccess: (result) => {
      setPending(result.scheduled_for ?? new Date(Date.now() + 30 * 86_400_000).toISOString());
      router.refresh();
    },
    // Already scheduled (e.g. from the app): reload to show the date.
    onError: (e) => {
      if (isApiError(e) && e.status === 409) router.refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () => browserApi().me.cancelDeletion(),
    onSuccess: () => {
      setPending(null);
      setUnderstood(false);
      setReason('');
      key.current = newIdempotencyKey();
      router.refresh();
    },
  });

  const errorText = (e: unknown) => (isApiError(e) && e.requestId ? t('errorRef', { id: e.requestId }) : t('error'));

  if (pending) {
    return (
      <Card className="flex flex-col gap-4 p-4">
        <Alert tone="warning" title={t('pendingTitle')}>
          {t('pending', { date: format.dateTime(new Date(pending), { dateStyle: 'long' }) })}
        </Alert>
        {cancel.isError ? <Alert tone="danger">{errorText(cancel.error)}</Alert> : null}
        <div>
          <Button variant="primary" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            {t('keep')}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <p>{t('explain')}</p>
      <p className="text-sm text-muted-foreground">{t('grace')}</p>
      {renews ? (
        <Alert tone={renews === 'stripe_portal' ? 'info' : 'warning'}>
          <p>{t(`subscription.${renews}`)}</p>
          {renews === 'app_store' || renews === 'unknown' ? (
            <p className="mt-1">
              <a href={APP_STORE_SUBSCRIPTIONS} target="_blank" rel="noopener noreferrer">
                {t('manageAppStore')}
              </a>
            </p>
          ) : null}
          {renews === 'google_play' || renews === 'unknown' ? (
            <p className="mt-1">
              <a href={GOOGLE_PLAY_SUBSCRIPTIONS} target="_blank" rel="noopener noreferrer">
                {t('manageGooglePlay')}
              </a>
            </p>
          ) : null}
        </Alert>
      ) : null}
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (understood) request.mutate();
        }}
      >
        <FormField id="delete-reason" label={t('reason')}>
          <Textarea value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={understood}
            onChange={(e) => setUnderstood(e.target.checked)}
            className="mt-0.5 size-4 accent-[var(--tb-primary)]"
          />
          <span>{t('confirm')}</span>
        </label>
        {request.isError ? <Alert tone="danger">{errorText(request.error)}</Alert> : null}
        <div>
          <Button type="submit" variant="danger" disabled={!understood} loading={request.isPending}>
            {t('submit')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
