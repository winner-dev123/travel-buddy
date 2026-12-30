# ADR-0043: Travel itinerary, a Premium record of trips taken

- **Status:** Accepted
- **Date:** 2026-12-30
- **Deciders:** Product owner (asked for the feature and agreed the terms below), backend, mobile
- **Requirements:** ITIN-001..008, BILL-002, AUTH-010, AUTH-011, LOC-003
- **Related:** [ADR-0006](0006-central-entitlement-evaluation.md) (Premium decides access), [ADR-0037](0037-places-and-itinerary-maps.md) (the places map this reuses), [ADR-0035](0035-world-gazetteer-and-place-search.md) (the place search), [ADR-0042](0042-coins-in-app-currency.md) (coins, for videos later)

## Context

The product owner asked for a "Travel Itinerary": a record of the places someone visited, to look back on past trips, revisit places and see how they changed. In their words: a tab that opens on a map of the places visited, with the itineraries listed below it; choosing an itinerary highlights its route; zooming in without one chosen shows only the places, and tapping one shows that visit. A visit has how long the stay was, photos (and later videos) and the people who were there. Users create and edit itineraries. It is for Premium subscribers only; videos cost coins; at most 10 images per entry.

They then agreed these terms:

- a sixth bottom tab, between Messages and Profile;
- separate from trip planning (trips are plans; itineraries are what happened), with "Add to my itinerary" on a trip they planned;
- 10 photos per place visited;
- private by default, shareable with tagged companions or with connections, never public;
- companions are connections on the app, or names typed in;
- a place comes from the existing search, a pin dropped on a map, or "I'm here now";
- mobile app only (not the website);
- **when Premium ends the data is kept but can't be opened; it comes back unchanged when Premium does;**
- photos in S3-compatible object storage, the rest in the existing database;
- videos later (see below).

The trips module already has `itinerary_days` and `itinerary_items`, which are a *plan's* days. A record of what happened has different rules (no collaborators, Premium-locked, photos per place), so it gets its own module and tables.

## Decision

### 1. A new `itineraries` module and four tables (migration 0063)

- `travel_itineraries`: owner, title, optional first and last day, `privacy` (`private` | `companions` | `connections`), optional `source_trip_id`, `version`, soft delete (`deleted_at`).
- `travel_itinerary_visits`: the visits in `sort_order`; where (`place_id` and/or `destination_id`, and always a `lat`/`lng` point), an optional `label`, `arrived_on`/`left_on`, `notes`.
- `travel_itinerary_photos`: up to 10 media ids per visit, in order; a photo belongs to one visit.
- `travel_itinerary_people`: the companions, each a `user_id` (an accepted connection) or a `name` of at most 20 characters; at most 20 per visit.
- The tables are prefixed `travel_` so they are not confused with the trips module's plan days. The companions table is `travel_itinerary_people` because the conventional foreign-key name for `travel_itinerary_companions` is longer than PostgreSQL's 63-character limit.
- Routes under `/v1/itineraries` behind the `itineraries` feature flag. Every change takes `If-Match` with the itinerary's `version` (428 without it, 412 when stale); creating one takes an `Idempotency-Key`.

### 2. Premium only, locked rather than deleted

- A new entitlement feature `itinerary` (part of Premium, like every feature).
- Without it, every owner route answers `403 entitlement_required` with `entitlement: "itinerary"`. The app shows a locked state with a way to Premium. Nothing is deleted because Premium ended; when Premium comes back (renewal, a new purchase, a restore) the same rows are there, unchanged.
- Viewers need no Premium, but can read a shared itinerary only while its owner has Premium. Otherwise they get the same 404 as for anything they can't see; they aren't told why.

### 3. Privacy

- `private` (default): the owner only.
- `companions`: also the connections tagged on any of its visits.
- `connections`: also all the owner's connections (tagged people included).
- There is no public itinerary, no search and no feed. A block either way hides it. Anyone else gets 404. Viewers only read; an attempt to change it gets 403 (they can see it, so 404 would be odd).

### 4. Where a visit was

