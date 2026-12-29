import type { Me } from '@travelbuddy/domain-types';

// Plain module (no 'use client'): the server-rendered Settings page calls renewsAt, and the
// client DeleteAccount component reads the store links.
export type Entitlements = Me['entitlements'];
export type Management = NonNullable<Entitlements['active_subscription']>['management'];
export type Renews = Management | 'unknown' | null;

export const APP_STORE_SUBSCRIPTIONS = 'https://apps.apple.com/account/subscriptions';
export const GOOGLE_PLAY_SUBSCRIPTIONS = 'https://play.google.com/store/account/subscriptions?package=com.edumes.travelbuddy';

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
