# ADR-0042: Coins, an in-app currency for group organisers

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Product owner (asked for coins, packs and their uses), backend, mobile, staff console
- **Requirements:** COIN-001..008, GRP-001, CHAL-012, CHAL-013 (amended), BILL-002, BILL-010
- **Related:** [ADR-0031](0031-payments-store-first-stripe-web-ledger.md) (where people pay), [ADR-0034](0034-chat-gifts.md) (gifts stay free; this ADR does not sell gifts), [ADR-0006](0006-central-entitlement-evaluation.md) (Premium still decides who creates groups)

## Context

The product owner asked for more power for group creators: rewarding members, choosing game winners and appointing admins. Choosing winners (`admin_selects`) and appointing admins (owner sets a member's role) already existed. Only Premium members create groups (GRP-001), which also already held.

What was new: an in-app currency that people buy and that organisers spend to reward members, put up game prizes in advance and pay group costs, including a fee per new group. The owner picked:

- four packs: 100 coins for US$0.99, 550 for $4.99, 1,200 for $9.99, and 2,500 for $19.99;
- no cash-out;
- all four uses (rewards, game prize pools, group costs, a fee per new group);
- store billing in the apps and Stripe on the web.

## Decision

### 1. Coins are consumable products in the existing billing pipeline

- A new product kind `consumable` with a `coins` amount. Packs are ordinary offers (`billing/seed/offers.json`, staff `/v1/admin/products`). The SKUs are `com.travelbuddy.coins.N` on iOS, `coins_N` on Google Play, and Stripe Prices on the web. Packs carry no entitlement keys.
- The apps buy through StoreKit / Play Billing; the website through Stripe Checkout. As with Premium, the apps show no web price or link (ADR-0031).
- Verification is unchanged, and so is the money ledger (`billing_transactions`). The `purchases` row is the receipt. Billing gets two hooks from `main` (credit and reverse), so the layer-2 billing module doesn't import the layer-3 wallet.
- A pack can be bought any number of times, so there is no duplicate-purchase refusal. Each purchase credits once: the ledger reference is the purchase id, behind a unique index.
- A refund or chargeback (Apple `REFUNDED` for a consumable, a voided Google order, a Stripe refund or a lost dispute) takes the coins back once. That may leave the balance below zero. A negative balance can't be spent and is shown as it is.

### 2. A wallet with an append-only ledger

- `coin_wallets` holds one balance per person; `coin_ledger` has one signed row per change, with the balance after it, an optional group, counterparty and note.
- Every change locks the wallet row. A transfer locks both wallets in id order.
- Idempotency comes from `(user_id, kind, reference)` being unique where a reference is set. The ledger is never edited; corrections are new rows.
- No cash-out, no transfer outside groups, no expiry. Coins have no money value outside the app.

### 3. What coins pay for (prices are runtime configuration)

Staff edit the prices in `coin_prices` through `GET/PUT /v1/admin/coin-prices` (`billing.configure`; justified, audited, optimistic `version`), like the plan limits. The defaults:

| Use | Default |
|---|---|
| New group (Premium still required) | 100 coins |
| Extra group past the plan's `groups.owned` limit (instead of the fee) | 500 coins, up to 30 owned groups |
| Seats above the first 50 | 250 coins per 50 seats, up to 200 members (ceiling 500) |
| Reward to a member | 1 to 10,000 coins; at most 50,000 sent in 24 hours |
| Game prize | 10 to 100,000 coins |

- **The client confirms the price.** The app sends back the price it showed (`coin_cost`). If staff changed it in between, the server answers `409 coin_price_changed` with the current price, and the app asks again.
- **Errors.** Too few coins → `402 insufficient_coins` with `balance` and `required`. Seats are bought with `POST /v1/groups/{id}/capacity` (idempotent); a PATCH can't raise capacity past what was unlocked.
- **Rewards.** `POST /v1/groups/{id}/coin-rewards` (idempotent) needs the group permission `coins.reward` (owners and admins). The recipient must be a member of an active group and nobody involved may have blocked the other. The recipient gets a `coins_received` notification.
- **Game prizes** (`coin_prize` on a game, set while it is a draft):
  - publishing takes the coins from the publisher into a hold (`coin_holds`);
  - publishing results splits the pool evenly between the winners (a team's share is split between its members), and the remainder goes back to the funder;
  - cancelling, or ending with no winner, returns the hold. A sweep returns holds whose game was deleted.
  - A game with a coin prize is not "badge only", so AI judgement stays `needs_review` for it (CHAL-007).

### 4. Rules for prizes (CHAL-013 amended)

CHAL-013 forbids cash, cash equivalents and transferable monetary rewards. Coins are none of those: they can't be cashed out or sold, and can only be spent on features in the app. Entry is never paid; the organiser funds the prize and players pay nothing. There is no chance element: winners come from the game's winner policy. Paid entry, raffles, random draws and wagers stay prohibited.

### 5. Flag, privacy, staff

- **Flag.** Everything is behind the `coins` flag. With it off, groups cost nothing and the old quota applies.
- **Privacy.** The personal data export includes the wallet, its history and the prizes someone funded. Deleting an account cascades the wallet; ledger rows keep their amounts with the person set to null.
- **Staff.** The console shows a user's balance and latest 50 entries (`GET /v1/admin/users/{id}/wallet`, audited). Staff can credit for support, or correct without taking a balance below zero (`POST …/wallet/adjustments`, justified, audited). The note is shown to the traveller.

## Consequences

- The stores take their commission on packs; prices per pack are set in each store with the stores' price tiers.
- Apple and Google both allow in-app currencies bought through their billing and spent in the app, including on other users. Coins must never buy anything outside the app or be exchangeable for money; any future change there needs this ADR revisited.
- The release APK cannot buy coins until store products and accounts exist (Google Play is postponed). Staff adjustments cover testing.
- Coin prizes add a money-adjacent path to games, so the reward review rules in CHAL-014 stay as they are for real-world prizes. Coin prizes need no staff review because they can't leave the app.

## Alternatives considered

- **Cash-out for organisers or winners.** Rejected by the owner: it would turn coins into money transmission and a cash prize under CHAL-013.
- **Coins only on the web through Stripe.** Rejected: in-app digital goods must use store billing (App Store 3.1.1, Play Payments policy).
- **Charging prize coins at results instead of at publish.** Rejected: winners could be promised coins the organiser no longer has.
- **A separate wallet service or a third-party virtual currency provider.** Rejected: the billing ledger, webhooks and idempotency already exist, and two more tables cover the rest.