- A catalog place, a destination (its centre), or a point. A point is a pin dropped on the map or "I'm here now"; either is rounded to 3 decimals (about 110 m) on the device and again on the server (LOC-003).
- These points are stored. That is an exception to the rule that only catalog tables hold coordinates (`test_location_concepts.py`). It is allowed because each point is one the traveller chose to record, coarse, shared only as the owner chooses, and never used for discovery, nearness or ranking. A sent point wins over the place's or destination's own point.

### 5. Photos

- A new media purpose `itinerary`: images only, up to 25 MB, through the existing presigned-upload → finalize → scan and re-encode pipeline (metadata, including GPS, is stripped).
- They are stored like message attachments: never in the public bucket, served through short-lived signed links.
- Only the owner's own uploads for this purpose can be attached; a removed photo, or the photos of a deleted visit, are erased (asset row and stored objects).
- Widening the purpose list changes the `media_assets` purpose CHECK constraint (drop and add). The downgrade deletes `itinerary` assets first.

### 6. Account deletion, export and retention

- Deleting the account deletes the user row, which cascades to the itineraries, visits, photos and companion rows (including tags of the person on other people's itineraries). The media erasure saga removes the stored photos.
- The personal-data export (AUTH-011) includes the itineraries, visits, photo ids, companions and where the person was tagged by others (without the names others typed), also while locked.
- A deleted itinerary disappears at once and is purged with its photos after 30 days.

### 7. The app

- A sixth tab, "Itinerary" (pt-BR "Roteiros", es "Itinerarios", fr "Itinéraires", de "Reiserouten"), between Messages and Profile, hidden while the flag is off. Six labels share a 360 dp bar; the label shrinks to fit, as before.
- The tab (SCR-173) shows a map of every place visited as plain pins (no lines at any zoom), with the itineraries below, newest first. Choosing one shows only its visits, numbered, joined by a dashed line, and fits the map to them; choosing it again or "Show all places" goes back. A tapped pin opens that visit. Guests are invited to sign in.
- New itinerary (SCR-174), itinerary (SCR-175), visit (SCR-176) and the drop-a-pin sheet (SCR-177). The places map (ADR-0037) gains a pick mode: a tap moves one pin and the page posts the point, validated by the app.
- "Add to my itinerary" on a trip the user owns makes a private itinerary from the trip's title and dates, with one visit per place in day order (the same place on consecutive days is one visit), or the trip's destinations when no item has a place.

### 8. Videos later, on these terms

Videos are not built now. When they are:

- 50 coins per video, charged through the coin ledger (ADR-0042) when the upload is accepted;
- at most 60 seconds and 200 MB, and at most 3 videos per visit (on top of the 10 photos);
- the coins are refunded automatically if the upload or processing fails;
- it needs a transcoding service (none runs today), and the same private storage and signed links as the photos.

## Consequences

- One more Premium feature to keep in step on every client (`EntitlementFeatures.itinerary`, `FEATURE_KEYS`, the mock API).
- The location rule has a named exception; any new table with coordinates still needs a decision.
- Locked data stays in the database and storage for as long as the account exists. Storage grows with photos of lapsed subscribers; the owner chose this over deleting.
- The bottom bar has six tabs instead of the five in docs/03 §1; the label fitting already handles long translations.
- The website doesn't show itineraries.

## Alternatives considered

- **Reusing trips (a `status = completed` trip).** Rejected: trips have collaborators, AI generation, offline editing and a different visibility model (public, group). Locking a trip on lapsed Premium would also lock plans that are free today.
- **Deleting the data some time after Premium ends.** Rejected by the owner.
- **Public itineraries.** Rejected for now: a public record of where someone was, with dates, is a safety risk (stalking) and would need moderation.
- **Exact coordinates for pins.** Rejected: 110 m is enough to find a place again and matches every other device position.
- **A separate database for itinerary data (as first proposed, "a 1 TB Amazon database").** Rejected: the rows are small and belong with the user's other data (deletion, export, backups). Only the photos are large, and they go to S3-compatible object storage.
