import { ApiProblem, type ApiClient, type CursorPage } from '@/api';
import type { Group } from '@/features/groups/api';

/** Contract `CoinPrices` (ADR-0042): what things cost in coins; staff change them. */
export interface CoinPrices {
  group_create: number;
  extra_group: number;
  max_owned_groups: number;
  capacity_step: number;
  capacity_step_coins: number;
  max_capacity: number;
  reward_max: number;
  reward_daily_max: number;
  prize_min: number;
  prize_max: number;
}

/** Contract `Wallet`: the balance is below zero only after a refunded pack whose coins were spent. */
export interface Wallet {
  balance: number;
  prices: CoinPrices;
}

export type CoinEntryKind =
  | 'purchase'
  | 'purchase_reversal'
  | 'reward_sent'
  | 'reward_received'
  | 'prize_hold'
  | 'prize_payout'
  | 'prize_refund'
  | 'group_create'
  | 'group_capacity'
  | 'staff_adjustment';

/** Contract `CoinEntry`: one line of the coin history (`coins` is signed). */
export interface CoinEntry {
  id: string;
  kind: CoinEntryKind;
  coins: number;
  balance_after: number;
  group: { id: string; name: string } | null;
  counterparty: { id: string; handle: string; display_name: string } | null;
  challenge_id: string | null;
  note: string | null;
  created_at: string;
}

/** Contract `GroupCreationCost`: send `coins` back as `coin_cost`. */
export interface GroupCreationCost {
  coins: number;
  /** Past the groups my plan includes. */
  extra_group: boolean;
  /** False past the most groups anyone may own. */
  allowed: boolean;
  balance: number;
  owned: number;
  included: number;
}

/** Contract `CoinReward`. */
export interface CoinReward {
  transfer_id: string;
  recipient_id: string;
  coins: number;
  /** My balance after sending. */
  balance: number;
}

export const walletKeys = {
  wallet: ['wallet'] as const,
  entries: ['wallet', 'entries'] as const,
  creationCost: ['wallet', 'creation-cost'] as const,
};

/** Seats every group has without buying more (contract `Group.capacity_limit` default). */
export const FREE_CAPACITY = 50;

export function fetchWallet(client: ApiClient): Promise<Wallet> {
  return client.get<Wallet>('/v1/wallet');
}

export function listCoinEntries(
  client: ApiClient,
  cursor?: string,
  limit = 30,
): Promise<CursorPage<CoinEntry>> {
  return client.get<CursorPage<CoinEntry>>('/v1/wallet/entries', {
    query: { cursor, limit },
  });
}

export function fetchCreationCost(client: ApiClient): Promise<GroupCreationCost> {
  return client.get<GroupCreationCost>('/v1/groups/creation-cost');
}

/** `POST /v1/groups/{id}/capacity`: unlock seats above the group's limit with my coins and set
 * the capacity. `coinCost` is the price shown (`409 coin_price_changed` otherwise). */
export function buyCapacity(
  client: ApiClient,
  groupId: string,
  idempotencyKey: string,
  memberCapacity: number,
  coinCost: number,
): Promise<Group> {
  return client.post<Group>(`/v1/groups/${groupId}/capacity`, {
    idempotencyKey,
    body: { member_capacity: memberCapacity, coin_cost: coinCost },
  });
}

/** `POST /v1/groups/{id}/coin-rewards` (`coins.reward`): send some of my coins to a member. */
export function rewardMember(
  client: ApiClient,
  groupId: string,
  idempotencyKey: string,
  reward: { recipientId: string; coins: number; note?: string },
): Promise<CoinReward> {
  const note = reward.note?.trim();
  return client.post<CoinReward>(`/v1/groups/${groupId}/coin-rewards`, {
    idempotencyKey,
    body: { recipient_id: reward.recipientId, coins: reward.coins, ...(note ? { note } : {}) },
  });
}

/**
 * What raising a group to `wanted` seats costs: seats above `limit` (the seats already unlocked)
 * are bought in whole steps of `capacity_step` for `capacity_step_coins` each. Nothing to pay when
 * `wanted` fits; null above `max_capacity`. Mirrors the server's `capacity_cost`.
 */
export function capacityCost(
  prices: Pick<CoinPrices, 'capacity_step' | 'capacity_step_coins' | 'max_capacity'>,
  limit: number,
  wanted: number,
): { coins: number; newLimit: number } | null {
  if (wanted <= limit) return { coins: 0, newLimit: limit };
  if (wanted > prices.max_capacity || prices.capacity_step <= 0) return null;
  const steps = Math.ceil((wanted - limit) / prices.capacity_step);
  return {
    coins: steps * prices.capacity_step_coins,
    newLimit: Math.min(limit + steps * prices.capacity_step, prices.max_capacity),
  };
}

/** A number the server put on a problem (`balance`, `required`, `coins`), if it did. */
export function problemNumber(error: unknown, member: string): number | null {
  if (!(error instanceof ApiProblem)) return null;
  const value = error.extensions[member];
  return typeof value === 'number' ? value : null;
}

export function isInsufficientCoins(error: unknown): error is ApiProblem {
  return error instanceof ApiProblem && error.code === 'insufficient_coins';
}

export function isCoinPriceChanged(error: unknown): error is ApiProblem {
  return error instanceof ApiProblem && error.code === 'coin_price_changed';
}

/** A coin amount in the reader's locale ("1,250", "1.250"); `signed` adds "+" to gains. */
export function formatCoins(coins: number, locale: string, signed = false): string {
  let text: string;
  try {
    text = new Intl.NumberFormat(locale).format(Math.abs(coins));
  } catch {
    text = String(Math.abs(coins));
  }
  if (coins < 0) return `−${text}`;
  return signed && coins > 0 ? `+${text}` : text;
}
