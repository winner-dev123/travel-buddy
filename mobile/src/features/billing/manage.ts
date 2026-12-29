import Constants from 'expo-constants';

import type { Entitlements } from '@/features/account/api';

export type Management = NonNullable<Entitlements['active_subscription']>['management'];

/** Where each store lets people change or cancel a subscription (store rules: the app never
 * cancels on its own). Stripe subscriptions are managed on the website. */
export function managementUrl(management: Management): string | null {
  if (management === 'app_store') return 'https://apps.apple.com/account/subscriptions';
  if (management === 'google_play') {
    const pkg = Constants.expoConfig?.android?.package ?? 'com.edumes.travelbuddy';
    return `https://play.google.com/store/account/subscriptions?package=${encodeURIComponent(pkg)}`;
  }
  return null;
}

/** Who goes on charging for Premium: where the renewing subscription was bought, `unknown` for
 * one that is paused or waiting for a payment, or null when nothing more will be charged. */
export function renewsAt(entitlements: Entitlements): Management | 'unknown' | null {
  const subscription = entitlements.active_subscription;
  if (subscription) return subscription.auto_renew ? subscription.management : null;
  const stopped = entitlements.status === 'paused' || entitlements.status === 'in_billing_retry';
  return stopped ? 'unknown' : null;
}
