# 15. Records of processing activities (GDPR Art. 30)

Draft for the privacy review (BL-6.05, SAFE-010). It consolidates the lawful basis register
([docs/08 §5.1](08-privacy-security-threat-model.md)), the retention schedule
([docs/04 §14](04-database-erd.md)) and the discovery DPIA ([docs/13](13-dpia-traveler-discovery.md)).
Legal review must confirm the bases, retention periods and transfer mechanisms before launch.
Updated 2026-12-22 for the hosting as deployed (docs/11 §1.17), voice messages and voice rooms,
gold gifts, place photos from Wikimedia Commons and offline packages, and on 2026-12-28 for push,
the providers' data terms and the worldwide launch. Items marked
"Owner decision:" need an answer from the owner or counsel; they are not set in code.

**Controller:** the developer of the Google Play account, as named in the published privacy policy
(a private person until the company takes over; docs/14). EU and UK representative: open, §5 item 1.
**Contact for data subjects:** the mailbox in `SUPPORT_EMAIL`, the same one the privacy policy shows. Never an address at
travelbuddy.app: that domain is for sale by someone else (checked 2026-12-28).
**Data subjects:** registered users (18+), people mentioned in user content, staff, people acting for guides and travel companies (ADR-0036), photographers credited on Wikimedia Commons photos (ADR-0038).

## 1. Processing activities

