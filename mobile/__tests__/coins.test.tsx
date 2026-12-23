// req: COIN-001, COIN-002, COIN-003
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem, type ProblemDocument } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Challenge } from '@/features/challenges/api';
import type { Group, GroupMember } from '@/features/groups/api';
import { notificationRoute } from '@/features/push/push';
import { capacityCost, formatCoins, type CoinEntry, type Wallet } from '@/features/wallet/api';
import { i18n } from '@/i18n';

import Profile from '../app/(tabs)/profile';
import ChallengeScreen from '../app/challenges/[id]';
import NewChallenge from '../app/challenges/new';
import Coins from '../app/coins';
import EditGroup from '../app/groups/edit';
import ManageGroup from '../app/groups/manage';
import NewGroup from '../app/groups/new';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));

async function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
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

const problem = (code: string, status: number, extra: Partial<ProblemDocument> = {}) =>
  new ApiProblem({ type: 'x', title: 'Problem', status, code, ...extra }, 'r');
const page = <T,>(data: T[], hasMore = false) => ({
  data,
  page: { next_cursor: hasMore ? 'next' : null, has_more: hasMore },
});
const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});
const ana = person('u1', 'Ana');
const bo = person('u2', 'Bo');

const PRICES: Wallet['prices'] = {
  group_create: 100,
  extra_group: 200,
  max_owned_groups: 20,
  capacity_step: 25,
  capacity_step_coins: 150,
  max_capacity: 200,
  reward_max: 500,
  reward_daily_max: 2000,
  prize_min: 10,
  prize_max: 5000,
};
const wallet = (balance: number): Wallet => ({ balance, prices: PRICES });

const me = {
  account: {
    id: 'u1',
    email: 'ana@example.com',
    email_verified: true,
    status: 'active',
    primary_locale: 'en',
    deletion_scheduled_for: null,
    restrictions: [],
  },
  profile: {
    id: 'u1',
    handle: 'ana',
    display_name: 'Ana',
    bio: null,
    account_visibility: 'public',
  },
  preferences: { ui_locale: 'en', time_zone: 'UTC' },
  privacy: { discovery_enabled: false, search_engine_indexing: false },
  roles: [],
  onboarding_completed: true,
  entitlements: { plan: 'premium', features: { 'groups.create': true } },
} as unknown as Me;

const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};

function group(overrides: Partial<Group> = {}, permissions: string[] = []): Group {
  return {
    id: 'g1',
    name: 'Lisbon crawl',
    description: null,
    cover: null,
    primary_destination: lisbon as Group['primary_destination'],
    start_date: null,
    end_date: null,
    member_capacity: 40,
    capacity_limit: 50,
    member_count: 3,
    interests: [],
    trip_id: null,
    visibility: 'private',
    join_policy: 'invite_only',
    owner: ana,
    status: 'active',
    conversation_id: 'c-group',
    premium_features_active: true,
    my_membership: { role: 'owner', status: 'active', permissions, restricted_until: null },
    version: 4,
    ...overrides,
  };
}

function serve(routes: Record<string, unknown>) {
  mockApi.get.mockImplementation((path: string) => {
    if (!(path in routes)) return Promise.reject(problem('not_found', 404));
    const value = routes[path];
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  });
}

