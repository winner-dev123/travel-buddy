# 17. Penetration test scope and rules of engagement

Brief for the external penetration test before the v1.0 launch (BL-6.07, NFR-006: OWASP ASVS
level 2 for the API). It tells the testers what to test, where, with which accounts, and how
findings are reported and fixed. The threat model it builds on is [docs/08](08-privacy-security-threat-model.md).
Updated 2026-12-22 for the staging deployment on Vercel and Supabase (docs/11 §1.17), voice rooms,
voice messages, gifts, place photos, offline packages and the provider marketplace.

## 1. Targets

| Target | What | Notes |
|---|---|---|
| Platform API | FastAPI backend on the **staging** deployment: Vercel serverless functions (`iad1`) with Supabase Postgres and Storage (`us-east-1`) (URL in the engagement letter) | The contract is `contracts/openapi/openapi.yaml`; every operation names its rate-limit class and, for staff, its permission. Background jobs run after responses and from a daily cron, so asynchronous effects (media processing, notifications, member removal from voice rooms) can lag |
| Web app | Next.js app and its BFF (`/api/*`), staging | Cookie sessions (ADR-0011); CSRF, cache and revalidation webhook in scope |
| Mobile apps | Android APK from GitHub Releases (built by the `mobile-apk` workflow; the build current at the test window). No iOS build exists yet; iOS is out of scope until one does | Local storage of tokens (secure store), the offline chat cache (ADR-0033), deep links, offline packages, the map WebView (CSP, script integrity), voice recording and voice-room connection |
| Staff console | Static app on Firebase Hosting (ADR-0032), against the staging API | CSP, token handling (memory and `sessionStorage`), TOTP enrolment, evidence rendering |
| Voice rooms | Join tokens minted by the API for LiveKit Cloud (ADR-0039), the LiveKit webhook, seats and listen-only enforcement | Test token scope (room, publish rights, lifetime) and membership checks; LiveKit's own infrastructure is out of scope |
| Staff (admin) API | `/v1/admin/*` on staging | Needs staff accounts with TOTP (§3) |
| Webhooks | Stripe, App Store Server Notifications, Google Play RTDN (Pub/Sub push), web cache revalidation, LiveKit (`/v1/voice-rooms/webhooks/livekit`) | Authenticity checks are the target: signatures, JWS chains, OIDC tokens, LiveKit's JWT with body hash |
| Realtime | Message delivery and tickets (ADR-0013, ADR-0023) | Ticket replay and cross-conversation access. **The gateway is switched off on the serverless staging API** (`REALTIME_GATEWAY_ENABLED=false`: sockets close with `4012` and the apps poll). Owner decision: test it on a deployment with the gateway on (a long-running host), or leave it out of this round |

**Out of scope:** production; denial of service and load (covered by BL-6.04); third-party
platforms themselves (Firebase/Google Cloud, Supabase, Vercel, LiveKit Cloud, Anthropic, Stripe, the stores,
Wikimedia, OpenFreeMap, jsDelivr, GitHub; follow their own disclosure programmes); social engineering
and physical access; other customers' tenants on shared hosts. Railway is no longer used.

## 2. Priorities

Spend the most time where a flaw hurts users most. Each line points to the threat-model section
and to the tests that already cover the control, so testers can try to break the assumption
rather than re-test the happy path.

