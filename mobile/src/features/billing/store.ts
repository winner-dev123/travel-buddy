import Constants from 'expo-constants';

import type { ApiClient } from '@/api';
import type { Entitlements } from '@/features/account/api';

import { type Offer, storePlatform, type VerifiedPurchase } from './purchases';

/**
 * Buying through the App Store and Google Play (BL-3.11, ADR-0031) with `expo-iap`: the store
 * takes the payment, the backend verifies what the store signed (`POST /v1/billing/purchases/
 * verify`) and only then is the transaction finished. An unfinished transaction stays with the
 * store, which hands it back on the next start (`settlePending`), so a lost connection never
 * loses a purchase and Google never refunds one for not being acknowledged.
 */

type Iap = typeof import('expo-iap');
type StorePurchase = import('expo-iap').Purchase;

/* eslint-disable @typescript-eslint/no-require-imports -- lazy on purpose: the native module is
   missing from Expo Go and older builds, and loading it there throws. */
function load(): Iap | null {
  try {
    return require('expo-iap') as Iap;
  } catch {
    return null;
  }
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** Why a store purchase didn't complete, as the screens explain it. */
export type StoreFailure =
  | 'cancelled' // the person closed the store sheet: nothing to say
  | 'pending' // paid later (cash, bank transfer): granted when the store confirms
  | 'unavailable' // the store or this product can't be used here
  | 'linked' // the store account's purchase belongs to another Travel Buddy account
  | 'failed';

export class StorePurchaseError extends Error {
  override name = 'StorePurchaseError';
  constructor(readonly reason: StoreFailure) {
    super(reason);
  }
}

/** The store's own view of an offer: its localized price and, for Play subscriptions, the
 * offer token a purchase needs. */
export interface StoreProduct {
  sku: string;
  displayPrice: string;
  offerToken: string | null;
}

let connection: Promise<Iap> | null = null;

/** Connects once per app run; a failed attempt can be retried. */
function connect(): Promise<Iap> {
  if (!connection) {
    connection = (async () => {
      const iap = load();
      if (!iap) throw new StorePurchaseError('unavailable');
      if (!(await iap.initConnection())) throw new StorePurchaseError('unavailable');
      return iap;
    })().catch((error: unknown) => {
      connection = null;
      throw error;
    });
  }
  return connection;
}

/** For tests: forget the connection. */
export function resetStoreConnection(): void {
  connection = null;
}

const isSubscription = (offer: Offer) => offer.kind === 'auto_renewable';

/** Store prices for the offers the backend lists; an offer the store doesn't know is left out
 * (it isn't set up in that store's console yet), so it can't be bought. */
export async function loadStoreProducts(offers: Offer[]): Promise<Record<string, StoreProduct>> {
  if (offers.length === 0) return {};
  const iap = await connect();
  const found: Record<string, StoreProduct> = {};
  const query = async (type: 'subs' | 'in-app', skus: string[]) => {
    if (skus.length === 0) return;
    const items = (await iap.fetchProducts({ skus, type })) ?? [];
    for (const item of items) {
      const offers =
        'subscriptionOffers' in item && Array.isArray(item.subscriptionOffers)
          ? item.subscriptionOffers
          : [];
      found[item.id] = {
        sku: item.id,
        displayPrice: item.displayPrice,
        offerToken: offers.find((o) => o.offerTokenAndroid)?.offerTokenAndroid ?? null,
      };
    }
  };
  await query(
    'subs',
    offers.filter(isSubscription).map((o) => o.sku),
  );
  await query(
    'in-app',
    offers.filter((o) => !isSubscription(o)).map((o) => o.sku),
  );
  return found;
}

const packageName = () => Constants.expoConfig?.android?.package ?? 'com.edumes.travelbuddy';

function failureOf(error: { code?: string } | null | undefined): StoreFailure {
  switch (error?.code) {
    case 'user-cancelled':
      return 'cancelled';
    case 'pending':
      return 'pending';
    case 'item-unavailable':
    case 'service-error':
      return 'unavailable';
    default:
      return 'failed';
  }
}

function verifyBody(purchase: StorePurchase) {
  const token = purchase.purchaseToken;
  if (!token) throw new StorePurchaseError('failed');
  return storePlatform() === 'ios'
    ? { provider: 'apple', signed_transaction: token }
    : {
        provider: 'google',
        product_sku: purchase.productId,
        purchase_token: token,
        package_name: packageName(),
      };
}

/** Verifies one store transaction with the backend, then finishes it with the store. */
async function verifyAndFinish(
  iap: Iap,
  client: ApiClient,
  purchase: StorePurchase,
  idempotencyKey: string,
): Promise<VerifiedPurchase> {
  let verified: VerifiedPurchase;
  try {
    verified = await client.post<VerifiedPurchase>('/v1/billing/purchases/verify', {
      body: verifyBody(purchase),
      idempotencyKey,
    });
  } catch (error) {
    // Linked to someone else: finishing is right (it is verified and granted, just not here).
    if ((error as { code?: string }).code === 'purchase_already_linked') {
      await iap.finishTransaction({ purchase, isConsumable: false }).catch(() => undefined);
      throw new StorePurchaseError('linked');
    }
    // Not finished: the store hands the transaction back on the next start (settlePending).
    throw error;
  }
  await iap.finishTransaction({
    purchase,
    isConsumable: verified.purchase.kind === 'consumable',
  });
  return verified;
}

/** Buys an offer through the store and returns what the backend granted. */
export async function buyWithStore(
  client: ApiClient,
  offer: Offer,
  product: StoreProduct,
  idempotencyKey: string,
): Promise<VerifiedPurchase> {
  const iap = await connect();
  const result = new Promise<StorePurchase>((resolve, reject) => {
    const done = () => {
      updated.remove();
      failed.remove();
    };
    // Listeners first: the store may answer before requestPurchase resolves.
    const updated = iap.purchaseUpdatedListener((purchase) => {
      if (purchase.productId !== offer.sku) return;
      done();
      if (purchase.purchaseState === 'pending') reject(new StorePurchaseError('pending'));
      else resolve(purchase);
    });
    const failed = iap.purchaseErrorListener((error) => {
      if (error.productId && error.productId !== offer.sku) return;
      done();
      reject(new StorePurchaseError(failureOf(error)));
    });
    const request = isSubscription(offer)
      ? iap.requestPurchase({
          type: 'subs',
          request: {
            apple: { sku: offer.sku },
            google: {
              skus: [offer.sku],
              subscriptionOffers: product.offerToken
                ? [{ sku: offer.sku, offerToken: product.offerToken }]
                : [],
            },
          },
        })
      : iap.requestPurchase({
          type: 'in-app',
          request: { apple: { sku: offer.sku }, google: { skus: [offer.sku] } },
        });
    request.catch((error: unknown) => {
      done();
      reject(
        error instanceof StorePurchaseError
          ? error
          : new StorePurchaseError(failureOf(error as { code?: string })),
      );
    });
  });
  return verifyAndFinish(iap, client, await result, idempotencyKey);
}

/** Verifies transactions the store still holds (paid while offline, approved later, or an app
 * closed mid-purchase). Safe to run on every start: verification is idempotent per transaction.
 * Returns how many were granted. */
export async function settlePending(client: ApiClient): Promise<number> {
  const iap = await connect();
  const held = await iap.getAvailablePurchases();
  let granted = 0;
  for (const purchase of held) {
    if (purchase.purchaseState !== 'purchased' || !purchase.purchaseToken) continue;
    try {
      await verifyAndFinish(iap, client, purchase, client.newIdempotencyKey());
      granted += 1;
    } catch {
      // Left with the store for the next start.
    }
  }
  return granted;
}

/** "Restore purchases": the store's active subscriptions and owned items, linked to this
 * account by the backend. Null when the store holds nothing to restore. */
export async function restoreWithStore(
  client: ApiClient,
  idempotencyKey: string,
): Promise<Entitlements | null> {
  const iap = await connect();
  await iap.restorePurchases();
  const owned = (await iap.getAvailablePurchases()).filter(
    (purchase) => purchase.purchaseToken && purchase.purchaseState === 'purchased',
  );
  if (owned.length === 0) return null;
  const body =
    storePlatform() === 'ios'
      ? { provider: 'apple', signed_transactions: owned.map((p) => p.purchaseToken) }
      : {
          provider: 'google',
          package_name: packageName(),
          purchases: owned.map((p) => ({
            product_sku: p.productId,
            purchase_token: p.purchaseToken,
          })),
        };
  return client.post<Entitlements>('/v1/billing/purchases/restore', { body, idempotencyKey });
}