| # | Activity | Purpose | Data categories | Basis (Art. 6) | Retention | Recipients |
|---|---|---|---|---|---|---|
| 1 | Accounts and sign-in | Run the account, secure sessions | Email, birth year (the date typed at sign-up is checked against the age limit, then only its year is stored), IdP subject, sessions (device, platform, last IP), consents | Contract; legitimate interest (security) | Account life; deleted 30 days after a deletion request | Google (Firebase Authentication, Identity Platform), Supabase (database), Vercel (API hosting) |
| 2 | Profiles and social features | Profiles, posts, comments, reactions, follows, bookmarks | Profile fields, user content, photos and videos | Contract | Until deleted by the user (+30-day undo) | Supabase (database and Storage), Vercel |
| 3 | Destination feed and "nearby" | Show content for a chosen or the current city | Selected destinations; approximate or (if the traveller allows it) precise device location, rounded to about 110 m on the device, resolved against our own towns-and-places catalog (GeoNames, Wikidata; ADR-0035) and never stored | Contract; consent (OS permission) for device location | Selections: account life; location: not stored | – (no geocoding provider) |
| 4 | Traveler discovery | Let opted-in travellers find each other at a destination | Discovery session (destination, dates, visibility); IP address looked up in a local database to centre the Companions map, used once and never stored (LOC-010) | **Consent** (separate, withdrawable, instant effect); legitimate interest for the map's starting point | Session expiry; see DPIA. IP lookup: not stored | OpenFreeMap (map tiles requested by the device: its IP address and the area viewed); jsDelivr (the map's script, requested by the device: its IP address) |
| 5 | Connections and messaging | Direct, group, team chats | Messages (text, photos, voice messages, gifts), attachments, receipts, reactions. Voice messages (ADR-0040): one AAC clip of up to 3 minutes, recorder metadata blanked, stored privately with its length. Gifts (ADR-0034): a code from a fixed catalog of 32 free presents, the chosen opening effect and when it was opened; no price or payment | Contract | Life of the conversation; an unsent message's attachments (photo or voice clip) are erased at once; erased on account deletion | Supabase (database and Storage), Vercel; Expo, Google (FCM) and Apple (APNs) for notifications, which name the sender and never quote the message |
| 6 | Travel groups | Organise group trips | Memberships, roles, invitations | Contract | Account or group life | – |
| 7 | Trips and saved places | Plan trips, share with collaborators | Trips, itinerary items, saved places, collaborators | Contract | Until deleted | – |
| 8 | AI itineraries and replanning | Generate trip proposals on request | Request (destination, dates, pace, interests); proposal | Contract (user-initiated) | Request until answered; proposal 30 days; metadata 13 months | Anthropic (model provider, no account data sent) |
| 8a | Travel assistant chat (AI-006) | Answer travel questions grounded in the catalog | Questions and answers; destination; catalog places; learned preferences when consented | Contract (user-initiated) | 90 days after the last message; deleted with the conversation or the account | Anthropic (question text, recent turns, catalog places; no account identifiers) |
| 8b | AI preference learning (AI-010) | Bias suggestions toward what the traveller chose | Derived on read from saved places, kept or removed AI trip items, review ratings; reset date | Consent (`ai_personalization`, off by default, switch in settings) | Nothing stored but the reset date; deleted with the account | Anthropic (category likes and dislikes only) |
| 9 | Post translation | Machine-translate posts on request | Post text, target language | Consent (`post_translation`) | Cached 90 days | Anthropic |
| 10 | Group challenges | Riddles, answers, judging, winners, rewards | Answers, attempts, teams, AI judge rationale (judges only), disputes, badges, reward fulfillment (discount codes encrypted) | Contract | Challenge life; reward records as billing-adjacent records (legal review) | Anthropic (AI judging: riddle and answer text only), sponsors (only the reward a winner receives) |
| 11 | Subscriptions and purchases | Sell premium and paid content | Store transaction IDs, purchase history, entitlements, the money ledger (amounts, currency, refunds, disputes; no card data: Stripe's hosted Checkout collects it). Stripe on the web only; the apps use store billing (ADR-0031) | Contract; legal obligation (tax) | 7 years, pseudonymized on account deletion; Checkout session records 30 days | Apple, Google, Stripe |
| 12 | Notifications | In-app and push notifications | Notification records, device push tokens (encrypted) | Contract; consent for marketing | Notifications per retention schedule; tokens until the session ends | Expo, which passes pushes on to Google (FCM) and Apple (APNs); browsers' Web Push services (payload encrypted for the browser). Live on Android; on iPhone it starts with the App Store app. A push carries the device's push token, a title and a short text that can name a person, a group or a title (`voice_room_started`: who started the room, its title and the group), never the text of a private message |
| 13 | Safety and moderation | Handle reports, enforce guidelines | Reports, evidence snapshots, moderation actions, restrictions | Legitimate interest (LIA documented); legal obligation where required | Reports 12 months after resolution; actions 3 years | Staff only |
| 14 | Staff audit | Accountability for staff access | Audit log (actor, action, resource, justification) | Legitimate interest; legal obligation | 24 months | Staff (superadmins) |
| 15 | Data-subject requests | Access and deletion | Request records, export archives | Legal obligation | Requests kept for accountability; archives 7 days | – |
| 16 | Abuse prevention | Rate limiting, abuse signals | IP prefixes, request counters, signal records | Legitimate interest | Hours to days (counters); signals per schedule | – |
| 17 | Guides and travel companies (ADR-0036) | Verify providers before travelers see them; profiles, offerings, requests, provider chats and reviews | Provider profile (public fields); legal name, registration number (e.g. CADASTUR, CNPJ) and photos of identity and registration documents (staff only, 5-minute audited links); team memberships; requests (dates, party size, message); reviews | Contract; legitimate interest (traveler safety, LIA pending); legal obligation where a registry is required | Document files 90 days after the decision, decision records while the provider exists; requests and chats as activity 5; reviews until deleted (author shown as "Former traveler" after erasure) | Staff with `providers.verify`; Supabase (database and Storage). Behind the `provider_marketplace` flag, off by default |
| 18 | Group voice rooms (ADR-0039) | Live voice rooms inside travel groups | Room (group, title, host, status, start and end times); participation (user, joined and left times, from LiveKit's webhooks); live audio, relayed and not recorded; LiveKit receives each participant's user id and display name | Contract | Rooms and participation: deleted 90 days after the room ended (daily `retention.voice_rooms` job), or earlier when the group or the account is deleted (export includes them). Audio: not stored | LiveKit (LiveKit Cloud); other members of the group |
| 19 | Place and destination photos (ADR-0038) | Show freely licensed photos of places with their credits | Photographers' names (as published on Wikimedia Commons), licence and file page; no traveller data | Legitimate interest (showing openly licensed photos with the attribution their licences require) | Photo lists cached 30 days, then read again; a deleted or relicensed file drops out at the refresh | – (the API fetches from Wikidata and Commons; Wikimedia receives the API's requests, not the traveller's) |
| 20 | Offline guide packages (ADR-0026) | Download guides for use without a connection | Licences (user, package, device id, version, expiry) | Contract | Active while licensed; released licences deleted 30 days after release | Supabase (Storage) |
| 21 | Walking route previews (ADR-0041) | Draw a walking route to a place or along a trip day | The places' public coordinates and, when the traveller asks for a route from where they are, their device position rounded to about 110 m on the device | Contract; consent (OS permission) for the device position | Not stored: routes between places only are kept in the API's memory for 10 minutes; a route from a position is neither cached nor logged | OpenRouteService (HeiGIT) |

## 2. Processors

| Processor | Service | Location | Transfer mechanism |
|---|---|---|---|
| Google (Firebase) | Sign-in (Firebase Authentication with the Identity Platform upgrade; staff TOTP), the staff console's static files (Firebase Hosting, ADR-0032), Android push through FCM (ADR-0028) | Global (Firebase Authentication); EU options to be reviewed | [Firebase data processing terms](https://firebase.google.com/terms/data-processing-terms), part of the agreement: DPF, with SCCs as the fallback |
| Vercel | API (serverless functions pinned to `iad1`, Washington, D.C., US; daily cron), web app | US (functions); global edge | [DPA](https://vercel.com/legal/dpa) in force on the Pro and Enterprise plans (the team is on Pro, checked 2026-12-28): SCCs and the UK addendum |
| Supabase | Postgres and Storage: media, chat photos and voice clips, offline packages, export archives (ADR-0029; project on the Free plan since 2026-12-21) | `us-east-1` (US); EU project if the launch markets require it | [DPA](https://supabase.com/legal/dpa), part of its terms: SCCs and the UK addendum |
| LiveKit (LiveKit Cloud) | Relays group voice-room audio; receives user ids, display names and room names; nothing recorded (ADR-0039) | Owner decision: the LiveKit Cloud project's region (not set or recorded in the repository) | [DPA](https://livekit.com/legal/data-processing-addendum) through its terms of service: SCCs |
| Anthropic | AI itineraries, translation, challenge judging | US | DPA, SCCs, no training on API data |
| Apple, Google | Store billing, push notifications | US / global | Their platform terms |
| Stripe | Web payments only; the apps use store billing (ADR-0031) | US / EU | [DPA](https://stripe.com/legal/dpa), part of the services agreement: DPF, SCCs and the UK addendum |
| Expo | Push relay for the mobile app: receives the device's push token and the notification's title and text | US | [Terms of service](https://expo.dev/terms) §3.2: SCCs (Module Two) |
| Railway | **No longer used.** Hosted the API and worker until the trial project was removed; staging moved to Vercel on 2026-12-21, and the first Supabase project was deleted (docs/11 §1.17) | US East | Owner decision: confirm no data remains in the Railway account, then drop this row |
| OpenFreeMap | Map tiles for the Companions map and the Explore, place and trip maps, fetched by the device (ADR-0030, ADR-0037). Not used for areas the traveller has downloaded as an offline map (ADR-0041). A recipient, not a processor: it receives tile requests, no account data | EU | Its public terms; review before launch |
| jsDelivr | Serves the MapLibre script the in-app map pages load (pinned version, Subresource Integrity). A recipient, not a processor: the device's IP address, no account data | Global CDN | Its public terms; review before launch |
| Wikimedia Foundation (Wikidata, Commons) | Source of place and destination photos (ADR-0038). A recipient of the API's requests only (Wikidata ids, the operator contact in `WIKIMEDIA_CONTACT`); no traveller data, since the app gets images through the API. The web app may load Commons images directly, which shows the browser's IP address to Wikimedia | Global (not a processor) | Not a processor; its terms of use and the files' licences |
| OpenStreetMap data through QLever (qlever.dev, University of Freiburg) and the Overpass API (overpass-api.de) | Opening hours, website and phone of places (DEST-003): the API asks for the OSM element with the place's Wikidata item (Overpass: near its position) on the first view of its hours, and caches the answer for 14 days (`place_opening_hours`, migration 0062). A recipient of the API's requests only (Wikidata id, coordinates, the operator contact in the `User-Agent`); no traveller data. Data under ODbL, shown with "© OpenStreetMap contributors" | Global (not a processor) | Not a processor; ODbL and the Overpass usage policy |
| DB-IP | Not a recipient: its IP-to-city data (CC BY 4.0) is downloaded into the API image and looked up locally | – | – |
| GeoNames, Wikidata (catalog) | Not recipients: open data downloaded when the world gazetteer is built (ADR-0035) | – | – |

## 3. Security measures (Art. 32 summary)

TLS 1.2+ everywhere; secrets in the hosting platform's environment variables (Vercel, marked
sensitive), never in the apps or the repository; row-level authorization in the API
(every query scoped to the caller); push tokens, reward codes and export links encrypted or
HMAC-signed; private media (chat photos, voice clips, provider documents) only through
short-lived signed URLs; voice-room join tokens per person and room, valid 10 minutes; offline
manifests signed with Ed25519; staff access needs MFA, a justification and is audited;
dependency and secret scanning in CI (NFR-006); threat model in
[docs/08](08-privacy-security-threat-model.md). **Not in place yet:** backups (none on the
Supabase Free plan; point-in-time recovery needs Pro, NFR-004, BL-6.09) and malware/CSAM scanning
of uploads (docs/08 T-MED-01, T-MED-03).

## 4. Data-subject rights

| Right | How |
|---|---|
| Access, portability (Art. 15, 20) | Settings → Your data: ZIP archive of every module's records (AUTH-011) |
| Erasure (Art. 17) | Settings → Delete account, in the app and on the website: 30-day grace, then deletion or anonymization across modules (AUTH-010). Someone who can't sign in writes to support, and staff schedule the same deletion. A subscription bought on the website stops renewing at the request, and the Stripe customer is deleted with the account; store subscriptions are the person's to cancel, and the app says so before they confirm |
| Rectification (Art. 16) | Profile and settings screens; other corrections through support, recorded as a request and closed with the outcome |
| Objection, restriction | Discovery and translation consents withdrawable at once; support for the rest |

Requests that reach support by email or post are recorded in the admin API
(`POST /v1/admin/users/{id}/data-requests`, permission `privacy.requests.manage`): an export
starts the same archive job as the in-app request, a rectification is closed with
`/resolve` and the outcome told to the user. A deletion (`kind: deletion`) starts the same 30-day
grace period as in the app: staff first reply to the account's own address, because a sender
address can be forged, and signing in still cancels it. It is refused for staff accounts and
for suspended or banned ones. The staff queue (`GET /v1/admin/data-requests`) lists open requests oldest first with the
one-month deadline of Art. 12(3) (`due_at`, `overdue`); every read and change is audited with
a justification. The user sees each request and its status under Settings → Your data.

## 5. Open items for the privacy review

1. Controller details, EU representative (if needed) and DPO decision. The owner confirmed a worldwide
   launch on 2026-12-28, so people in the EU and the UK are in scope from the first release.
2. Supabase region for the database and storage (EU project if the launch markets require it, ADR-0029).
3. Legal confirmation of retention for billing records, reward fulfillment and moderation evidence.
4. Legitimate interest assessments for moderation, audit and abuse prevention (referenced in docs/08).
5. Sign-off of the discovery DPIA (docs/13) and a short DPIA screening for AI judging of answers.
6. International transfers: every processor holding account data is in the US today. Their own terms
   include SCCs, and the EU–US Data Privacy Framework where they are certified (§2, read on
   2026-12-28; Anthropic is not in use in production). Still for counsel: that reading, a transfer
   impact assessment, and Brazil. The LGPD does not count the EU's clauses: the ANPD's own clauses
   (Resolução CD/ANPD 19/2024) have been due in contracts since 2025-08-23.
7. ~~Owner decision: retention period for voice rooms and voice-room participation (activity 18).~~
   Decided: 90 days after the room ended, like provider documents after the decision (483c190).
8. Owner decision: the LiveKit Cloud project's region, and whether LiveKit is listed in the
   privacy policy before `voice_rooms` is turned on in production (ADR-0039).
9. Owner decision: DPIA screening for voice rooms and voice messages, and for the provider
   marketplace before its flag is turned on (docs/13 §7).
10. Owner decision: upgrade Supabase to a plan with backups and point-in-time recovery before
    real user data (docs/11 §7).
11. Billing records (activity 11) have no deletion job for the end of the 7 years yet. The first
    ones reach that age in 2033.
12. A suspended or banned person who asks for erasure: staff can't schedule the deletion while
    the account is locked, because signing in during the grace period would lift the lock. For
    now the account is reinstated first. Decide whether such accounts should be erased without a
    grace period.
13. Production has no `GOOGLE_SERVICE_ACCOUNT_JSON` (2026-12-28): at the end of the grace period
    our data is erased, but the Firebase sign-in account (email address, password hash) stays.
    Set it before the first production account is deleted (docs/11 §1.3).
