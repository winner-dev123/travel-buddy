// req: BILL-002, BILL-004, BILL-010
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Offer } from '@/features/billing/purchases';
import {
  buyWithStore,
  loadStoreProducts,
  resetStoreConnection,
  restoreWithStore,
  settlePending,
  StorePurchaseError,
} from '@/features/billing/store';
import { i18n } from '@/i18n';

import Coins from '../app/coins';
import Paywall from '../app/paywall';

type Listener = (value: unknown) => void;
const mockListeners: { updated: Listener[]; failed: Listener[] } = { updated: [], failed: [] };
const mockIap = {
  initConnection: jest.fn(async () => true),
  fetchProducts: jest.fn(),
  requestPurchase: jest.fn(),
  finishTransaction: jest.fn(async () => undefined),
  getAvailablePurchases: jest.fn(async () => [] as unknown[]),
  restorePurchases: jest.fn(async () => undefined),
  purchaseUpdatedListener: jest.fn((listener: Listener) => {
    mockListeners.updated.push(listener);
    return {
      remove: () => mockListeners.updated.splice(mockListeners.updated.indexOf(listener), 1),
    };
  }),
  purchaseErrorListener: jest.fn((listener: Listener) => {
    mockListeners.failed.push(listener);
    return { remove: () => mockListeners.failed.splice(mockListeners.failed.indexOf(listener), 1) };
  }),
};
jest.mock('expo-iap', () => mockIap);

const mockApi = { get: jest.fn(), post: jest.fn(), newIdempotencyKey: jest.fn(() => 'key-1') };
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));

const offer = (sku: string, kind: Offer['kind'], coins: number | null = null): Offer => ({
  id: `id-${sku}`,
  sku,
  platform: 'ios',
  kind,
  plan_key: kind === 'consumable' ? null : 'premium',
  period: kind === 'auto_renewable' ? 'P1M' : null,
  title: sku,
  description: null,
  coins,
});
const MONTHLY = offer('premium_monthly', 'auto_renewable');
const COINS = offer('coins_550', 'consumable', 550);
const purchase = (productId: string, token = `token-${productId}`, state = 'purchased') => ({
  id: `t-${productId}`,
  productId,
  purchaseToken: token,
  purchaseState: state,
});
const verified = (kind: string) => ({
  purchase: { id: 'p1', product_sku: 'x', kind, status: 'active', coins: null },
  entitlements: { plan: 'premium' },
});
/** The store answers a purchase request with this purchase, as the native module does. */
function storeAnswers(value: ReturnType<typeof purchase>) {
  mockIap.requestPurchase.mockImplementation(async () => {
    for (const listener of [...mockListeners.updated]) listener(value);
    return null;
  });
}
function storeFails(code: string) {
  mockIap.requestPurchase.mockImplementation(async () => {
    for (const listener of [...mockListeners.failed]) listener({ code, message: code });
    return null;
  });
}
const setOs = (os: 'ios' | 'android') => Object.defineProperty(Platform, 'OS', { get: () => os });

beforeEach(async () => {
  jest.clearAllMocks();
  mockApi.get.mockReset();
  mockApi.post.mockReset();
  mockListeners.updated.length = 0;
  mockListeners.failed.length = 0;
  resetStoreConnection();
  // Return values set by one test must not leak into the next.
  mockIap.getAvailablePurchases.mockResolvedValue([]);
  mockIap.fetchProducts.mockResolvedValue([]);
  mockIap.requestPurchase.mockResolvedValue(null);
  setOs('ios');
  delete process.env.EXPO_PUBLIC_PURCHASES;
  await i18n.changeLanguage('en');
});

