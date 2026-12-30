import Constants from 'expo-constants';
import { Platform } from 'react-native';

import type { ApiClient } from '@/api';
import type { Entitlements } from '@/features/account/api';

/** An offer as the API lists it (`GET /v1/billing/products`; BILL-010). */
export interface Offer {
  id: string;
  sku: string;
  platform: 'ios' | 'android' | 'web';
  kind: 'auto_renewable' | 'non_renewing' | 'non_consumable' | 'consumable';
  plan_key: 'premium' | null;
  period: string | null;
  title: string | null;
  description: string | null;
  /** Coins a pack credits (`consumable` only; ADR-0042). */
  coins?: number | null;
}

/** What `POST /v1/billing/purchases/verify` answers (the parts the app uses). */
export interface VerifiedPurchase {
  purchase: {
    id: string;
    product_sku: string;
    kind: string;
    status: string;
    coins?: number | null;
  };
  entitlements: Entitlements;
}

export const billingKeys = {
  offers: (platform: string) => ['billing', 'offers', platform] as const,
  coinPacks: (platform: string) => ['billing', 'coin-packs', platform] as const,
  storeProducts: (platform: string) => ['billing', 'store-products', platform] as const,
};

/** The store this app sells through. */
export function storePlatform(): 'ios' | 'android' {
  return Platform.OS === 'ios' ? 'ios' : 'android';
}

/** Premium offers in display order (content purchases are sold on their own screens). */
export async function fetchOffers(client: ApiClient): Promise<Offer[]> {
  const page = await client.get<{ data: Offer[] }>('/v1/billing/products', {
    query: { platform: storePlatform() },
  });
  return page.data.filter((offer) => offer.plan_key === 'premium');
}

/** Coin packs (`consumable` products; ADR-0042), fewest coins first. */
export async function fetchCoinPacks(client: ApiClient): Promise<Offer[]> {
  const page = await client.get<{ data: Offer[] }>('/v1/billing/products', {
    query: { platform: storePlatform() },
  });
  return page.data
    .filter((offer) => offer.kind === 'consumable')
    .sort((a, b) => (a.coins ?? 0) - (b.coins ?? 0));
}

/** Why the paywall opened: the gated feature or quota (docs/07 §3). */
export const PAYWALL_REASONS = [
  'groups.create',
  'challenges.create',
  'guides.premium',
  'audio_tours.premium',
  'offline.packages',
  'ai.trip_replan',
  'ai.itinerary_generations',
  'ai.assistant_messages',
  // The travel itinerary (ADR-0043): locked, never deleted, without Premium.
  'itinerary',
] as const;
export type PaywallReason = (typeof PAYWALL_REASONS)[number];

export function paywallReason(value: unknown): PaywallReason | null {
  return PAYWALL_REASONS.find((reason) => reason === value) ?? null;
}

function transactionId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Buys an offer through the backend's development store (development builds and a development
 * backend only): the same verification endpoint the stores' receipts go to, so the grant, the
 * ledger and the history behave as they will with real purchases.
 */
export async function buyWithTestStore(
  client: ApiClient,
  offer: Offer,
  idempotencyKey: string,
): Promise<Entitlements> {
  return (await verifyWithTestStore(client, offer, idempotencyKey)).entitlements;
}

/** The same test-store purchase, with the purchase itself (a coin pack says what it credited). */
export function verifyWithTestStore(
  client: ApiClient,
  offer: Offer,
  idempotencyKey: string,
): Promise<VerifiedPurchase> {
  const transaction = `dev:${offer.sku}:${transactionId()}`;
  const body =
    storePlatform() === 'ios'
      ? { provider: 'apple', signed_transaction: transaction }
      : {
          provider: 'google',
          product_sku: offer.sku,
          purchase_token: transaction,
          package_name: Constants.expoConfig?.android?.package ?? 'com.edumes.travelbuddy',
        };
  return client.post<VerifiedPurchase>('/v1/billing/purchases/verify', { body, idempotencyKey });
}
