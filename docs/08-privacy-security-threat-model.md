# 08 — Privacy and Security Threat Model

| | |
|---|---|
| **Status** | Draft v1.1 — updated 2026-12-22 for the hosting as deployed (§3.1), voice rooms and voice messages (ADR-0039, ADR-0040), gold gifts (ADR-0034), place photos from Wikimedia Commons (ADR-0038), offline packages (ADR-0026) and the provider marketplace (ADR-0036). Reviewed at the start of every phase |
| **Method** | STRIDE (security) + LINDDUN (privacy) over the data-flow diagram below. Each threat → mitigation → verification |
| **Owner** | Security engineering + trust and safety |
| **Related** | [Architecture](02-system-architecture.md) · [ERD retention](04-database-erd.md#14-retention-schedule-initial-subject-to-legal-review) · [Test strategy](10-test-strategy.md) |

## 1. Assets

| Asset | Sensitivity | Why |
|---|---|---|
| A1 Traveler whereabouts (discovery sessions, trip dates, post locations) | **Critical** | Physical safety: stalking, burglary of an empty home |
| A2 Private messages and attachments | High | Confidential communication |
| A3 Identity data (email, birth year, IdP links) | High | Account takeover, doxxing |
| A4 Sessions and refresh tokens | High | Account takeover |
| A5 Entitlements and billing records | Medium | Revenue fraud, financial data |
| A6 Challenge answers and judging data | Medium | Contest integrity, real-world prizes |
| A7 Moderation evidence and reports | High | Reporter safety, legal |
| A8 Group membership and private group content | High | Social graph exposure |
| A9 Content (posts, media) | Medium | Integrity, CSAM risk |
| A10 AI budget and keys | Medium | Cost abuse |
| A11 Voice: voice-message clips, live voice-room audio, and who is in which room | High | A voice identifies a person; live audio can't be taken back; room presence shows who talks with whom and when |
| A12 Signing keys and service secrets (platform session key, offline manifest Ed25519 key, LiveKit API secret, Stripe and store credentials, `CRON_SECRET`) | High | Forged sessions, join tokens, manifests or webhooks |
| A13 Provider verification documents (identity documents, registrations) | High | Identity theft; held only for the staff check (ADR-0036) |

## 2. Threat actors

| Actor | Capability | Motivation |
|---|---|---|
| Stalker or harasser (registered user) | Normal app access, multiple accounts, patience | Locate or contact a specific person |
| Scammer or spammer | Scripted account farms, automation | Fraud, phishing, promotion |
| Curious insider (support staff) | Admin console access | Snooping |
| External attacker | Internet access, API knowledge | Data theft, takeover |
| Fraudulent purchaser | Jailbroken device, forged receipts | Free premium |
| Contest cheater | Multiple accounts, scripting | Win prizes |
| Malicious uploader | Crafted files | Malware, CSAM distribution, exploit parsers |

## 3. Data-flow diagram and trust boundaries

```mermaid
flowchart LR
  subgraph TB1["Untrusted: device"]
    APP[Mobile app]
  end
  subgraph TB2["Edge"]
    WAF[CDN / WAF / TLS termination]
  end
  subgraph TB3["Trusted: platform VPC"]
    API[API]
    RT[Realtime]
    WK[Workers]
    DB[(Postgres)]
    RD[(Redis)]
    OBJ[(Object storage<br/>quarantine/public/private)]
  end
  subgraph TB4["Third parties"]
    IDP[IdP]
    ST[App stores]
    AIP[AI providers]
    PUSH[APNs/FCM]
    SCAN[Media scanning]
  end
  APP -- TLS --> WAF --> API
  APP -- WSS --> WAF --> RT
  APP -- presigned PUT --> OBJ
  API --> DB & RD
  RT --> DB & RD
  WK --> DB & OBJ & SCAN & PUSH & AIP
  API -- JWKS --> IDP
  ST -- signed notifications --> WAF
  API -- server API --> ST
```

Boundary rules: (1) nothing from TB1 is trusted, including entitlement claims, coordinates, client timestamps, MIME types and file metadata; (2) TB4 inputs are verified by signature (IdP JWKS, Apple JWS, Google Pub/Sub OIDC push auth, Stripe HMAC, LiveKit's webhook JWT with a body hash); (3) data sent to TB4 is minimized per processor and covered by DPAs.

### 3.1 As deployed (staging, 2026-12-22)

The diagram above is the production reference. What actually runs today (docs/11 §1.17) is smaller, and some of its controls are not there yet:

```mermaid
flowchart LR
  subgraph TB1["Untrusted: device"]
    APP[Android app<br/>APK from GitHub Releases]
    MAPV[Map WebView]
    CON[Staff console<br/>browser]
  end
  subgraph TB2["Vercel (iad1, US)"]
    API[API: serverless functions<br/>jobs after each response + daily cron<br/>WebSocket gateway off: 4012, apps poll]
  end
  subgraph TB3["Supabase (us-east-1, Free plan)"]
    DB[(Postgres)]
    OBJ[(Storage: media-quarantine<br/>private, media-public)]
  end
  subgraph TB4["Third parties"]
    FBA[Firebase Authentication<br/>Identity Platform]
    FBH[Firebase Hosting<br/>staff console files]
    LK[LiveKit Cloud<br/>voice-room audio]
    WM[Wikidata / Wikimedia Commons]
    OFM[OpenFreeMap tiles]
    JSD[jsDelivr: MapLibre script]
    AIP[Anthropic]
    STR[Stripe: web only]
    PUSH[Expo push / FCM / APNs<br/>planned]
  end
  APP -- TLS, polling --> API
  APP -- sign-in REST --> FBA
  APP -- WebRTC audio, join token --> LK
  APP -- presigned PUT/GET --> OBJ
  MAPV --> OFM & JSD
  CON --> FBH
  CON -- TLS --> API
  CON --> FBA
  API --> DB & OBJ
  API -- accounts:lookup, accounts:delete --> FBA
  API -- room service --> LK
  LK -- signed webhooks --> API
  API -- photo lists and image bytes, named User-Agent --> WM
  API --> AIP & STR
  API -.-> PUSH
```

| Control in the reference design | State today | Tracked in |
|---|---|---|
| CDN / WAF in front of the API | Vercel's edge only; no WAF rules configured in the repository | T-OPS-03 |
| Separate worker and realtime services | None: jobs run after responses and from a daily cron; realtime is off on the serverless API (`REALTIME_GATEWAY_ENABLED=false`, sockets close with `4012`, apps poll chat every 4 s, the inbox every 15 s, the bell every 30 s; docs/06, docs/11 §1.17) | T-OPS-09 |
| Malware scanning and CSAM hash matching before media is `ready` | **Not wired:** the composition root passes the development stand-in `NoopScanner` in every environment (`backend/app/main.py`), and no hash matching exists | T-MED-01, T-MED-03 |
| Backups with point-in-time recovery | None on the Supabase Free plan (docs/11 §7) | T-OPS-05 |
| EU hosting region | Everything runs in the US (Vercel `iad1`, Supabase `us-east-1`); docs/11 §9 still plans an EU region | §5.1, docs/15 §2 |
| Push for a closed app | Not live: no EAS project id in `mobile/app.json` yet (docs/14 §6) | T-MSG-05 |

## 4. Threat register

Verification column: **U** = unit test, **I** = integration test, **S** = security test suite, **R** = design/code review, **O** = operational control.

### 4.1 Location and discovery (A1): highest priority

| ID | Threat (STRIDE/LINDDUN) | Scenario | Mitigation | Verify |
|---|---|---|---|---|
| T-LOC-01 | Information disclosure / Identifiability | Attacker reads a target's coordinates from a discovery or profile API | No coordinate columns for users exist (ERD §4). `PublicProfile` and `DiscoveredTraveler` schemas have no location fields beyond area labels. Response-schema contract test asserts absence | S, R |
| T-LOC-02 | Disclosure via trilateration | Attacker queries "nearby" from several points to triangulate a target from distances | Discovery is keyed by **destination**, not coordinates. No distances returned. Area granularity floor = neighborhood (≥ ~1 km²) | S |
| T-LOC-03 | Enumeration / Linkability | Attacker hops destinations or creates accounts to map where a person is; or changes their own browse city and watches a target's `can_request_connection` flip | Destination-switch limit (10/day), discovery query limit (60/h), new-account restrictions, abuse signals (DISC-009, SAFE-011). The connection-request "shared context" counts only mutually shared signals (both visible in discovery in the same city, both sharing an upcoming trip for discovery, a shared active group), never a browse city, a private trip or an invisible session (fixed 2026-11-10 after the BL-2.09 review) | S |
| T-LOC-04 | Linkability over time | Attacker records discovery appearances to build a movement history | Sessions are coarse, short-lived (≤ 72 h) and purged after 30 days. No "last seen". Ordering is randomized within score bands, so result order does not track recency of presence | R, U |
| T-LOC-05 | Disclosure via media | Photo EXIF reveals home GPS | EXIF/XMP/GPS stripped by re-encoding before `ready`. The original never leaves quarantine | I |
| T-LOC-06 | Disclosure via posts | Real-time posting reveals current position | Precision choice per post (none / destination / place). Place tags only reference **public places**. Optional "post later" delay (Phase 1 S). Guidance in composer | R |
| T-LOC-07 | Disclosure via logs | Coordinates from `near=` land in logs or traces | Log redaction filter for `near`, `lat`, `lng`. Coordinates rounded before use. Never put in span attributes | U |
| T-LOC-08 | Disclosure via trip sharing | Public trip dates reveal when someone's home is empty | Trips private by default. `show_trips_on_profile=false` default. Home location is country/region only. "Travelers going to X" matching needs a separate per-trip opt-in (`share_for_discovery`), shows destination and date overlap only, and excludes blocked users | R |
| T-LOC-09 | Non-repudiation / unawareness | User forgets discovery is on, or signs out and can no longer see or end it | Persistent in-app indicator while visible, TTL expiry, reminder notification at re-enable. Signing out of the last signed-in device, or revoking its session, ends the discovery session in the same transaction (since 2026-12-18; a second signed-in device keeps sharing, because it can still end it) | R, I |
| T-LOC-10 | Policy non-compliance | Discovery launched without DPIA in EU | DPIA gate in the launch checklist (SAFE-010) | O |
| T-LOC-11 | Disclosure via the map | Someone reads a map pin as the place a traveller is and goes looking | Pins are drawn around the public centre of the shared area on a spiral ordered by an id hash, so they carry nothing beyond the area label; the map says "Pins show the area people share, never where they are"; no API returns coordinates (DISC-012, ADR-0030) | R |
| T-LOC-13 | Disclosure / identifiability | A precise device position (fine location, ADR-0035) or a search query reaches a third party, is stored, or names a street | Precise location only if the traveller chooses it in the OS prompt, while the app is open; rounded to about 110 m on the device (LOC-003), used for one lookup and discarded; search runs on our own catalog (GeoNames, Wikidata), so no geocoding provider sees queries or positions; the catalog holds towns and places to visit, never streets or addresses; recent choices stay on the device and are forgotten at sign-out | I, S |
| T-LOC-12 | Identifiability / unawareness | The IP address places a traveller somewhere they didn't choose, or the lookup leaks the address | Local database (no third party); point rounded to about 1 km and discarded, never logged; the result describes only the caller; nobody becomes discoverable without pressing Search; the place is labelled approximate and can be changed (LOC-004, LOC-010) | S, R |
| T-LOC-14 | Identifiability via third-party requests | Viewing a place's photos, or a map, tells an outside service the device's IP address and what it is looking at | Place and destination photos (ADR-0038) are fetched by the API from Wikidata and Commons and served to the app through `/v1/places/{id}/photos/{position}` and `/v1/destinations/{id}/photos/{position}`, so Wikimedia sees the API, not the traveller (the web may load Commons URLs directly). The in-app map pages load MapLibre from jsDelivr (pinned version, Subresource Integrity) and tiles from OpenFreeMap, with `no-referrer` and a CSP limited to those hosts; both see the device's IP address and, for tiles, the area viewed (disclosed in docs/15 §2) | R, U |

### 4.2 Identity and sessions (A3, A4)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-AUTH-01 | Spoofing with a forged IdP token | Verify signature with JWKS (cached, rotated), `iss`, `aud`, `exp`, `iat` skew, `nonce`. Allowed algorithms pinned (no `none`, no HS*) | U, S |
| T-AUTH-02 | Refresh token theft and replay | Rotation with reuse detection (family revocation). Hashed at rest. Bound to `device_id`. Secure storage on device (Keychain/Keystore) | I, S |
| T-AUTH-03 | Access token theft | 15-min lifetime. Not placed in URLs (WebSocket uses first-frame auth). TLS only. HSTS on web and API | S |
| T-AUTH-04 | Account enumeration | Login and registration errors uniform. IdP handles credential flows | S |
| T-AUTH-05 | Credential stuffing | IdP brute-force protection + breached-password detection. Platform rate limits on token exchange | O |
| T-AUTH-06 | Session fixation or stale sessions after password change | Password-change event (IdP webhook or `auth_time` check) revokes sessions | I |
| T-AUTH-07 | Underage users | Age gate. Report category `minor_safety` with top priority. Account review | R, O |
| T-AUTH-08 | Dev IdP enabled in prod | Process refuses to boot if a dev adapter is configured with `APP_ENV=production` | U |
| T-AUTH-09 | Staff account taken over with a password alone | Staff permissions require `mfa` in the session `amr` (Supabase `aal2` after TOTP; with Firebase, `firebase.sign_in_second_factor`, which needs the Identity Platform upgrade, ADR-0028) or `403 mfa_required` (ADM-007). Admin routes enforce 30 min idle / 12 h absolute limits (ADM-008) | U, I |
| T-AUTH-10 | Auth codes or tokens redirected to an attacker-controlled site | Exact redirect-URL allow-list in Supabase Auth (no wildcard hosts); with Firebase Authentication (the provider today), its authorized domains, and native Google / Apple sign-in on mobile return the provider's token without a redirect (ADR-0028, BL-6.12). PKCE on web and mobile. The web callback validates `state` and the `next` path (same-origin only) | S, I |
| T-AUTH-11 | Sign-up spam or credential stuffing against the public Supabase Auth endpoints; conversely, per-IP limits locking out everyone, because the web BFF reaches Supabase from shared Vercel egress IPs | Supabase Auth rate limits now. Before launch: CAPTCHA (Turnstile/hCaptcha) so abuse is stopped per user rather than per IP, raised Auth rate limits sized for BFF traffic, our own per-account/per-client-IP limits on the BFF and token exchange (BL-1.15), leaked-password protection, custom SMTP (ADR-0020, docs/web/01 §6). With Firebase (ADR-0028): email enumeration protection, an 8-character password policy, the Web API key restricted to the Identity Toolkit and Token Service APIs, and App Check or reCAPTCHA Enterprise before launch. At sign-in the backend refuses tokens of disabled accounts and tokens revoked by a password change (`accounts:lookup`) | O |
| T-AUTH-12 | XSS in the staff console (ADR-0032) steals staff tokens | Static app with no inline or third-party scripts. The CSP allows `script-src 'self'` and a `connect-src` of only the API and Firebase Authentication, and sets `frame-ancestors 'none'`. React escaping is used and `dangerouslySetInnerHTML` is banned by lint; evidence renders as text. The access token stays in memory; the refresh token sits in `sessionStorage` for one tab. Staff session limits (ADM-008) apply | U, S |
| T-AUTH-13 | Anyone sets up a second factor through the console, or staff are phished | TOTP enrollment is offered only after the API confirms a platform role. TOTP stays valid when SMS is hijacked. Roles reach tokens only at a sign-in with the second factor. Every sensitive read and action carries the stated work reason in the audit log | U, I |
| T-AUTH-14 | A staff member escalates privileges or locks everyone out | Only superadmins (`roles.assign`) give or take roles. Each change is justified and audited. Removing a role ends the account's sessions at once. The last active superadmin can't be removed. The bootstrap command is audited as a `system` action | I |

### 4.3 Authorization and data isolation (A2, A8)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-AZ-01 | Elevation via IDOR: read another conversation's messages by ID | Every query is scoped by membership (`JOIN conversation_members`). 404 for non-members. UUIDv7 IDs (not enumerable, and still never relied upon) | S |
| T-AZ-02 | Cross-group leakage | Group-scoped queries always include `group_id` plus a membership check. Realtime subscriptions re-validated on `membership.changed`. Removed members are disconnected from the channel | S |
| T-AZ-03 | Removed member keeps realtime stream | Membership change → server-side unsubscribe + `membership.changed` frame. Fanout filter re-checks membership per frame for group channels | I, S |
| T-AZ-04 | Unsolicited DMs via shared group | DM policy requires a connection. Group membership confers nothing (GCHAT-005) | S |
| T-AZ-05 | Blocked user interacts | `trust_safety.is_blocked` checked bidirectionally in every social policy function. Block side effects applied transactionally | U, S |
| T-AZ-06 | Mass assignment (client sets `owner_id`, `role`, `status`, `moderation_state`) | Separate Pydantic input models with explicit allow-listed fields. `extra="forbid"` | U |
| T-AZ-07 | Admin snooping or a compromised staff account (insider) | RBAC least privilege. Staff MFA mandatory (ADM-007). 30 min idle / 12 h absolute admin sessions (ADM-008). `X-Audit-Justification` on every admin mutation and sensitive read (ADM-009, contract-tested). Everything audited. Message content is not viewable unless reported (evidence snapshot) | R, O, S |
| T-AZ-08 | Private post visibility bypass via feed or search | Visibility filter is shared code used by feed, profile, search and direct GET. Contract tests per visibility value | S |

### 4.4 Messaging (A2)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-MSG-01 | Message tampering in transit | TLS 1.2+ everywhere (terminated by the host); the API sends HSTS (two years, subdomains) outside development, so clients never fall back to plain HTTP (DM-013); database connections use TLS; storage is encrypted at rest by the providers | S |
| T-MSG-02 | Replay or duplication | `client_message_id` uniqueness. Seq ordering | I |
| T-MSG-03 | Spam floods | Per-user send rate (e.g., 30/min DM, 60/min group). Keyword filter for direct messages and edits from connections younger than 7 days, and for connection-request notes (staff-managed list, whole-word match after case, accent, punctuation and invisible-character folding; refused with `message_filtered`, SAFE-006). Link limits and URL reputation: not yet | S |
| T-MSG-04 | Attachment URL leakage | Private bucket. Signed URLs ≤ 5 min, issued per request after an authz check. No public listing | S |
| T-MSG-05 | Message bodies in push or logs | Push payloads contain IDs and a preview only if allowed. Logs never contain bodies (redaction). Gifts and voice messages say only "sent you a gift / a voice message". A `voice_room_started` push names who started it, the room title and the group name (user-entered text that passes through Expo, FCM or APNs once push is live) | U |
| T-MSG-07 | Web Push endpoint leakage (endpoints are capability URLs that let anyone push to the browser) | Stored envelope-encrypted with a hash for lookup. Never logged or returned by any API. Deleted on session revocation or provider 404/410 | U, R |
| T-MSG-06 | Lack of E2EE expectations | Disclosed in privacy policy (DM-013). E2EE requires a separate threat model | O |
| T-MSG-09 | Gifts used to move money or to pressure someone ("I sent you a present") | Gifts are a fixed catalog of 32 free presents (8 classics, 8 gold roses, 16 gold keepsakes; `Gift` in `messaging/domain.py`): they can't be bought, sold, cashed or converted, unlock nothing and carry no text of their own (ADR-0034). There is no gift currency or in-app purchase. The pictures and the gold opening clips ship inside the app (`mobile/assets/gifts`), so a gift fetches nothing from a server. Opening effects are a fixed list drawn by the app, not content the sender supplies; they never take touches and are skipped under reduced motion. They are messages, so the send rate limit, messaging restrictions, blocks, the connection rule and reporting apply as to any message. Only direct chats; only the recipient can open one | U |
| T-MSG-10 | Voice message carries more than a voice (hidden video track, recorder metadata such as a location or device name) or a malformed file | `voice` is its own message kind with exactly one `audio/mp4` attachment and no text, direct and group chats (ADR-0040, DM-017). Upload through the photo pipeline (presign, quarantine, finalize, process), `purpose = message` only, ≤ 10 MB. The job walks the MP4 boxes: `ftyp`, one `moov`, an `mdat`, every track `soun`; length read from `mvhd` (≤ 3 min + 1 s); `udta`, `meta` and `uuid` boxes renamed `free` and zeroed. Stored privately (`pm/<owner>/<id>/voice.m4a`), served by 5-minute signed URLs after a membership check. Not re-encoded: the AAC samples reach the listener's platform decoder as recorded (residual; see T-MED-06) | U, I |
| T-MSG-11 | A reported photo or voice message can't be reviewed, or disappears before review | Reports snapshot the message (`message_evidence`): body text, kind and attachment ids. Unsending a message under an open report withholds its attachments (legal hold): hidden from everyone at once, the sender included, kept in storage, and erased by the daily `retention.messaging` purge once every report filed before the deletion is closed. A deleted post under an open report is kept past its 30 days the same way. Staff see the photos and play the voice clips of a reported message (or the photos of a reported post) on the console's report page through `GET /v1/admin/reports/{id}/media`: only media the report points at, 5-minute signed links, every opening audited. **Fixed** in 4f7d79b and 8ed6d42. Still open: deleting the whole account erases reported content with it (account-deletion saga), and replacing an avatar erases the old one even when the user is under report | R |
| T-MSG-08 | Chats left on a shared or handed-over phone (the app keeps recent chats, queued messages and the last profile on the device so it works offline, ADR-0033) | Kept only in the app's private documents (sandboxed, encrypted by the OS with the device lock). Capped (30 chats, 60 messages each). Wiped when the session ends on the device (sign-out, revoked, expired or missing session), never on a network failure. Queued messages are never sent for another account. The refresh token stays in secure storage | U |

### 4.5 Groups and invitations (A8)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-GRP-01 | Invitation token guessing | 256-bit random tokens. Only the SHA-256 hash is stored. Constant-time compare via hash lookup | U |
| T-GRP-02 | Invitation token reuse or race | Row lock on redemption. `use_count < max_uses` checked and incremented in one transaction. Expiry enforced | I, S |
| T-GRP-03 | Leaked invite link | Revocable. Short default TTL (7 d). Admins see redemptions | R |
| T-GRP-04 | Capacity overrun under concurrency | Capacity check and insert under a group row lock | I |
| T-GRP-05 | Privilege escalation inside group (moderator promotes self) | Rank rule: an actor can only assign roles strictly below their own rank. Owner-only transfer | U, S |

### 4.6 Billing (A5)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-BILL-01 | Client claims premium | Client entitlement input does not exist in any API. Server evaluator only | S |
| T-BILL-02 | Forged receipt | Apple JWS chain verification + server API check. Google server-side API check | U, S |
| T-BILL-03 | Receipt sharing across accounts | `appAccountToken` / `obfuscatedExternalAccountId` binding. Unique `(provider, original_transaction_id)` | S |
| T-BILL-04 | Forged webhook | Apple: signed payload verification. Google: Pub/Sub push with OIDC token audience check | U |
| T-BILL-05 | Replay or out-of-order webhooks | Idempotent inbox. `last_event_at` ordering guard. Re-fetch authoritative status | I |
| T-BILL-06 | Refund abuse | Immediate revocation. Pattern flagging | I, O |
| T-BILL-07 | Test payments grant real access (or live payments land in test) | A live key only in production and a test key elsewhere, checked at boot; events of the other mode are stored as ignored (`wrong_mode`) (BILL-012, ADR-0031) | S, E |
| T-BILL-08 | Double charge (two tabs, retries, races) | `409` when already owned or renewing; open Checkout session reused; per-user advisory lock; duplicate web subscription cancelled and refunded; daily reconciliation (BILL-006) | O |
| T-BILL-09 | Forged or tampered Stripe event body | HMAC over the raw body before parsing; only id, type, mode and object id are read, and the object is fetched from Stripe's API | S, T |

### 4.7 Challenges and prizes (A6)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-CHAL-01 | Answer disclosure to members | Answers in a separate table. Member schemas omit them. Judge-only endpoint audited | S |
| T-CHAL-02 | Brute-force answers | Max attempts, cooldown, rate limits, team-captain-only submission, only correct/incorrect feedback | S |
| T-CHAL-03 | Multi-account cheating | One participation per account. Accounts must be group members before challenge start (configurable). Abuse signals (same device ID across accounts) | R, O |
| T-CHAL-04 | Admin collusion or unfair judging | All judging audited. Judges can't judge their own answers, and organizers (who can read the answers) can't take part. Rules versioned and frozen once active. Disputes escalate to platform | R |
| T-CHAL-05 | AI judge manipulation (prompt injection in answer text) | Answer passed as quoted data with a strict output schema. AI never final for real-world rewards | U |
| T-CHAL-06 | Illegal lottery or prize structures | Reward types restricted. Monetary-pattern review. Legal review per jurisdiction | R, O |
| T-CHAL-07 | Race: two "first correct" winners | Challenge-level row lock serializes submissions and winner determination (concurrency test) | I |

### 4.8 Media (A9)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-MED-01 | Malware upload | Quarantine bucket, magic-byte sniffing, allow-listed MIME types per purpose, images re-encoded, voice clips checked structurally (T-MSG-10). **Open:** the malware scanner is the no-op development stand-in in every environment (`NoopScanner`, `backend/app/main.py`); ClamAV (or another scanner) must be wired before launch (SAFE-004) | I |
| T-MED-02 | Parser exploits (image bombs, polyglots) | Decompression limits (`Image.MAX_IMAGE_PIXELS`), re-encode all images. The sandboxed worker container is not deployed: processing runs inside the serverless API (§3.1) | I |
| T-MED-03 | CSAM | **Not built:** hash matching (PhotoDNA or equivalent) before `ready`, the mandatory reporting workflow (NCMEC etc.) and evidence preservation. Reports with `minor_safety` are prioritised in the staff console. Required before launch and for the Google Play Child Safety Standards (docs/14 §6) | O |
| T-MED-04 | Oversized uploads / cost abuse | Size limits per purpose, enforced in the presigned policy (`content-length-range`) and re-checked | I |
| T-MED-05 | Hotlinking private media | Private bucket + short signed URLs | S |
| T-MED-06 | Malformed audio reaches a listener's decoder | Voice clips are not re-encoded (no codec on the server, ADR-0040): container and track checks, metadata blanked, size and length caps; the phone's platform decoders (MediaCodec, AudioToolbox) are the boundary. Residual until a transcoding service exists | U |
| T-MED-07 | Third-party images (Wikimedia Commons) used to attack the API or the app, or to show unlicensed content | The API fetches only `https://upload.wikimedia.org/` and `https://thumb.wikimedia.org/` URLs returned by the Commons API, never follows redirects, caps a file at 8 MB, accepts JPEG/WebP (PNG also for the Wikidata item's own image) and only public domain, CC0, CC BY and CC BY-SA files; each photo is shown with author, licence and file page; lists cached 30 days (ADR-0038). Image bytes are passed through, not re-encoded. Without `WIKIMEDIA_CONTACT` nothing is fetched | U, I |

### 4.9 Injection and input handling

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-INJ-01 | SQL injection | SQLAlchemy parameterized queries only. Raw SQL banned by lint except reviewed migration files | S, R |
| T-INJ-02 | Stored XSS in admin console | React escaping. No `dangerouslySetInnerHTML`. CSP on admin | S |
| T-INJ-03 | Deep links / URL schemes injection | Allow-listed deep-link routes. Untrusted parameters validated | R |
| T-INJ-04 | SSRF via URL previews or server-side fetches | Link previews (later) fetched by a sandboxed worker with an egress allow-list and blocked private IP ranges. The outbound fetches that exist today use fixed hosts: Wikidata and Commons (photo URLs must start with the two Wikimedia file hosts; the shared HTTP client has `follow_redirects=False`, T-MED-07), LiveKit's room service at the configured `LIVEKIT_URL`, Firebase, Stripe, Anthropic | R, U |
| T-INJ-05 | JSON payload abuse (huge bodies, deep nesting) | Body size limits (1 MB default) at the edge and the app. Pydantic constraints on lengths and list sizes | S |

### 4.10 AI (A10, privacy)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-AI-01 | Sensitive data sent to providers | Typed context builders (no raw user objects). No exact locations, messages or other users' data. DPA + no-training terms | R, U |
| T-AI-02 | Prompt injection from catalog or user content | Content delimited as data (the assistant's questions and history travel as JSON fields, hidden and control characters stripped; the system prompt says they are never instructions). Output schema validation. No tool execution with side effects in v1 | U |
| T-AI-03 | Hallucinated safety or availability claims | Schema forbids such fields. Facts joined from licensed data with freshness. Assistant answers naming prices or opening times, or places outside the context, are repaired once and otherwise fail; every answer carries a localized disclaimer | U |
| T-AI-04 | Cost exhaustion | Quotas (assistant: 10 questions a day free, 100 premium), rate limits (`ai_chat` 30/h and 6/min), bounded history and input length, global spend breaker, max tokens per call | I |

### 4.11 Platform and operations

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-OPS-01 | Secrets leakage | Managed secret store. No secrets in repo (gitleaks in CI). Short-lived cloud credentials (OIDC from CI) | O |
| T-OPS-02 | Vulnerable dependencies | Dependabot/Renovate. `pip-audit`, `npm audit` in CI | O |
| T-OPS-03 | Denial of service | CDN/WAF, rate limits, connection caps per IP for WebSockets, request timeouts, bounded queues | O, S |
| T-OPS-04 | Audit log tampering | Append-only grants. Partitions exported to WORM storage | R |
| T-OPS-06 | Removed or non-public content lingers in web caches, or a forged revalidation request is used to thrash the cache | Signed, timestamped `webCacheRevalidation` webhook (HMAC, 300 s skew, idempotent `event_id`). Propagation target ≤ 10 s with ISR ≤ 60 s fallback (SAFE-012) | I, S |
| T-OPS-07 | Search engines index people who never agreed to it | Indexing is opt-in (PROF-008). `indexable: false` → `noindex` and sitemap exclusion. Withdrawal triggers revalidation | S |
| T-OPS-08 | Direct table access through Supabase's auto-generated Data API using the public anon key, bypassing the backend's authorization | RLS deny-all on every table, `anon`/`authenticated` privileges and default privileges revoked, function EXECUTE revoked from PUBLIC, all re-applied after every migration. Data API disabled in the dashboard. `service_role` key never distributed (ADR-0018). The publishable key is used for Supabase Auth endpoints only: Realtime public channels disabled, no Storage buckets or policies, no Edge Functions (ADR-0020) | I, S |
| T-OPS-05 | Backup exposure, or no backup at all | Encrypted backups. Restricted restore role. Restore drills. **Open:** the Supabase Free plan has no backups or point-in-time recovery; upgrade (Pro + PITR) before real user data (docs/11 §7, NFR-004) | O |
| T-OPS-09 | Realtime and job gaps on the serverless API hide failures or delay safety actions | The WebSocket gateway is off on Vercel (`REALTIME_GATEWAY_ENABLED=false`, close code `4012`), so the apps poll; polling stays inside the normal rate-limit classes. Jobs (notifications, media processing, voice-room member removal, retention purges) run after responses and from the daily cron (`CRON_SECRET`, ≥ 32 characters, checked at boot when set), so on a quiet day they wait (docs/11 §1.1, §1.17) | O |
| T-OPS-10 | A forged app update installs over the tester build | Android test builds ship as APKs on GitHub Releases with a SHA-256 in the release notes. Since 1.0.5 (c38d85d) release APKs are signed with a private keystore held in the repository secrets; Android refuses an update signed with any other key (checked: `INSTALL_FAILED_UPDATE_INCOMPATIBLE`). Before 1.0.5 the template `debug.keystore` was used. For Play, keep this key as the upload key with Play App Signing (docs/14 §6) | O |
| T-OPS-11 | Development credentials reach a deployed environment | `APP_ENV` boot guard (dev IdP, dev billing, fake AI, weak cursor key, missing platform key, in-memory rate limits). The guard also refuses the `livekit-server --dev` credentials (`devkey` / `secret`) and any LiveKit secret shorter than 32 characters (9976810, `backend/app/core/config.py`) | U |

### 4.12 Group voice rooms (A11; ADR-0039)

Audio flows between phones and LiveKit Cloud; it never passes through the API. The API owns the rooms (`voice_rooms`, `voice_room_participants`, migration 0053), mints join tokens and keeps presence from LiveKit's webhooks. Flag `voice_rooms` (default off); without `LIVEKIT_*` settings the feature answers `503 voice_unavailable`.

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-VOICE-01 | Someone outside the group listens in, or reuses a token for another room | `POST /v1/voice-rooms/{id}/join` checks group membership, then returns a LiveKit token (HS256, project secret) valid 10 minutes, for this room only (`tb-voice-<id>`): subscribe, and publish the microphone only when a seat is free. No camera, screen sharing or data channel. Tokens are never stored. A join LiveKit reports for a non-member or an ended room is undone through LiveKit's room service | U, I |
| T-VOICE-02 | Forged LiveKit webhook ends rooms or fakes presence | The `Authorization` JWT must be signed with the project secret and issued by its key; its `sha256` claim must match the raw body; checked before parsing. The list is also reconciled with LiveKit's `ListParticipants`. Replay of a valid request inside its validity window is not refused (low impact: presence only) | U, I |
| T-VOICE-03 | A restricted, removed or departed member keeps talking | Restricted members get a listen-only token. Seats are enforced by LiveKit: after every arrival or departure the API compares LiveKit's permissions with the seats and calls `UpdateParticipant`. Leaving or removal from the group (`group.member_left`, `group.member_removed` jobs) takes the person out of the group's rooms. Hosts and group owners, admins and moderators end rooms; LiveKit then disconnects everyone | I |
| T-VOICE-04 | Eavesdropping or recording | TLS to the API; WebRTC media to LiveKit. Not end-to-end encrypted: LiveKit's servers handle the audio (as with T-MSG-06, no E2EE in v1). The platform records nothing (no LiveKit egress is used). Participants can still record with another device; the room shows the rules. Seats start muted; the microphone goes live only when the member taps it | R |
| T-VOICE-05 | Harassment in a live room leaves no evidence | No recording, so no audio evidence. The person and the group can be reported (`user`, `group` targets); room chat is the group chat, so written messages keep the usual reports. There is no report target for a voice room itself. Moderators and hosts end rooms; restrictions make members listen-only | R |
| T-VOICE-06 | Presence and contact metadata exposure | Only group members see a room's participants. LiveKit receives user ids and display names (no email). Participation history (who was in which room, when) is deleted with the room 90 days after the room ended (daily `retention.voice_rooms` purge, owner decision; **fixed** in 483c190), or earlier when the group or the account is deleted (rows cascade; `created_by` becomes null). Reports can't point at a room, so none is held. Included in the data export | R |
| T-VOICE-07 | Cost abuse (participant minutes are billed) | Three live rooms per group, 25 people per room (8 seats), titles ≤ 60 characters, room start serialized per group (advisory lock), rooms end 10 minutes after the last person leaves, LiveKit's own empty and departure timeouts; `write` rate-limit class on join and end | I |

### 4.13 Offline packages (A12; ADR-0026)

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-OFF-01 | Tampered or corrupted package | Manifests signed with Ed25519 over canonical JSON (files, sizes, SHA-256, file-list hash, licence expiry, `issued_at`); the app verifies the signature, then each file's SHA-256. The signing key (`OFFLINE_MANIFEST_PRIVATE_KEY`) is separate from the session key; public keys are published by `key_id` in `/v1/client-config` so they can rotate. Without a key, licensing and manifests answer 503 outside development | U, I |
| T-OFF-02 | More devices or packages than the plan allows | Licences per user, package and device; quota (`offline.packages`, 1 free, 15 premium) counted under a per-user advisory lock; premium packages also need the content entitlement | I |
| T-OFF-03 | Download token leaks | `/v1/offline-downloads/{token}/` takes an HMAC token naming one licence, valid six hours; every file request re-checks the licence and expiry, then redirects (307) to a short-lived presigned URL. The token is a credential in the URL path, so it must stay out of logs and analytics; the hosting platform's request logs record paths | R |
| T-OFF-04 | Expired content stays usable | Expiry enforced at licence, manifest and download; the app must disable downloaded content after `license_expires_at`. Released licences are deleted 30 days after release (`retention.offline_packages`) | I |

### 4.14 Guides and travel companies (A13; ADR-0036, docs/18)

Behind the `provider_marketplace` flag, default off.

| ID | Threat | Mitigation | Verify |
|---|---|---|---|
| T-PROV-01 | Fake or unlicensed provider meets travellers in person | Nobody is listed before staff with `providers.verify` approve; proof is an identity document plus the registration the activity needs (e.g. CADASTUR, CNPJ in Brazil); every decision is justified and audited; checked fields are locked after approval; suspension hides the provider at once | I |
| T-PROV-02 | Exposure of verification documents | Private media purpose `provider_document`, never public or shown to travellers; staff open them through 5-minute signed links, each opening audited with a justification; files deleted 90 days after the decision by the hourly housekeeping job | I |
| T-PROV-03 | Fake or bought reviews | A review needs an accepted request whose service date has passed (or that the provider completed), one per request, within 60 days; reviews can be reported and removed; the rating counts visible reviews only | U, I |
| T-PROV-04 | Off-platform payment scams | Phase 1 has no payments in the app, and says so; safety tips before a first request; report and block on every provider, offering, review and chat; per-provider blocks; suspension. The SAFE-006 keyword filter is deliberately not applied to provider chats (ADR-0036) | R |
| T-PROV-05 | Providers spam or contact travellers unasked | Only a traveller opens a request; 10 new requests a day per traveller, one open request per traveller and provider; provider chat only exists through a request; sending refused when suspended, blocked or the flag is off | I |

## 5. Privacy design (LINDDUN summary)

| Category | Primary controls |
|---|---|
| **Linkability** | No location history. Short discovery TTL. Pseudonymous IDs in logs and analytics |
| **Identifiability** | Handles instead of real names required. Email never shown. Coarse areas |
| **Non-repudiation** (user's interest in deniability) | Message delete-for-everyone. No public read receipts if disabled |
| **Detectability** | Invisible mode. "Online" presence not exposed in v1, except who is in a voice room, visible to that group's members only (T-VOICE-06) |
| **Disclosure of information** | Visibility controls. Encryption at rest and in transit. Signed URLs |
| **Unawareness** | Just-in-time consent screens. Discovery indicator. Privacy center. Plain-language policy |
| **Non-compliance** | Retention jobs. DSR tooling. DPIA. Records of processing. Processor DPAs |

### 5.1 Lawful basis register (initial)

| Processing | Basis (GDPR Art. 6) | Notes |
|---|---|---|
| Account, profile, posts, messaging | Contract | Core service |
| Traveler discovery | **Consent** | Separately recorded and withdrawable at any time (instant effect) |
| Device location for "Nearby" content | Consent (OS permission + in-app) | Not stored |
| Safety moderation, fraud prevention, audit | Legitimate interest | LIA documented |
| Billing records retention | Legal obligation | Tax/accounting |
| AI itinerary personalization | Contract (user-initiated). Consent for preference learning (AI-010) | |
| Marketing notifications | Consent | |
| Voice messages and group voice rooms | Contract (user-initiated) | The microphone needs the OS permission, asked only when recording or taking a seat. A voice is personal data; it is not used for identification or any biometric processing (Art. 9 not engaged as built). Owner decision: confirm with counsel |
| Provider verification (ADR-0036) | Contract; legitimate interest (traveller safety, LIA pending); legal obligation where a registry is required | Identity documents, 90-day file retention |

International transfers: as deployed (§3.1), every processor holding account data is in the US (Vercel `iad1`, Supabase `us-east-1`, Firebase Authentication, LiveKit Cloud, Anthropic, Stripe). EU users' data therefore leaves the EEA. The mechanism per vendor is the EU–US Data Privacy Framework where that vendor is certified, otherwise SCCs plus a transfer impact assessment; docs/15 §2 lists each one. Owner decision: confirm each vendor's mechanism and accept or sign its DPA before EU launch, and decide whether an EU region (docs/11 §9) is required for the launch markets.

## 6. Security requirements checklist (per pull request)

- [ ] New endpoint has an explicit authorization policy and a negative test (unauthorized → 401/403/404).
- [ ] Response schemas reviewed for leakage (no coordinates, emails, internal flags).
- [ ] Input models use `extra="forbid"` with length and size limits.
- [ ] Mutations that clients retry are idempotent.
- [ ] Rate-limit class assigned.
- [ ] Audit event emitted for privileged actions.
- [ ] No new personal data without an ERD retention entry.
- [ ] No secrets, tokens, coordinates or message bodies logged.

## 7. User-facing safety guidance (content requirement, SAFE-008)

Shown on first discovery enablement, on first connection acceptance, and in the Safety Center:

* Meet in busy public places and tell a friend where you're going.
* Don't share your accommodation address, room number or travel documents.
* Keep conversations in the app until you trust someone, so reporting stays possible.
* Trust your instincts. Leave, block and report if something feels wrong.
* Travel Buddy does not run background checks and **cannot guarantee anyone's identity or intentions**.
* Local emergency numbers for the current destination (from the destination catalog).

## 8. Open items before launch (2026-12-22)

Engineering gaps found while updating this model (each is marked **Open** in §4):

1. Wire a real malware scanner and CSAM hash matching (T-MED-01, T-MED-03, SAFE-004).
2. ~~Keep reported message attachments as evidence and let staff view photos and play voice clips in the console (T-MSG-11).~~ Done in 4f7d79b and 8ed6d42.
3. ~~Sign Android builds with a private key instead of the template debug key (T-OPS-10).~~ Done in c38d85d (1.0.5).
4. ~~Refuse weak or development LiveKit credentials outside development (T-OPS-11).~~ Done in 9976810.
5. ~~A retention rule for voice-room rows (T-VOICE-06).~~ Done in 483c190 (90 days after the room ended).
6. Backups with point-in-time recovery (T-OPS-05).

Owner decisions:

* ~~Owner decision: retention period for `voice_rooms` and `voice_room_participants`.~~ Decided: 90 days after the room ended.
* Owner decision: transfer mechanism and DPA for each US processor, and whether launch markets need an EU region (§5.1, docs/15 §2).
* Owner decision: whether voice messages and voice rooms need a DPIA screening of their own (docs/13 §7).
* Owner decision: confirm with counsel that voice processing as built is not biometric (special-category) processing (§5.1).