| Area | What to try | Threats (docs/08) | Existing tests |
|---|---|---|---|
| Location privacy | Recover a traveller's position from discovery (trilateration, timing, rounding, cross-city browsing, blocked users) | §4.1, T-LOC-01..04 | `backend/tests/integration/test_discovery.py` |
| Object-level authorization | Read or change another user's posts, trips, messages, groups, challenges, data exports, rewards by id (BOLA/IDOR); hidden and blocked content | §4.3 | `test_trip_visibility.py`, `test_challenge_security.py`, `test_people.py` |
| Staff access | Use a lower role for a higher action; skip `X-Audit-Justification`; act without MFA; read personal data without an audit entry | §4.3, ADM-007/008 | `test_moderation.py`, `test_admin_ops.py`, `test_admin_data_requests.py` |
| Sessions | Token replay after sign-out or deletion, refresh rotation, device id confusion, IdP token used as a platform token | §4.2 | `test_identity_flows.py` |
| Billing | Forge or replay a store purchase; reuse one purchase on two accounts; spoof a Stripe, Apple or Google notification; race restore and refund | §4.6 | `test_billing.py`, `test_apple_billing.py`, `test_google_billing.py`, `test_google_play.py` |
| Challenges and prizes | Submit after the deadline, answer twice, read other answers, steer the AI judge with the answer text, claim a reward that isn't yours | §4.7, §4.10 | `test_challenges.py`, `test_challenge_results.py` |
| Media | Type confusion, oversized or decompression-bomb images, EXIF/GPS leakage, reaching quarantined objects, presigned URL reuse | §4.8 | `test_media.py` |
| Injection | SQL, JSON, header and log injection; cursor tampering (HMAC cursors); idempotency key replay with another body | §4.9 | `unit/test_pagination.py`, idempotency cases in `test_billing.py`, `test_messaging.py`, `test_challenges.py` |
| AI | Prompt injection through trips, places and answers; data from other users reaching a prompt; cost abuse past quotas | §4.10 | `test_ai_itineraries.py`, `test_ai_replan.py` |
| Data rights | Export links (HMAC tokens, expiry, re-check), another user's archive, secrets in the archive | AUTH-011 | `test_data_exports.py`, `test_admin_data_requests.py` |
| Offline packages | Download without a licence, licence on more devices than the quota, manifest signature bypass, download token reuse after release or expiry | OFF-001, §4.13 | `test_offline_packages.py`, `unit/test_offline_integrity.py` |
| Voice rooms | Join a room of a group you're not in; reuse a join token for another room or after removal; publish as a listen-only (restricted) member or from the waiting queue; forge or replay a LiveKit webhook to end rooms or fake presence; exceed room and participant limits | §4.12 | `test_voice_rooms.py`, `unit/test_voice_rooms_livekit.py` |
| Voice messages and gifts | Upload a voice clip with a video track, oversized or over 3 minutes, or with metadata that survives; reach another chat's clip; open someone else's gift; send gifts in group chats or outside the connection rule | §4.4 (T-MSG-09, T-MSG-10), §4.8 | `test_media.py`, `unit/test_media_audio.py`, `test_messaging.py` |
| Place photos (outbound fetches) | Make the API fetch anything other than Wikimedia files (SSRF), serve oversized or non-image content, or bypass the licence filter; use the anonymous image routes for bandwidth abuse | §4.8 (T-MED-07), T-INJ-04 | `test_place_photos.py`, `test_destination_photos.py`, `unit/test_place_photos.py` |
| Provider marketplace (flag on in the test environment) | See unapproved providers; read verification documents as a member or a traveller; change locked fields after approval; review without an accepted request; message a provider after a block or suspension | §4.14 | `test_providers.py`, `unit/test_provider_rules.py` |

## 3. Accounts and data

Staging only, with synthetic data. The team creates before the test:

| Account | Purpose |
|---|---|
| 2 regular users (A, B), verified email | Cross-account access attempts |
| 1 premium user (staff grant) | Premium-only features, quotas |
| 1 group owner with a group, a challenge and a team | Group and challenge permissions |
| support, moderator, admin, superadmin (one each, TOTP enabled) | Staff role boundaries; the admin API requires MFA |
| 1 blocked pair, 1 private account | Block and privacy enforcement |
| 1 group with 3 members (one restricted) and a Premium owner | Voice rooms: creating groups needs Premium, granted by staff (docs/11 §1.17) |
| 1 provider applicant (guide) and 1 company with two members | Provider verification and documents; needs `provider_marketplace` on in the test environment |

Store sandbox purchases: App Store sandbox and Play license testers, set up by the team. Testers
must not use real payment methods. Stripe stays in test mode on staging.

Voice rooms use the staging LiveKit Cloud project; its usage is billed per participant minute.
Owner decision: whether testing runs against that project or a separate one, and a usage cap for
the test window.

## 4. Rules

* Test window, source IPs and contacts are fixed in the engagement letter. Tell the team before
  any test that could send emails or push notifications at volume.
* Rate limits stay on. Testers may ask for a temporary allow-list of their IPs for authorization
  testing; never for brute-force tests.
* Stop and report at once (do not continue exploiting) on: access to another user's personal
  data, code execution, credential or key exposure, or anything that touches production.
* Do not keep personal data found during the test beyond the report; redact it in evidence.

## 5. Reporting and fixing

| Severity (CVSS 4.0) | Fix target | Retest |
|---|---|---|
| Critical | Mitigation within 24 hours, fix before launch | Required |
| High | Fix before launch | Required |
| Medium | Within 30 days or before launch if it touches location, messages or payments | Sampled |
| Low / informational | Backlog, decided case by case | — |

Each finding becomes a backlog item linked from BL-6.07 with the report id, the affected
operation(s) and a regression test. The launch go/no-go needs zero open critical and high
findings.

## 6. Checks the team runs before the test

* CI: secret scanning (gitleaks), backend dependency audit (`pip-audit --strict`), mobile
  dependency audit (`npm audit --omit=dev --audit-level=high`), type checks, contract tests, the
  import-boundary test and the full integration suite.
* Supabase exposure check: every `public` table has row level security with no policies and the
  Data API roles hold no grants (verified on 2026-11-10 at migration 0041: 88 tables, 0 exposed).
  That project has since been deleted; re-run the check on the new staging project (docs/11 §1.17,
  Data API off) at its current migration. ⬜
* Tell the testers which gaps are already known (docs/08 §8: no malware or CSAM scanning,
  debug-signed APKs, no LiveKit credential check, no backups), so they report impact rather than
  rediscover them. Reported attachments are now held as evidence and shown to staff (4f7d79b, 8ed6d42),
  and voice-room rows go 90 days after the room ended (483c190): in scope for retest.
* Security headers, TLS configuration and CORS on staging (web session for the web app).