describe('store purchases', () => {
  it('reads store prices and Play offer tokens, leaving out what the store does not know', async () => {
    setOs('android');
    mockIap.fetchProducts.mockImplementation(async ({ type }: { type: string }) =>
      type === 'subs'
        ? [
            {
              id: 'premium_monthly',
              displayPrice: 'R$ 24,90',
              subscriptionOffers: [{ offerTokenAndroid: 'offer-1' }],
            },
          ]
        : [],
    );
    const products = await loadStoreProducts([MONTHLY, COINS]);
    expect(products).toEqual({
      premium_monthly: { sku: 'premium_monthly', displayPrice: 'R$ 24,90', offerToken: 'offer-1' },
    });
    expect(mockIap.fetchProducts).toHaveBeenCalledWith({ skus: ['premium_monthly'], type: 'subs' });
    expect(mockIap.fetchProducts).toHaveBeenCalledWith({ skus: ['coins_550'], type: 'in-app' });
  });

  it('buys a Play subscription with its offer token, verifies it, then acknowledges it', async () => {
    setOs('android');
    storeAnswers(purchase('premium_monthly'));
    mockApi.post.mockResolvedValue(verified('subscription_purchase'));
    const out = await buyWithStore(
      mockApi as never,
      MONTHLY,
      { sku: 'premium_monthly', displayPrice: '$4.99', offerToken: 'offer-1' },
      'key-1',
    );
    expect(out.entitlements).toEqual({ plan: 'premium' });
    expect(mockIap.requestPurchase).toHaveBeenCalledWith({
      type: 'subs',
      request: {
        apple: { sku: 'premium_monthly' },
        google: {
          skus: ['premium_monthly'],
          subscriptionOffers: [{ sku: 'premium_monthly', offerToken: 'offer-1' }],
        },
      },
    });
    expect(mockApi.post).toHaveBeenCalledWith('/v1/billing/purchases/verify', {
      body: {
        provider: 'google',
        product_sku: 'premium_monthly',
        purchase_token: 'token-premium_monthly',
        package_name: 'com.edumes.travelbuddy',
      },
      idempotencyKey: 'key-1',
    });
    expect(mockIap.finishTransaction).toHaveBeenCalledWith({
      purchase: expect.objectContaining({ productId: 'premium_monthly' }),
      isConsumable: false,
    });
    // The listeners are gone once the purchase is answered.
    expect(mockListeners.updated).toHaveLength(0);
  });

  it('sends Apple the signed transaction and consumes coin packs so they can be bought again', async () => {
    storeAnswers(purchase('coins_550', 'eyJhbGciOiJFUzI1NiJ9.jws'));
    mockApi.post.mockResolvedValue(verified('consumable'));
    await buyWithStore(
      mockApi as never,
      COINS,
      { sku: 'coins_550', displayPrice: '$4.99', offerToken: null },
      'key-1',
    );
    expect(mockApi.post.mock.calls[0][1].body).toEqual({
      provider: 'apple',
      signed_transaction: 'eyJhbGciOiJFUzI1NiJ9.jws',
    });
    expect(mockIap.finishTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ isConsumable: true }),
    );
  });

  it('keeps an unverified purchase with the store, and explains cancels and pending payments', async () => {
    const product = { sku: 'coins_550', displayPrice: '$4.99', offerToken: null };
    storeAnswers(purchase('coins_550'));
    mockApi.post.mockRejectedValue(new Error('offline'));
    await expect(buyWithStore(mockApi as never, COINS, product, 'k')).rejects.toThrow('offline');
    expect(mockIap.finishTransaction).not.toHaveBeenCalled();

    storeFails('user-cancelled');
    await expect(buyWithStore(mockApi as never, COINS, product, 'k')).rejects.toEqual(
      new StorePurchaseError('cancelled'),
    );
    storeAnswers(purchase('coins_550', 'token', 'pending'));
    await expect(buyWithStore(mockApi as never, COINS, product, 'k')).rejects.toEqual(
      new StorePurchaseError('pending'),
    );
    expect(mockApi.post).toHaveBeenCalledTimes(1); // only the first, verified attempt
  });

  it('finishes a purchase that belongs to another account and says so', async () => {
    storeAnswers(purchase('premium_monthly'));
    mockApi.post.mockRejectedValue(
      Object.assign(new Error('linked'), { code: 'purchase_already_linked' }),
    );
    await expect(
      buyWithStore(
        mockApi as never,
        MONTHLY,
        { sku: 'premium_monthly', displayPrice: '$4.99', offerToken: null },
        'k',
      ),
    ).rejects.toEqual(new StorePurchaseError('linked'));
    expect(mockIap.finishTransaction).toHaveBeenCalledTimes(1);
  });

  it('settles what the store still holds on start, skipping pending payments', async () => {
    mockIap.getAvailablePurchases.mockResolvedValue([
      purchase('coins_550'),
      purchase('premium_monthly', 'pending-token', 'pending'),
    ]);
    mockApi.post.mockResolvedValue(verified('consumable'));
    expect(await settlePending(mockApi as never)).toBe(1);
    expect(mockApi.post).toHaveBeenCalledTimes(1);
    expect(mockIap.finishTransaction).toHaveBeenCalledTimes(1);
  });

  it('restores owned store purchases, or reports that there is nothing', async () => {
    expect(await restoreWithStore(mockApi as never, 'key-r')).toBeNull();
    expect(mockApi.post).not.toHaveBeenCalled();
    mockIap.getAvailablePurchases.mockResolvedValue([purchase('premium_monthly', 'jws-1')]);
    mockApi.post.mockResolvedValue({ plan: 'premium' });
    expect(await restoreWithStore(mockApi as never, 'key-r')).toEqual({ plan: 'premium' });
    expect(mockApi.post).toHaveBeenCalledWith('/v1/billing/purchases/restore', {
      body: { provider: 'apple', signed_transactions: ['jws-1'] },
      idempotencyKey: 'key-r',
    });
  });
});