/** Lets refetches started by a mutation (balance, lists) finish inside act before the test ends. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

let buttons: AlertButton[] = [];
const press = (label: string) =>
  act(async () => {
    buttons.find((button) => button.text === label)?.onPress?.();
  });

beforeEach(async () => {
  for (const fn of [
    mockApi.get,
    mockApi.post,
    mockApi.patch,
    mockRouter.push,
    mockRouter.back,
    mockRouter.replace,
  ]) {
    fn.mockReset();
  }
  buttons = [];
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, given) => {
    buttons = given ?? [];
  });
  mockParams = {};
  delete process.env.EXPO_PUBLIC_PURCHASES;
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

afterEach(() => jest.restoreAllMocks());

describe('capacityCost', () => {
  it('is free up to the seats already unlocked', () => {
    expect(capacityCost(PRICES, 50, 40)).toEqual({ coins: 0, newLimit: 50 });
    expect(capacityCost(PRICES, 50, 50)).toEqual({ coins: 0, newLimit: 50 });
  });

  it('charges whole steps above the limit', () => {
    expect(capacityCost(PRICES, 50, 51)).toEqual({ coins: 150, newLimit: 75 });
    expect(capacityCost(PRICES, 50, 75)).toEqual({ coins: 150, newLimit: 75 });
    expect(capacityCost(PRICES, 50, 76)).toEqual({ coins: 300, newLimit: 100 });
    expect(capacityCost(PRICES, 75, 100)).toEqual({ coins: 150, newLimit: 100 });
  });

  it('never unlocks past the maximum and refuses more', () => {
    const odd = { ...PRICES, capacity_step: 40, max_capacity: 120 };
    expect(capacityCost(odd, 50, 120)).toEqual({ coins: 300, newLimit: 120 });
    expect(capacityCost(PRICES, 50, 201)).toBeNull();
  });

  it('formats signed amounts', () => {
    expect(formatCoins(1250, 'en')).toBe('1,250');
    expect(formatCoins(-20, 'en')).toBe('−20');
    expect(formatCoins(30, 'en', true)).toBe('+30');
  });
});

const PACKS = [
  {
    id: 'p2',
    sku: 'com.travelbuddy.coins.1200',
    platform: 'ios',
    kind: 'consumable',
    plan_key: null,
    period: null,
    title: 'Big pack',
    description: null,
    coins: 1200,
  },
  {
    id: 'p1',
    sku: 'com.travelbuddy.coins.500',
    platform: 'ios',
    kind: 'consumable',
    plan_key: null,
    period: null,
    title: 'Starter pack',
    description: 'For a first group',
    coins: 500,
  },
  {
    id: 'p0',
    sku: 'com.travelbuddy.premium.monthly',
    platform: 'ios',
    kind: 'auto_renewable',
    plan_key: 'premium',
    period: 'P1M',
    title: 'Premium monthly',
    description: null,
  },
];

function entry(overrides: Partial<CoinEntry>): CoinEntry {
  return {
    id: 'e1',
    kind: 'purchase',
    coins: 500,
    balance_after: 500,
    group: null,
    counterparty: null,
    challenge_id: null,
    note: null,
    created_at: '2026-12-20T10:00:00Z',
    ...overrides,
  };
}

describe('coins screen', () => {
  it('shows the balance, the packs (no buy button in release builds) and the history', async () => {
    serve({
      '/v1/wallet': wallet(450),
      '/v1/billing/products': { data: PACKS },
      '/v1/wallet/entries': page([
        entry({
          id: 'e2',
          kind: 'reward_received',
          coins: 50,
          group: { id: 'g1', name: 'Lisbon crawl' },
          counterparty: { id: 'u2', handle: 'bo', display_name: 'Bo' },
          note: 'Thanks for the map',
        }),
        entry({
          id: 'e3',
          kind: 'group_capacity',
          coins: -250,
          group: { id: 'g1', name: 'Lisbon crawl' },
          note: '50→100',
        }),
        entry({
          id: 'e1',
          kind: 'group_create',
          coins: -100,
          group: { id: 'g1', name: 'Lisbon crawl' },
        }),
      ]),
    });
    await renderUi(<Coins />);
    expect(await screen.findByTestId('coins-balance')).toHaveTextContent('450');
    expect(await screen.findByTestId('coins-pack-com.travelbuddy.coins.500')).toHaveTextContent(
      /Starter pack.*500 coins/,
    );
    expect(screen.getByTestId('coins-pack-com.travelbuddy.coins.1200')).toBeTruthy();
    expect(screen.queryByTestId('coins-pack-com.travelbuddy.premium.monthly')).toBeNull();
    expect(screen.queryByTestId('coins-buy-com.travelbuddy.coins.500')).toBeNull();
    expect(screen.getByTestId('coins-soon')).toBeTruthy();
    expect(await screen.findByTestId('coins-entry-e2')).toHaveTextContent(
      /Reward received.*\+50.*From Bo · Lisbon crawl.*Thanks for the map/,
    );
    expect(screen.getByTestId('coins-entry-e3')).toHaveTextContent(
      /Extra seats.*−250.*Lisbon crawl · seats 50 → 100/,
    );
    expect(screen.getByTestId('coins-entry-e3')).not.toHaveTextContent(/“/);
    expect(screen.getByTestId('coins-entry-amount-e1')).toHaveTextContent('−100');
    expect(screen.getByTestId('coins-entry-e1')).toHaveTextContent(/New group/);
    expect(mockApi.get).toHaveBeenCalledWith('/v1/billing/products', {
      query: { platform: 'ios' },
    });
  });

  it('shows a negative balance and an empty history', async () => {
    serve({
      '/v1/wallet': wallet(-20),
      '/v1/billing/products': { data: [] },
      '/v1/wallet/entries': page([]),
    });
    await renderUi(<Coins />);
    expect(await screen.findByTestId('coins-balance')).toHaveTextContent('−20');
    expect(screen.getByTestId('coins-negative')).toBeTruthy();
    expect(await screen.findByTestId('coins-empty')).toBeTruthy();
    expect(screen.queryByTestId('coins-soon')).toBeNull();
  });

  it('buys a pack through the test store in development builds', async () => {
    process.env.EXPO_PUBLIC_PURCHASES = 'test';
    serve({
      '/v1/wallet': wallet(0),
      '/v1/billing/products': { data: PACKS },
      '/v1/wallet/entries': page([]),
    });
    mockApi.post.mockResolvedValue({
      purchase: {
        id: 'pu1',
        product_sku: 'com.travelbuddy.coins.500',
        kind: 'consumable',
        status: 'verified',
        coins: 500,
      },
      entitlements: { plan: 'free' },
    });
    await renderUi(<Coins />);
    await fireEvent.press(await screen.findByTestId('coins-buy-com.travelbuddy.coins.500'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/billing/purchases/verify', {
        body: {
          provider: 'apple',
          signed_transaction: expect.stringMatching(/^dev:com\.travelbuddy\.coins\.500:/),
        },
        idempotencyKey: 'key-1',
      }),
    );
    expect(await screen.findByTestId('coins-bought')).toHaveTextContent(
      '500 coins added to your balance.',
    );
    await settle();
  });
});

describe('creating a group with coins', () => {
  const cost = (overrides: Record<string, unknown> = {}) => ({
    coins: 100,
    extra_group: false,
    allowed: true,
    balance: 450,
    owned: 1,
    included: 10,
    ...overrides,
  });

  async function fillForm() {
    await fireEvent.changeText(screen.getByTestId('group-name'), 'Lisbon crawl');
    await fireEvent.press(await screen.findByTestId('group-destination'));
    await fireEvent.changeText(await screen.findByTestId('group-destination-input'), 'lis');
    await fireEvent.press(await screen.findByTestId('group-destination-lisbon-pt'));
    await fireEvent.changeText(screen.getByTestId('group-capacity'), '8');
  }

  it('shows the price and sends it back as coin_cost', async () => {
    serve({
      '/v1/groups/creation-cost': cost({ extra_group: true }),
      '/v1/destinations/suggest': page([{ type: 'destination', destination: lisbon }]),
    });
    mockApi.post.mockResolvedValue(group());
    await renderUi(<NewGroup />);
    expect(await screen.findByTestId('group-coin-cost')).toHaveTextContent(
      /^Creating this group costs 100 coins\. You have 450\./,
    );
    expect(screen.getByTestId('group-coin-extra')).toBeTruthy();
    await fillForm();
    await fireEvent.press(screen.getByTestId('group-create'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups', {
        idempotencyKey: 'key-1',
        body: {
          name: 'Lisbon crawl',
          primary_destination_id: 'd-lisbon',
          member_capacity: 8,
          coin_cost: 100,
        },
      }),
    );
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/groups/[id]',
      params: { id: 'g1' },
    });
    await settle();
  });

  it('offers coins when the balance is short', async () => {
    serve({
      '/v1/groups/creation-cost': cost({ balance: 40 }),
      '/v1/destinations/suggest': page([{ type: 'destination', destination: lisbon }]),
    });
    mockApi.post.mockRejectedValue(
      problem('insufficient_coins', 402, { balance: 40, required: 100 }),
    );
    await renderUi(<NewGroup />);
    await screen.findByTestId('group-coin-cost');
    await fillForm();
    await fireEvent.press(screen.getByTestId('group-create'));
    expect(await screen.findByTestId('group-coins-short')).toHaveTextContent(
      /^Not enough coins: this needs 100 and you have 40\./,
    );
    await fireEvent.press(screen.getByTestId('group-coins-short-get-coins'));
    expect(mockRouter.push).toHaveBeenCalledWith('/coins');
  });

  it('shows a changed price and sends the new one next time', async () => {
    let price = 100;
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/groups/creation-cost') return cost({ coins: price });
      if (path === '/v1/destinations/suggest')
        return page([{ type: 'destination', destination: lisbon }]);
      throw problem('not_found', 404);
    });
    mockApi.post
      .mockImplementationOnce(async () => {
        price = 150;
        throw problem('coin_price_changed', 409, { coins: 150 });
      })
      .mockResolvedValueOnce(group());
    await renderUi(<NewGroup />);
    await screen.findByTestId('group-coin-cost');
    await fillForm();
    await fireEvent.press(screen.getByTestId('group-create'));
    expect(await screen.findByTestId('group-coin-price-changed')).toHaveTextContent(
      'The price changed to 150 coins. Check it and create the group again.',
    );
    await waitFor(() =>
      expect(screen.getByTestId('group-coin-cost')).toHaveTextContent(/costs 150 coins/),
    );
    await waitFor(() => expect(screen.getByTestId('group-create')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('group-create'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledTimes(2));
    expect(mockApi.post.mock.calls[1]?.[1].body.coin_cost).toBe(150);
    await settle();
  });

  it('asks free travellers for Premium before showing the form', async () => {
    useSessionStore.getState().setSignedIn({
      ...me,
      entitlements: { plan: 'free', features: { 'groups.create': false } },
    } as unknown as Me);
    await renderUi(<NewGroup />);
    expect(screen.getByTestId('group-create-gate')).toHaveTextContent(
      'Creating groups is part of Premium. Joining is always free.',
    );
    expect(screen.queryByTestId('group-name')).toBeNull();
    await fireEvent.press(screen.getByTestId('group-create-see-premium'));
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/paywall',
      params: { reason: 'groups.create' },
    });
    expect(mockApi.get).not.toHaveBeenCalledWith('/v1/groups/creation-cost', expect.anything());
  });

  it('asks signed-out visitors to sign in', async () => {
    useSessionStore.getState().setSignedOut();
    await renderUi(<NewGroup />);
    expect(screen.getByTestId('group-create-gate')).toHaveTextContent(/^Sign in to create a group/);
    await fireEvent.press(screen.getByTestId('group-create-sign-in'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('says when no more groups are allowed', async () => {
    serve({ '/v1/groups/creation-cost': cost({ allowed: false }) });
    await renderUi(<NewGroup />);
    expect(await screen.findByTestId('group-coin-not-allowed')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('group-name'), 'Lisbon crawl');
    expect(screen.getByTestId('group-create')).toBeDisabled();
  });
});

describe('extra seats', () => {
  it('buys seats above the limit, then saves the other changes', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1': group({}, ['group.edit']),
      '/v1/trips': page([]),
      '/v1/wallet': wallet(450),
    });
    mockApi.post.mockResolvedValue(
      group({ member_capacity: 80, capacity_limit: 100, version: 5 }, ['group.edit']),
    );
    mockApi.patch.mockResolvedValue(group({ name: 'Lisbon crew', version: 6 }, ['group.edit']));
    await renderUi(<EditGroup />);
    await fireEvent.changeText(await screen.findByTestId('group-name'), 'Lisbon crew');
    expect(screen.getByText('Maximum members (2–200)')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId('group-capacity'), '80');
    expect(await screen.findByTestId('group-buy-seats')).toHaveTextContent(
      /More than 50 members costs 300 coins.*Unlocks up to 100 seats/,
    );
    await fireEvent.press(screen.getByTestId('group-save'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/capacity', {
        idempotencyKey: 'key-1',
        body: { member_capacity: 80, coin_cost: 300 },
      }),
    );
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/groups/g1', {
        body: { name: 'Lisbon crew' },
        ifMatchVersion: 5,
      }),
    );
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    await settle();
  });

  it('changes the capacity within the limit for free', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1': group({}, ['group.edit']),
      '/v1/trips': page([]),
      '/v1/wallet': wallet(450),
    });
    mockApi.patch.mockResolvedValue(group({ member_capacity: 50, version: 5 }, ['group.edit']));
    await renderUi(<EditGroup />);
    await fireEvent.changeText(await screen.findByTestId('group-capacity'), '50');
    expect(screen.queryByTestId('group-buy-seats')).toBeNull();
    await fireEvent.press(screen.getByTestId('group-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/groups/g1', {
        body: { member_capacity: 50 },
        ifMatchVersion: 4,
      }),
    );
    expect(mockApi.post).not.toHaveBeenCalled();
    await settle();
  });
});

describe('rewarding members', () => {
  const member = (user: typeof ana, role: GroupMember['role']): GroupMember => ({
    group_id: 'g1',
    user,
    role,
    status: 'active',
    joined_at: '2026-10-01T10:00:00Z',
    restricted_until: null,
  });

  function serveManage(permissions: string[]) {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1': group({}, permissions),
      '/v1/groups/g1/members': page([member(ana, 'owner'), member(bo, 'member')]),
      '/v1/wallet': wallet(450),
    });
  }

  it('sends coins with a note after confirming', async () => {
    serveManage(['coins.reward']);
    mockApi.post.mockResolvedValue({
      transfer_id: 't1',
      recipient_id: 'u2',
      coins: 20,
      balance: 430,
    });
    await renderUi(<ManageGroup />);
    expect(await screen.findByTestId('member-reward-u2')).toBeTruthy();
    expect(screen.queryByTestId('member-reward-u1')).toBeNull(); // not to myself
    await fireEvent.press(screen.getByTestId('member-reward-u2'));
    expect(screen.getByTestId('reward-send')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('reward-amount'), '20');
    await fireEvent.changeText(screen.getByTestId('reward-note'), 'Thanks for the map');
    await fireEvent.press(screen.getByTestId('reward-send'));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Send 20 coins to Bo?',
      expect.any(String),
      expect.any(Array),
    );
    await press('Send');
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/coin-rewards', {
        idempotencyKey: 'key-1',
        body: { recipient_id: 'u2', coins: 20, note: 'Thanks for the map' },
      }),
    );
    expect(await screen.findByTestId('reward-sent')).toHaveTextContent('Sent 20 coins to Bo.');
    expect(screen.queryByTestId('reward-amount')).toBeNull();
    await settle();
  });

  it('refuses amounts above the limit and explains the daily cap', async () => {
    serveManage(['coins.reward']);
    mockApi.post.mockRejectedValue(problem('rate_limited', 429));
    await renderUi(<ManageGroup />);
    await fireEvent.press(await screen.findByTestId('member-reward-u2'));
    await waitFor(() =>
      expect(screen.getByTestId('reward-amount')).toHaveProp(
        'accessibilityHint',
        expect.stringMatching(/Up to 500 at a time/),
      ),
    );
    await fireEvent.changeText(screen.getByTestId('reward-amount'), '501');
    expect(screen.getByTestId('reward-send')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('reward-amount'), '5');
    await fireEvent.press(screen.getByTestId('reward-send'));
    await press('Send');
    expect(await screen.findByTestId('reward-error')).toHaveTextContent(
      "You've sent as many coins as you can today. Try again tomorrow.",
    );
  });

  it('offers coins when the balance is short', async () => {
    serveManage(['coins.reward']);
    mockApi.post.mockRejectedValue(problem('insufficient_coins', 402, { balance: 3, required: 5 }));
    await renderUi(<ManageGroup />);
    await fireEvent.press(await screen.findByTestId('member-reward-u2'));
    await fireEvent.changeText(screen.getByTestId('reward-amount'), '5');
    await fireEvent.press(screen.getByTestId('reward-send'));
    await press('Send');
    expect(await screen.findByTestId('reward-coins-short')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reward-coins-short-get-coins'));
    expect(mockRouter.push).toHaveBeenCalledWith('/coins');
  });

  it('is not offered without the permission', async () => {
    serveManage([]);
    await renderUi(<ManageGroup />);
    await screen.findByText('Bo');
    expect(screen.queryByTestId('member-reward-u2')).toBeNull();
  });
});

function game(overrides: Partial<Challenge> = {}): Challenge {
  return {
    id: 'c1',
    group_id: 'g1',
    kind: 'riddle',
    title: 'Which river?',
    description: 'Lisbon sits on the mouth of which river?',
    content: null,
    media: null,
    solving_mode: 'individual',
    validation_method: 'exact',
    max_attempts: 3,
    attempt_cooldown_seconds: 0,
    winner_policy: 'first_correct',
    max_winners: 1,
    prize_description: null,
    coin_prize: null,
    rewards: [],
    participation_rules: null,
    starts_at: '2026-11-10T10:00:00Z',
    ends_at: '2026-11-11T10:00:00Z',
    status: 'active',
    published_at: '2026-11-10T09:00:00Z',
    results_published_at: null,
    rules_version: 1,
    hints: [],
    my_participation: null,
    ...overrides,
  };
}

describe('coin prizes for games', () => {
  it('sends a coin prize with a new game', async () => {
    mockParams = { groupId: 'g1' };
    serve({ '/v1/wallet': wallet(450) });
    mockApi.post.mockResolvedValue({ ...game({ status: 'draft' }), version: 1 });
    await renderUi(<NewChallenge />);
    await fireEvent.changeText(screen.getByTestId('new-challenge-title'), 'Which river?');
    await fireEvent.changeText(
      screen.getByTestId('new-challenge-riddle'),
      'Lisbon sits on the mouth of which river?',
    );
    await fireEvent.changeText(screen.getByTestId('new-challenge-answers'), 'Tagus');
    await fireEvent.changeText(screen.getByTestId('new-challenge-coin-prize'), '5');
    expect(await screen.findByTestId('new-challenge-coin-prize-invalid')).toHaveTextContent(
      'Enter a whole number from 10 to 5,000.',
    );
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('new-challenge-coin-prize'), '300');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    const [path, options] = mockApi.post.mock.calls[0];
    expect(path).toBe('/v1/groups/g1/challenges');
    expect(options.body).toMatchObject({ kind: 'riddle', coin_prize: 300 });
    await settle();
  });

  it('removes a draft coin prize only when it was changed', async () => {
    mockParams = { groupId: 'g1', edit: 'c1' };
    const draft = {
      ...game({ status: 'draft', coin_prize: 300 }),
      version: 2,
      answer_count: 1,
      all_hints: [],
      reward_details: [],
    };
    serve({ '/v1/wallet': wallet(450), '/v1/challenges/c1/manage': draft });
    mockApi.patch.mockResolvedValue(draft);
    await renderUi(<NewChallenge />);
    expect(await screen.findByTestId('new-challenge-coin-prize')).toHaveProp('value', '300');
    await fireEvent.changeText(screen.getByTestId('new-challenge-coin-prize'), '');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
    expect(mockApi.patch.mock.calls[0]?.[1].body).toMatchObject({ coin_prize: null });
    await settle();
  });

  it('shows the prize and offers coins when publishing needs more', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1': game({ status: 'draft', coin_prize: 300 }),
      '/v1/challenges/c1/manage': { ...game({ status: 'draft', coin_prize: 300 }), version: 2 },
      '/v1/groups/g1': group({}, ['challenges.manage', 'challenges.judge']),
    });
    mockApi.post.mockRejectedValueOnce(
      problem('insufficient_coins', 402, { balance: 120, required: 300 }),
    );
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-coin-prize')).toHaveTextContent(
      '300 coins for the winners',
    );
    await fireEvent.press(await screen.findByTestId('challenge-publish'));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Set aside 300 coins for the prize?',
      expect.stringMatching(/^They leave your coins when you publish/),
      expect.any(Array),
    );
    expect(mockApi.post).not.toHaveBeenCalled();
    await press('Publish challenge');
    expect(await screen.findByTestId('challenge-coins-short')).toHaveTextContent(
      /^Not enough coins: this needs 300 and you have 120\./,
    );
    await fireEvent.press(screen.getByTestId('challenge-coins-short-get-coins'));
    expect(mockRouter.push).toHaveBeenCalledWith('/coins');
  });
});

describe('judges picking the winners', () => {
  const results = (published: boolean) => ({
    challenge_id: 'c1',
    status: published ? 'completed' : 'active',
    published,
    results_published_at: published ? '2026-11-10T11:00:00Z' : null,
    participant_count: 1,
    winners: [
      {
        id: 'w1',
        rank: 1,
        status: published ? 'confirmed' : 'provisional',
        user: { id: 'u2', display_name: 'Ana' },
        team: null,
      },
    ],
  });

  it('ends a live game early after confirming and refreshes the coins', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1': game({ coin_prize: 50 }),
      '/v1/challenges/c1/results': results(false),
      '/v1/groups/g1': group({}, ['challenges.manage', 'challenges.judge']),
    });
    mockApi.post.mockResolvedValue(results(true));
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-winner-w1')).toHaveTextContent(
      '#1 Ana (provisional)',
    );
    await fireEvent.press(screen.getByTestId('challenge-publish-results'));
    expect(Alert.alert).toHaveBeenCalledWith(
      'End the game now?',
      expect.stringMatching(/coin prize goes to the winners/),
      expect.any(Array),
    );
    expect(mockApi.post).not.toHaveBeenCalled();
    await press('Publish results');
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/challenges/c1/results/publish'),
    );
    await settle();
  });

  it('keeps the results to themselves for players while the game runs', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1': game({ coin_prize: 50 }),
      '/v1/groups/g1': group({}, []),
    });
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-coin-prize')).toBeOnTheScreen();
    expect(screen.queryByTestId('challenge-publish-results')).toBeNull();
    await settle();
  });
});

describe('coins elsewhere', () => {
  it('opens the coins screen from a coins_received notification', () => {
    expect(notificationRoute('group', 'g1', 'coins_received')).toEqual({ pathname: '/coins' });
    expect(notificationRoute('group', 'g1', 'group_announcement')).toEqual({
      pathname: '/groups/[id]',
      params: { id: 'g1' },
    });
  });

  it('shows the balance on the profile menu', async () => {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/wallet' ? wallet(1250) : { count: 0 },
    );
    await renderUi(<Profile />);
    await waitFor(() =>
      expect(screen.getByTestId('profile-menu-coins')).toHaveProp(
        'accessibilityLabel',
        expect.stringMatching(/^Coins, 1,250, /),
      ),
    );
    await fireEvent.press(screen.getByTestId('profile-menu-coins'));
    expect(mockRouter.push).toHaveBeenCalledWith('/coins');
  });

  it('hides coins while the server flag is off', async () => {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/client-config' ? { feature_flags: { coins: false } } : { count: 0 },
    );
    await renderUi(<Profile />);
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/client-config', expect.anything()),
    );
    await waitFor(() => expect(screen.queryByTestId('profile-menu-coins')).toBeNull());
  });
});