async function renderScreen(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

describe('paywall in a store build', () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_PURCHASES = 'store';
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/billing/products') return { data: [MONTHLY] };
      if (path === '/v1/billing/entitlements') {
        return {
          plan: 'free',
          status: 'none',
          quotas: {},
          features: {},
          active_subscription: null,
        };
      }
      if (path === '/v1/client-config') return { legal: {} };
      throw new Error(path);
    });
    mockIap.fetchProducts.mockImplementation(async ({ type }: { type: string }) =>
      type === 'subs'
        ? [{ id: 'premium_monthly', displayPrice: '$4.99', subscriptionOffers: [] }]
        : [],
    );
  });

  it('shows the store price and buys through the store', async () => {
    storeAnswers(purchase('premium_monthly'));
    mockApi.post.mockResolvedValue(verified('subscription_purchase'));
    await renderScreen(<Paywall />);
    expect(await screen.findByTestId('paywall-price-premium_monthly')).toHaveTextContent('$4.99');
    expect(screen.queryByTestId('paywall-soon')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('paywall-buy')).not.toBeDisabled());
    await fireEvent.press(screen.getByTestId('paywall-buy'));
    expect(await screen.findByTestId('paywall-success')).toBeTruthy();
    expect(mockApi.post).toHaveBeenCalledWith(
      '/v1/billing/purchases/verify',
      expect.objectContaining({ body: expect.objectContaining({ provider: 'apple' }) }),
    );
  });

  it('says nothing when the store sheet is closed, and explains a pending payment', async () => {
    storeFails('user-cancelled');
    await renderScreen(<Paywall />);
    await waitFor(() => expect(screen.getByTestId('paywall-buy')).not.toBeDisabled());
    await fireEvent.press(screen.getByTestId('paywall-buy'));
    await waitFor(() => expect(mockIap.requestPurchase).toHaveBeenCalled());
    expect(screen.queryByTestId('paywall-failed')).toBeNull();
    storeAnswers(purchase('premium_monthly', 'token', 'pending'));
    await fireEvent.press(screen.getByTestId('paywall-buy'));
    expect(await screen.findByTestId('paywall-failed')).toHaveTextContent(
      'Your payment is pending. Premium starts as soon as the store confirms it.',
    );
  });

  it("can't buy an offer the store doesn't have yet, and says so", async () => {
    mockIap.fetchProducts.mockResolvedValue([]);
    await renderScreen(<Paywall />);
    expect(await screen.findByTestId('paywall-store-missing')).toHaveTextContent(
      "This plan can't be bought in the store right now. Please try again later.",
    );
    expect(screen.getByTestId('paywall-buy')).toBeDisabled();
  });

  it('restores through the store and says when there is nothing to restore', async () => {
    await renderScreen(<Paywall />);
    await fireEvent.press(await screen.findByTestId('paywall-restore'));
    expect(await screen.findByTestId('paywall-nothing-restored')).toHaveTextContent(
      'No purchases to restore were found for this store account.',
    );
    expect(mockIap.restorePurchases).toHaveBeenCalled();
  });
});

describe('coins in a store build', () => {
  it('labels each pack with its store price and buys it through the store', async () => {
    process.env.EXPO_PUBLIC_PURCHASES = 'store';
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/wallet') return { balance: 0, prices: {} };
      if (path === '/v1/billing/products') return { data: [COINS] };
      if (path === '/v1/wallet/entries') return { data: [], page: { has_more: false } };
      throw new Error(path);
    });
    mockIap.fetchProducts.mockImplementation(async ({ type }: { type: string }) =>
      type === 'in-app' ? [{ id: 'coins_550', displayPrice: 'R$ 27,90' }] : [],
    );
    storeAnswers(purchase('coins_550'));
    mockApi.post.mockResolvedValue({
      ...verified('consumable'),
      purchase: { ...verified('consumable').purchase, coins: 550 },
    });
    await renderScreen(<Coins />);
    const button = await screen.findByTestId('coins-buy-coins_550');
    await waitFor(() => expect(button).toHaveTextContent('Buy for R$ 27,90'));
    await fireEvent.press(button);
    expect(await screen.findByTestId('coins-bought')).toHaveTextContent(
      '550 coins added to your balance.',
    );
    expect(mockIap.finishTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ isConsumable: true }),
    );
  });
});
