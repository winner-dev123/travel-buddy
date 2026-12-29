# 11 — Infrastructure and Deployment Plan

| | |
|---|---|
| **Status** | Draft v1.0 — Phase 0 |
| **Principle** | Managed services where practical. Cloud vendor kept configurable until deployment constraints are final (PRD Q-8). The Terraform layout is vendor-neutral at the module interface; the first concrete implementation targets AWS as the reference, and GCP/Azure equivalents are listed |

## 1. Environments

| Env | Purpose | Data | Deploy trigger |
|---|---|---|---|
| `local` | Developer loop | Synthetic | `docker compose up` |
| `ci` | Automated tests | Synthetic, ephemeral | Every push / PR |
| `preview` (Phase 1+) | Per-PR full stack | Synthetic seed | PR label `preview` |
| `staging` | Release candidate, store sandbox, IdP test tenant | Synthetic + test accounts | Merge to `main` |
| `production` | Live | Real | Manual approval of a tagged release |

### 1.0 Platform: Firebase and Railway (ADR-0028)

The platform is moving from Supabase and Vercel (ADR-0018, 0019, 0020) to the owner's Firebase project and Railway. The code supports both until the cutover: set the Firebase variables and the backend trusts both issuers, and the apps choose their provider from build configuration.

**Firebase console** (project on the **Blaze** plan; region `us-east4` (Northern Virginia) throughout, next to Railway US East):

1. **Authentication → Sign-in method:** enable *Email/Password*.
   * **Settings:** password policy at least 8 characters; *Email enumeration protection* on; add the web domain to *Authorized domains*.
   * **Templates:** set the sender name and, later, the custom email domain.
   * **Staff MFA (ADM-007):** upgrade to *Identity Platform* and enable TOTP.
2. **Project settings → General:** copy the project ID and the **Web API key**.
   * In Google Cloud console → APIs & Services → Credentials, restrict that key to the *Identity Toolkit API* and *Token Service API*.
   * Add an Android app with the package name from `mobile/app.json` and download `google-services.json` (needed for FCM).
3. **Cloud SQL** (Google Cloud console):
   * Enable the *Cloud SQL Admin API*.
   * Create a PostgreSQL 16 instance in `us-east4`. Start with the smallest Enterprise shared-core tier; backups on; point-in-time recovery on before real users (NFR-004).
   * Create database `travelbuddy` and user `travelbuddy` with a generated password.
   * Note the *instance connection name* (`project:region:instance`).
4. **Service account** (IAM → Service accounts):
   * Create `travelbuddy-api` with the roles *Cloud SQL Client* and *Firebase Authentication Admin*.
   * Create a JSON key. It is a secret: it goes only into Railway variables.
5. **Cloud Storage:**
   * Create buckets `<project>-media-quarantine` and `<project>-media-private` (private, uniform access) and `<project>-media-public` (grant `allUsers` the *Storage Object Viewer* role).
   * Settings → Interoperability: create an **HMAC key** for the service account.
6. **FCM:** Project settings → Cloud Messaging. Generate the FCM V1 service account key and upload it to EAS (§1.9).

**Railway** (one project, region US East, from the GitHub repository):

| Service | Settings |
|---|---|
| `api` | Root directory `backend`; builder Dockerfile; pre-deploy command `alembic upgrade head`; health check path `/health/live`; public domain (later `api.<domain>`) |
| `worker` | Same repository and root directory; start command `python -m app.worker`; no public domain; restart on failure |

Railway's config-as-code files are deprecated (new services can't use them), so these settings live in the dashboard.

**Variables** for both services (Railway shared variables):

* **Database:**
  * `DATABASE_URL=postgresql+asyncpg://travelbuddy:<password>@/travelbuddy`
  * `DATABASE_CLOUD_SQL_INSTANCE=<project>:us-east4:<instance>`
  * `GOOGLE_SERVICE_ACCOUNT_JSON=<key JSON>`
* **Identity:** `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`.
* **Media:**
  * `MEDIA_S3_ENDPOINT=https://storage.googleapis.com`, `MEDIA_S3_REGION=auto`;
  * `MEDIA_S3_ACCESS_KEY_ID` and `MEDIA_S3_SECRET_ACCESS_KEY` (the HMAC key);
  * `MEDIA_QUARANTINE_BUCKET`, `MEDIA_PRIVATE_BUCKET`, `MEDIA_PUBLIC_BUCKET`;
  * `MEDIA_PUBLIC_BASE_URL=https://storage.googleapis.com/<project>-media-public`.
* **The rest of the existing staging set:** `APP_ENV`, `CURSOR_SIGNING_KEY`, `PLATFORM_JWT_PRIVATE_KEY`, `REFRESH_TOKEN_DERIVATION_KEY`, `PUBLIC_SITE_URL`, `CORS_ALLOWED_ORIGINS`, `FEATURE_FLAGS` and so on.

The worker makes the cron tick and after-response ticks unnecessary (§1.1): leave `CRON_SECRET` and `JOBS_INLINE_AFTER_RESPONSE` unset there.

**Apps:**

* **Mobile:** set `EXPO_PUBLIC_FIREBASE_API_KEY`, and `EXPO_PUBLIC_IDENTITY_PROVIDER=firebase` (or leave it unset). The APK workflow takes `identity_provider=firebase` and `firebase_api_key`.
* **Web:** the web workstream switches its BFF adapter.

**Live state (2026-11-10):** the Railway staging API is at https://api-production-9dfc555a.up.railway.app, and the worker is running jobs.
* **Database (ADR-0029):** Supabase PostgreSQL on the free plan, through the session pooler (`:5432`, `?ssl=require`, pools API 3 + 2, worker 3). The temporary Railway PostGIS service was removed. On the first tick the worker relayed the 44 events stuck since the Vercel API.
* **Photos (ADR-0029):** Supabase Storage through the S3 endpoint.
  * Buckets `media-quarantine` (private) and `media-public` (public), each for JPEG, PNG and WebP up to 25 MB.
  * The `railway-api` S3 access key is in Railway variables only.
  * Verified: upload, processing to WebP, and the public URL.
* **Sign-in:** it trusts Firebase Auth of `travel-buddy-tb` (`FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY`), and still Supabase (`OIDC_ISSUERS`) during the switch.
* **Account deletion:** `GOOGLE_SERVICE_ACCOUNT_JSON` holds the key of service account `travelbuddy-api`, which has only the *Firebase Authentication Admin* role.
* **Firebase:** email/password, an 8-character password policy and enumeration protection are on, and the Android and web apps are registered. Cloud SQL and Cloud Storage are not used (ADR-0029), so Firebase stays on the free Spark plan.
* **Feature flags:** they are enforced by the API (BL-6.10). Staging turns on every feature the apps use; video posts, public groups and join requests stay off. Production's set is decided at launch.
* **Deploys:** `railway up --service api|worker` from `backend/` (`.railwayignore` keeps tests and local files out).
* **Loaders:** they run from a workstation through the PostGIS TCP proxy, because `railway ssh` needs a registered SSH key.
* **IP-to-city data (ADR-0030):** the image downloads DB-IP "IP to City Lite" (CC BY 4.0, about 130 MB) at build time and sets `IP_GEOLOCATION_DB`. It refreshes with every rebuilt image. If the download fails the build goes on without it, and `GET /v1/users/me/approximate-location` answers 422 until the next build.
* **Maps:** the Companions map loads MapLibre GL JS from jsDelivr (pinned, with Subresource Integrity) and tiles from OpenFreeMap. Neither needs a key or a variable.
* **Catalog:** Finland, Helsinki and Kallio were added to the launch catalog on 2026-11-11 (44 destinations).
* **Payments (ADR-0031):** staging uses Stripe **test mode** only. The checklist is in §1.14.

**Cutover:**

1. Deploy both Railway services and confirm that `/health/ready` answers and the worker logs ticks.
2. Run the seed commands against Cloud SQL (docs/16).
3. Point the apps at the Railway API.
4. Then remove the Supabase variables and the Vercel API project (BL-6.11).

### 1.1 Background jobs on the serverless staging API (ADR-0019)

On Railway (§1.0) the `worker` service runs the queue continuously, and nothing below is needed. This section applies while staging still runs on Vercel.

Vercel functions cannot host the long-running `worker` role, so on staging the job queue (ADR-0004) is advanced by:

1. **After-response tick** (`JOBS_INLINE_AFTER_RESPONSE=true`): a request that recorded outbox events runs a short bounded tick (`JOBS_INLINE_BUDGET_SECONDS`, default 2 s) after its response. This meets the ≤ 10 s web cache purge target in the common case.
2. **Scheduler tick**: `GET|POST /internal/jobs/tick` with `Authorization: Bearer $CRON_SECRET` picks up retries and anything the inline tick missed. On Vercel Hobby, Cron runs at most daily, so retries can wait until the next request that records events or the next scheduled tick. `backend/vercel.json` schedules it daily at 03:00 UTC; Vercel sends the bearer token once `CRON_SECRET` is set on the project (until then the endpoint answers 404). Each tick also enqueues due periodic tasks (daily retention purges, BL-1.18).

Production runs `python -m app.worker` as its own process (always-on), so neither trigger is needed there. Retries are scheduled with the database clock, so any mix of triggers and workers is safe (`SKIP LOCKED`).

### 1.2 Rate limiting on serverless (ADR-0021)

With no `REDIS_URL`, `RATE_LIMIT_STORE=auto` counts in PostgreSQL (UNLOGGED `rate_limit_counters`). Production should set `REDIS_URL`. Settings:

| Variable | Default | Notes |
|---|---|---|
| `RATE_LIMIT_STORE` | `auto` | `redis`, `postgres`, `memory` (development), `disabled` (tests). Staging and production refuse `memory`/`disabled` |
| `RATE_LIMITS` | `{}` | JSON overrides per bucket, e.g. `{"write": "200/60", "contact": "20/86400,5/60"}`. Unknown buckets fail at boot |
| `TRUST_PROXY_HEADERS` | on when `VERCEL=1` | Use the edge's `X-Real-IP`/`X-Forwarded-For` as the client IP |
| `CLIENT_IP_FORWARDING_SECRET` | unset | ≥ 32 chars, same value on the API and the web BFF. Lets the BFF forward the browser IP (`X-TB-Client-IP`); without it, anonymous web traffic shares the BFF's egress IP quota |

### 1.3 Account deletion (BL-1.17)

With Firebase (ADR-0028), `FIREBASE_PROJECT_ID` plus `GOOGLE_SERVICE_ACCOUNT_JSON` (role *Firebase Authentication Admin*) lets the saga delete the Firebase account. Accounts of either provider are handled while both are configured. Production has it since 2026-12-28 (a key of service account `travelbuddy-api`, stored as a sensitive value). Without it, a deleted account's Firebase sign-in record stays, and the job finishes with the warning `idp_account_not_deleted` without trying again.

Web payments: with `STRIPE_SECRET_KEY` set, a deletion request stops the account's web subscriptions from renewing, and the erasure deletes its Stripe customer (docs/07 §6). The restricted key needs write access to Subscriptions and Customers.

`SUPABASE_SECRET_KEY` (server-only; a `sb_secret_…` key or the legacy `service_role` JWT) lets the deletion saga delete the Supabase Auth user once an account's 30-day grace ends. Without it, our data is still erased and the job logs `idp_account_not_deleted`. The saga runs from the hourly periodic task, so on staging it needs the cron tick (`CRON_SECRET`) or after-response ticks.

### 1.4 Media storage (BL-1.08, ADR-0022)

Without storage settings, uploads answer `503` and everything else works. With Firebase (ADR-0028), use Cloud Storage through its S3-compatible XML API (§1.0, step 5): endpoint `https://storage.googleapis.com`, region `auto`, an HMAC key, and `MEDIA_PUBLIC_BASE_URL=https://storage.googleapis.com/<public bucket>`. To enable uploads on Supabase Storage instead:

1. Storage → create bucket `media-quarantine` (**private**, file size limit 25 MB, allowed types `image/jpeg,image/png,image/webp`) and bucket `media-public` (**public**).
2. Storage → S3 connection → create an access key pair.
3. Set on the API project: `MEDIA_S3_ENDPOINT=https://<ref>.supabase.co/storage/v1/s3`, `MEDIA_S3_REGION=<project region>`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`, `MEDIA_PUBLIC_BASE_URL=https://<ref>.supabase.co/storage/v1/object/public/media-public`. Message photos are stored privately in the quarantine bucket under `pm/` (or in `MEDIA_PRIVATE_BUCKET` if set; keep it private) and served through 5-minute presigned URLs.

Processing runs as a job (worker, cron tick or after-response tick).

In development, storage lives in the API's memory unless `MEDIA_LOCAL_DIR` names a directory: then the API and the worker share the files and they survive restarts (the worker only processes uploads with S3 or a shared directory). Set `MEDIA_LOCAL_BASE_URL` to the address the app reaches the API at (for an emulator with `adb reverse`, `http://127.0.0.1:8000`).

Place and destination photos (ADR-0038) come from Wikimedia Commons, and Wikimedia asks clients to name themselves: set `WIKIMEDIA_CONTACT` to the operator's website or contact address. It goes into the `User-Agent` of the API's requests to Wikidata and Commons. Without it, places and destinations have no photos. Destinations find their photos through `destinations.wikidata_id`, which the catalogue seeder writes from `launch_destinations.json` and the world loader from GeoNames: after deploying migration 0052, re-run the seeder (`python -m app.modules.destinations.seeding`). The API passes the images to the app, so they count toward its bandwidth.

Place opening hours (DEST-003) come from OpenStreetMap: on the first view of a place's hours, `GET /v1/places/{id}/opening-hours` looks up the OSM element with the place's Wikidata item through QLever's OSM endpoint (`qlever.dev/api/osm-planet`), or the public Overpass API within 1 km when QLever can't be read (overpass-api.de answered 406 and the other public mirrors 504 on 2026-12-25), and keeps the answer 14 days in `place_opening_hours` (migration 0062). It is on wherever `WIKIMEDIA_CONTACT` is set, which also goes into the `User-Agent`. While Overpass is down the cache is served, or empty hours the first time. No key is needed.

Group voice rooms (ADR-0039) run on LiveKit Cloud. Create a LiveKit Cloud project, then set `LIVEKIT_URL` (the project's `wss://…livekit.cloud` URL), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` (an API key pair from the project's settings; the secret is a secret) on the API and the worker, and turn on the `voice_rooms` flag. In the project's webhook settings, add `https://<api host>/v1/voice-rooms/webhooks/livekit`, signed with the same key. Without the settings, voice rooms answer `503 voice_unavailable`. Migration 0053 adds `voice_rooms` and `voice_room_participants`. For local testing, `livekit-server --dev` listens on `ws://127.0.0.1:7880` with the key `devkey` and secret `secret`.

**Editorial photos (BL-1.23, DEST-007).** `backend/app/modules/social/seed/editorial_photos.json` names one openly licensed Wikimedia Commons photo per editorial post, with its author, licence and source page. After the editorial seed, run `python -m app.modules.social.editorial_photos fetch DIR` (downloads with curl, since Commons refuses Python's HTTP clients) and then `python -m app.modules.social.editorial_photos load DIR`. The load stores each photo through the upload pipeline as rights-verified editorial media, keeps the credit (the apps show it under the photo and link to the source page), gives the editors' account its compass avatar, and skips posts that already have a photo.

### 1.5 AI itineraries (BL-4.02, ADR-0024)

Without `ANTHROPIC_API_KEY`, staging and production answer `503 ai_unavailable` for AI requests and everything else works. To enable them:

1. Create an API key in the Anthropic console, with a monthly spend limit for the workspace.
2. Set on the API project (and on any worker): `ANTHROPIC_API_KEY`, plus `AI_DAILY_BUDGET_USD` (the server's own daily spend breaker, default 25). `AI_ITINERARY_MODEL` (default `claude-opus-5-5`) and `AI_ITINERARY_EFFORT` (default `medium`) are optional.
3. Generations run as jobs. On the serverless API, set `JOBS_INLINE_AFTER_RESPONSE=true` so a generation starts right after its request, and allow a function duration long enough for one provider call (about 60 to 180 s). The daily cron alone would leave generations pending until they fail after 30 minutes.

### 1.6 Places catalog (BL-4.01, ADR-0025)

Places come from OpenStreetMap through the public Overpass API. Load or refresh a destination with `python -m app.modules.destinations.place_ingestion --destination portugal/lisbon` (optional `--radius` metres, `--limit`, or `--file` for a JSON document), run against the target database. Ingestion is idempotent and keeps editorial takedowns. Refresh at least every 180 days, after which place data is flagged as stale. Keep runs occasional: the public Overpass instance is rate-limited.

World gazetteer (ADR-0035): after migration 0049, load the towns and tourist places shipped in `app/modules/destinations/seed/` with `python -m app.modules.destinations.world_catalog load` against the target database (about a minute; idempotent, run again after every rebuild). To rebuild the files, download the GeoNames dumps (`cities5000.zip`, `countryInfo.txt`, `admin1CodesASCII.txt`, `alternateNamesV2.zip` from download.geonames.org/export/dump) into one folder and build the cities once (`… world_catalog build --geonames DIR`, which records each town's Wikidata item). Then write the Wikidata queries with `… world_catalog queries QDIR` (famous `<class>.rq`, local `<class>.local.rq`, town names `towns-NNN.rq`), fetch each into a `.json` of the same name from query.wikidata.org with curl (`Accept: application/sparql-results+json`; POST for the long town queries), run `… world_catalog build --geonames DIR --wikidata WDIR` and commit the two `.jsonl.gz` files (the build is byte for byte reproducible).

### 1.7 Guides and audio tours (BL-4.07)

Editorial content is published with `python -m app.modules.guides.seeding --file <document.json>` (default: the launch guides), run against the target database. The loader validates every section before writing, publishes each guide or tour by `(destination, locale, slug, version)`, retires older versions and updates `destinations.has_guides`. Re-running is safe.

### 1.8 Offline packages (BL-4.08, ADR-0026)

Offline downloads need shared S3-compatible storage (section 1.4) and a manifest signing key:

1. Generate a key with `openssl genpkey -algorithm ed25519` and set `OFFLINE_MANIFEST_PRIVATE_KEY` (PEM) and `OFFLINE_MANIFEST_KEY_ID` (for example `offline-1`) on the API project. The public key appears in `GET /v1/client-config` under `offline_manifest_keys`. To rotate, publish the new key id, then switch the private key.
2. Build packages with `python -m app.modules.guides.packaging --destination <path>` against the target database and storage, after publishing or updating guides.

Without the key, licensing and manifests answer 503 and listing still works.

**Map regions (ADR-0041).** `--map` also builds a `map_region` package for the destination (`--map-only` builds only that). It reads the newest Protomaps daily build by HTTP range requests (no download of the planet) and writes the area's tiles, two styles, glyphs and MapLibre GL JS into the pack:

- the area is the destination's boundary envelope, else a box around its centroid; `--bbox w,s,e,n` overrides it, `--max-zoom` (10 to 15) lowers the detail. Countries and regions get no map pack;
- `PROTOMAPS_BUILD_URL` (default `https://build.protomaps.com/{date}.pmtiles`; the command tries today and up to 7 days back) can point at a pinned copy or our own extract when the daily builds are unavailable. `MAP_GLYPHS_URL` (default the Protomaps basemaps-assets fonts), `MAP_PACK_MAX_ZOOM` (15) and `MAP_PACK_MAX_TILES` (6000) are optional;
- the command needs outbound HTTPS to build.protomaps.com, protomaps.github.io and cdn.jsdelivr.net, so run it from a workstation or CI against the target database and storage, not from the serverless API. Rebuild a city's map every few months (OpenStreetMap changes) with the same command: a newer build publishes a new version, which the apps offer as an update.

**Walking route previews (ADR-0041, GUIDE-003).** Set `ORS_API_KEY` (an OpenRouteService API key from openrouteservice.org; a secret) on the API project. `ORS_BASE_URL` (default `https://api.openrouteservice.org`) is optional. Without the key, `POST /v1/routes/walking` answers `503 routing_unavailable` and client-config reports `walking_routes: false`, so the apps hide the previews. The free plan has daily quotas; the endpoint's per-user limit is 10 a minute and 60 an hour.

### 1.9 Push notifications (BL-3.06, BL-6.06)

The API sends mobile pushes through the Expo push service (`PUSH_PROVIDER=auto` uses it outside
development; `EXPO_ACCESS_TOKEN` is optional, for Expo's enhanced push security). The app
registers a token per session only after the user allows notifications on the Notifications
screen. To make pushes reach devices:

1. Create the EAS project and set its id in `mobile/app.json` under `expo.extra.eas.projectId`
   (without it the app skips registration).
2. In EAS, upload the APNs key (iOS) and the FCM V1 service account key (Android) from the
   Firebase project (§1.0, step 6), and add the Android app's `google-services.json` to the build
   (`expo.android.googleServicesFile` in `mobile/app.json`).
3. Web Push for the browser needs `WEB_PUSH_VAPID_PRIVATE_KEY` (the public key is served in
   `/v1/client-config`).

**Android package name (2026-12-29):** `com.edumes.travelbuddy`. Google Play refused
`com.travelbuddy.app` because another developer already uses it, so the Play app (Play Console app
4975159664224243362) and every Android build from 1.0.28 use the new name. Firebase has a second
Android app for it (`1:319973435011:android:ef1d75a079a34eebb7ddb6`, upload-key SHA-1 and SHA-256);
`mobile/google-services.json` carries both packages. The iOS bundle ID stays `com.travelbuddy.app`
until the Apple account exists. Phones with an APK up to 1.0.27 keep the old app; the new one
installs beside it, so testers uninstall the old one.

**Staging (2026-12-22, Android 1.0.5+):** Expo account `travelbuddy-tb` (Google sign-in, the
project's Google account), organization `travel-buddy-app`, project `travel-buddy`, id
`42f219ff-2269-4fb9-a016-12b2426d9229` (`app.json` `owner` and `extra.eas.projectId`).
`google-services.json` of `travel-buddy-tb` is committed (its Android API key is public by design
and allowlisted in `.gitleaks.toml`). The Firebase Admin SDK service-account key is stored on the
Expo project as the FCM V1 key for each Android package: `com.travelbuddy.app` (APKs up to 1.0.27)
and `com.edumes.travelbuddy` (Google Play, from 1.0.28; see *Android package name* below) (uploaded with `eas credentials -p
android` → Google Service Account → FCM V1; the Expo website's wizard also demands an upload
keystore, which builds don't need since they run on GitHub Actions). The FCM API
(`fcm.googleapis.com`) is enabled. Checked: a message to a traveller whose app was closed showed
"New message" about 6 s later, and tapping it opened the chat. On Android 12 and older the
notification permission is granted at install, so the app registers at sign-in without the
Notifications-screen prompt. iOS (APNs key) is pending an iOS build.

### 1.10 Store billing (BL-6.01, ADR-0017)

Each store answers `503` until its settings exist; Stripe (web) is separate (section 6).

* **App Store:** `APPLE_BUNDLE_ID` and `APPLE_ROOT_CA_SHA256` (the SHA-256 fingerprint of Apple
  Root CA - G3 from apple.com/certificateauthority; several, comma-separated, during a rotation).
  In App Store Connect, set the Server Notifications v2 URL to `<api>/v1/billing/webhooks/apple`.
* **Google Play:** `GOOGLE_PLAY_PACKAGE_NAME` and `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` (a service
  account key with access to the Play Developer API, granted in Play Console → Users and
  permissions). For Real-time Developer Notifications: create a Pub/Sub topic, link it in Play
  Console → Monetization setup, and add an **authenticated push** subscription to
  `<api>/v1/billing/webhooks/google` with a dedicated service account; set
  `GOOGLE_PUBSUB_AUDIENCE` (the push audience, normally that URL) and
  `GOOGLE_PUBSUB_SERVICE_ACCOUNT` (its email). Pushes without that Google-signed token are
  refused.
* Products: create them in each store, then in `/v1/admin/products` with the same SKUs.
  Quota limits and the group admin grace are edited at runtime in `/v1/admin/billing/policy`.

### 1.11 Support contact (store readiness)

`SUPPORT_EMAIL` is the mailbox people write to. It appears on the apps' Help screen and in
personal-data exports, and is the contact for browsers' push services (unless
`WEB_PUSH_VAPID_SUBJECT` sets another). With `APP_ENV=production` the API refuses to start with the
sample address `support@travelbuddy.app`, because that domain belongs to someone else. Set
`SUPPORT_URL` (https) once the public help page exists; until then the apps show only the email.

### 1.12 Social sign-in (AUTH-002, AUTH-003)

The apps run "Continue with Apple / Google" through Supabase Auth with PKCE; Supabase handles the
provider and Apple's private-relay emails. Nothing shows until the API lists a provider:

1. In Supabase → Authentication → Providers, enable **Google** (a Google Cloud OAuth client; its
   authorized redirect URI is `https://<project>.supabase.co/auth/v1/callback`) and **Apple** (Services
   ID, Team ID, Key ID and the private key from the Apple Developer account).
2. In Supabase → Authentication → URL Configuration → Redirect URLs, add `travelbuddy://auth-callback`
   (store builds) and, for development in Expo Go, `exp://127.0.0.1:8081/--/auth-callback`.
3. Set `AUTH_SOCIAL_PROVIDERS=["apple", "google"]` on the API (`/v1/client-config` then lists them).
4. Enable Apple together with Google: App Store guideline 4.8 requires Sign in with Apple when an iOS
   app offers another social sign-in.

**With Firebase (ADR-0028, BL-6.12)** the mobile app uses native sign-in sheets instead of the browser:
Google Sign-In (`@react-native-google-signin/google-signin`) and Sign in with Apple
(`expo-apple-authentication`). Their ID tokens are exchanged with Firebase (`accounts:signInWithIdp`),
then for a platform session as usual. The buttons show only when the API lists the provider and the
build and device support it, so Expo Go never shows them. Setup:

1. Firebase → Authentication → Sign-in method: enable **Google**. Firebase creates the OAuth "Web client"; set its ID in
   the app as `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`.
2. Google Cloud → Credentials: add an **Android** OAuth client for `com.edumes.travelbuddy` (Firebase creates it
   when a SHA-1 is added to the Android app) with the SHA-1
   of each signing key (the upload key, Google Play's app signing key, and the debug key for test APKs). Add an **iOS** client for
   `com.travelbuddy.app`, and give its reversed client ID to the Google Sign-In plugin in `app.json`
   (`iosUrlScheme`) or ship `GoogleService-Info.plist`.
3. Firebase → Sign-in method: enable **Apple** (Services ID, Team ID, Key ID and private key from the Apple
   Developer account). The `expo-apple-authentication` plugin adds the entitlement on iOS.
4. Keep Firebase's default of one account per email. A Google or Apple sign-in for an email that already
   uses a password then answers "This email already signs in another way".
5. Set `AUTH_SOCIAL_PROVIDERS=["apple", "google"]` on the API.

Done for Android on 2026-12-24 (project `travel-buddy-tb`): Google enabled, the release key's SHA-1 and
SHA-256 added to the Android app (Firebase then created the Android OAuth client itself, so step 2 needs no
manual client), `mobile/google-services.json` re-downloaded with both clients, the APK workflow embeds the Web
client ID (`google_web_client_id` input), and both APIs list `AUTH_SOCIAL_PROVIDERS=["google"]`. Apple and the
iOS client are still to do before an iOS release (guideline 4.8).

### 1.13 Demo content on staging

Staging carries **demo content** so the feed is not empty during reviews: six demo travellers and twelve photo
posts, created on 2026-11-11 through the public API (Firebase sign-in, registration, media upload, post), not by
writing to the database. **Remove it before launch**: delete the six accounts (their posts and photos go with them).

* **Travellers:** Mika Tanaka (`@mika.wanders`), Lucas Ferreira (`@lucas.onfoot`), Amélie Laurent (`@amelie.voyage`), Thabo Nkosi (`@thabo.trails`), Sofía Ramírez (`@sofia.rumbo`), Priya Nair (`@priya.packs`). Their sign-in emails are
  `demo.<first name>@travelbuddy.test` in Firebase Auth; the passwords are not stored in the repository.
* **Avatars:** illustrated, from DiceBear's *Lorelei* style by Lisa Wischofsky (CC0 1.0). No real person's photo is used.
* **Photos:** Wikimedia Commons files released under **CC0 1.0** (no attribution required; sources kept here for the record).
  They were resized to at most 1920 px, and the media pipeline stripped their metadata.

| Destination | Author | Commons file | Photographer | Licence |
| --- | --- | --- | --- | --- |
| `japan/tokyo` | @mika.wanders | [Shibuya scramble av night from Stream.jpg](https://commons.wikimedia.org/wiki/File:Shibuya_scramble_av_night_from_Stream.jpg) | Syced | CC0 1.0 |
| `japan/kyoto` | @mika.wanders | [20181110 Fushimi Inari Torii 12.jpg](https://commons.wikimedia.org/wiki/File:20181110_Fushimi_Inari_Torii_12.jpg) | Balon Greyjoy | CC0 1.0 |
| `brazil/rio-de-janeiro` | @lucas.onfoot | [Sugarloaf Cable Car viewed from Rio de Janeiro, Brazil.jpg](https://commons.wikimedia.org/wiki/File:Sugarloaf_Cable_Car_viewed_from_Rio_de_Janeiro,_Brazil.jpg) | Wilfredor | CC0 1.0 |
| `portugal/lisbon` | @lucas.onfoot | [The historical tram line in Lisbon. (52329191119).jpg](https://commons.wikimedia.org/wiki/File:The_historical_tram_line_in_Lisbon._(52329191119).jpg) | Ted Moravec | CC0 1.0 |
| `france/paris` | @amelie.voyage | [Overview Seine River to Eiffel Tower (37578867564).jpg](https://commons.wikimedia.org/wiki/File:Overview_Seine_River_to_Eiffel_Tower_(37578867564).jpg) | Alex Liivet from Chester, United Kingdom | CC0 1.0 |
| `italy/rome` | @amelie.voyage | [Colosseum of Rome, Italy.jpg](https://commons.wikimedia.org/wiki/File:Colosseum_of_Rome,_Italy.jpg) | Wilfredor | CC0 1.0 |
| `south-africa/cape-town` | @thabo.trails | [Table Mountain (Unsplash).jpg](https://commons.wikimedia.org/wiki/File:Table_Mountain_(Unsplash).jpg) | Bruno Wolff d0cz | CC0 1.0 |
| `morocco/marrakesh` | @thabo.trails | [Marrakech skyline view.jpg](https://commons.wikimedia.org/wiki/File:Marrakech_skyline_view.jpg) | hichamaarkoubi | CC0 1.0 |
| `mexico/mexico-city` | @sofia.rumbo | [Palacio de Bellas Artes - CDMX.jpg](https://commons.wikimedia.org/wiki/File:Palacio_de_Bellas_Artes_-_CDMX.jpg) | JUAN CARLOS GONZALEZ | CC0 1.0 |
| `spain/barcelona` | @sofia.rumbo | [Town-city-cityscape-vacation-amusement-park-tower-1103525.jpg](https://commons.wikimedia.org/wiki/File:Town-city-cityscape-vacation-amusement-park-tower-1103525.jpg) | Unknown author | CC0 1.0 |
| `thailand/bangkok` | @priya.packs | [Temple Wat Arun 1.jpg](https://commons.wikimedia.org/wiki/File:Temple_Wat_Arun_1.jpg) | Welcome to Thailand | CC0 1.0 |
| `australia/sydney` | @priya.packs | [Sydney Opera House. (19667312379).jpg](https://commons.wikimedia.org/wiki/File:Sydney_Opera_House._(19667312379).jpg) | Bernard Spragg. NZ from Christchurch, New Zealand | CC0 1.0 |

### 1.14 Stripe (payments, ADR-0031)

Staging runs Stripe in **test mode**. Production gets its own Railway environment, database, live keys, webhook endpoint and Prices. The API refuses to start with a live key outside production or a test key in production.

**Variables** (Railway, `api` and `worker`; never in the apps or the repository):

| Variable | Value |
|---|---|
| `STRIPE_SECRET_KEY` | A **restricted key** (`rk_test_…` on staging, `rk_live_…` in production). The API needs write access to Customers, Checkout Sessions, Customer portal, Subscriptions and Refunds, and read access to Prices, Invoices, Charges and Disputes. The setup command below also writes Products, Prices, Webhook Endpoints and the portal configuration, so give the key those too (or remove them after the setup run) |
| `STRIPE_WEBHOOK_SECRET` | The endpoint's signing secret (`whsec_…`) |
| `STRIPE_API_VERSION` | Leave the default (`2025-02-24.acacia`): every request and every object read uses it |
| `STRIPE_PARTIAL_REFUND_REVOKES` | `false` (default): a partial refund keeps the purchase |
| `STRIPE_REFUND_DUPLICATES` | `true` (default): a duplicate web subscription is cancelled and refunded |
| `STRIPE_PORTAL_CONFIGURATION` | Only if the setup reports one (`bpc_…`); otherwise the account's default portal is used |

**Webhook endpoint:** `https://<api>/v1/billing/webhooks/stripe`, subscribed to these events:

* `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`;
* `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`;
* `invoice.paid`, `invoice.payment_failed`;
* `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`.

The endpoint's own API version doesn't matter, because objects are re-read from the API.

**Offers:** one command creates the Stripe side from `backend/app/modules/billing/seed/offers.json` and registers the offers with us. It is idempotent and does a dry run by default:

```
railway run --service api -- python -m app.modules.billing.stripe_setup \
  --webhook-url https://<api>/v1/billing/webhooks/stripe --secret-out <private path>
railway run --service api -- python -m app.modules.billing.stripe_setup --apply \
  --webhook-url https://<api>/v1/billing/webhooks/stripe --secret-out <private path>
```

* It creates a Price per offer, with a lookup key, the other currencies and the interval.
* It creates the webhook endpoint with exactly the events above. Its signing secret goes only to `--secret-out`; put that into `STRIPE_WEBHOOK_SECRET`.
* It sets up **its own** Customer Portal configuration (marked `metadata[app]=travel_buddy`, or the one in `STRIPE_PORTAL_CONFIGURATION`) and never changes the account's default, so a Stripe account shared with other businesses keeps their portal. Put the reported `bpc_…` id into `STRIPE_PORTAL_CONFIGURATION`.
* A lookup key (`premium_monthly`, `pass_week`, …) already held by a Price that isn't ours stops the run before anything is written.
* It upserts the `web`, `ios` and `android` product rows (titles, order).
* A changed price creates a new Price and retires the old row.
* `--stores-only --apply` registers just the App Store and Google Play rows and needs no Stripe key. Staging got them this way on 2026-11-11, so the app's paywall lists all four offers.
* Test and live Prices differ, so each environment runs it once.

**Shared account:** the production account (Edumes) also bills other businesses. The webhook only acts on our Prices and on customers the API created, and records everything else as `ignored`. Account-wide dashboard settings (payment methods, Smart Retries, emails, branding) affect those businesses too, so change them only with the account owner.

**Dashboard settings** (recommended values in docs/07 §2.1):

* payment methods: cards, plus Pix for one-time payments; no boleto at launch. A Brazilian Stripe account gets one-time Pix only (Pix Automático isn't offered to businesses in Brazil), so subscriptions are paid by card. Pix needs a BRL charge: the Prices carry BRL currency options, so Checkout shows BRL and Pix to customers in Brazil. Turn Pix on separately in test and live mode;
* Smart Retries for up to two weeks, then cancel the subscription;
* receipt emails, the statement descriptor and Checkout branding;
* Stripe Tax. Stripe doesn't issue Brazilian fiscal invoices (NF-e or NFS-e).

**Local testing:** `stripe listen --forward-to localhost:8000/v1/billing/webhooks/stripe` prints a test `whsec_` for `.env.local`. `stripe trigger checkout.session.completed` and similar commands exercise the handlers.

### 1.15 Staff console (ADR-0032)

The console (`admin/`) is a static app on Firebase Hosting: **https://travel-buddy-staff.web.app** (staging API). Production gets its own site, built with the production API URL.

**Deploy** (from `admin/`, as a project owner or Firebase Hosting Admin):

```
VITE_API_BASE_URL=https://<api> VITE_FIREBASE_API_KEY=<public web key> VITE_ENVIRONMENT_LABEL=staging npm run build
FIREBASE_ACCESS_TOKEN=$(gcloud auth print-access-token) \
  node scripts/deploy-hosting.mjs --project travel-buddy-tb --site travel-buddy-staff --api https://<api> \
    --media https://<storage-origin>[,https://<public-media-origin>]
```

The script sets the security headers. The CSP's `connect-src` is the API origin plus Firebase Authentication only, so a new API URL means a new deploy. `--media` lists the media storage origins (the S3 endpoint that signs private links, and the public media base URL) for `img-src` and `media-src`: without it the report page can't show reported photos or play voice clips.

**Once per Firebase project (two-step sign-in):**

1. The owner upgrades to **Firebase Authentication with Identity Platform**: Firebase console → Authentication → Settings → Upgrade. It accepts terms, so the owner does it. It stays free for our volume, and TOTP has no per-use charge.
2. Turn on TOTP (an operator with a gcloud token):

   ```
   curl -X PATCH -H "Authorization: Bearer $(gcloud auth print-access-token)" \
     -H "x-goog-user-project: travel-buddy-tb" -H "Content-Type: application/json" \
     "https://identitytoolkit.googleapis.com/admin/v2/projects/travel-buddy-tb/config?updateMask=mfa" \
     -d '{"mfa":{"state":"ENABLED","providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":5}}]}}'
   ```

   This lets accounts enroll; it doesn't force MFA on travellers.

**API:** `CORS_ALLOWED_ORIGINS` (api service) must include the console origin, for example `["https://travel-buddy-staff.web.app"]`. The API already allows the `X-Audit-Justification` header.

**First superadmin:**

1. Register a staff account in the app or on the website and verify its email address. Use a separate staff address: TOTP accounts can't sign in to the mobile app yet.
2. Run:

   ```
   railway run --service api -- python -m app.modules.admin.grant_role --email <staff email> --role superadmin
   railway run --service api -- python -m app.modules.admin.grant_role --email <staff email> --role superadmin --apply
   ```

   The first command is a dry run. The second gives the role, audited as a `system` action.
3. Sign in to the console. Without a second factor it shows a QR code for an authenticator app (only for accounts with a platform role). Then sign in with password and code.

Superadmins give later roles on the console's Staff page.

**Roles:**

| Role | Can |
|---|---|
| support | Read reports, accounts and moderation history |
| moderator | Also resolve reports, act on content and authors, suspend and reinstate |
| admin | Also ban, give Premium, handle privacy requests, see payments, the audit log and the message filter |
| superadmin | Also manage plans and staff roles |

The API enforces 30 minutes idle and 12 hours in total per staff session (ADM-008).

### 1.16 Realtime and speed on staging (ADR-0033)

* **Realtime needs nothing to configure.** With no `REDIS_URL`, `REALTIME_BUS=auto` uses PostgreSQL `LISTEN`/`NOTIFY`, so messages, typing, receipts and notifications made by the worker reach open apps across the API and worker processes. It needs a **session-mode** connection (Supabase session pooler on port 5432 or a direct connection); behind the transaction pooler (port 6543) it falls back to in-process delivery, and the worker's notifications then reach apps only by polling.
* **Keep the API and the worker in the database's region.** Every request makes several database round trips, so the distance between them multiplies. Measured on 2026-11-12 with the API in Railway US West and Supabase in us-east-1: about 0.4 s for a request without the database, 2–4 s for one with it. To fix it, in Railway open each service (api, worker) → Settings → Deploy → Region, choose **US East (Virginia)** and redeploy. Expect database requests to drop well under a second. (§1.0 already assumes US East.)
* **Push for a closed app** is separate from realtime: it goes through the Expo project and FCM (§1.9) and works on staging since Android 1.0.5 (2026-12-22).

### 1.17 Staging on Vercel with a new Supabase project (2026-12-21)

Railway's trial project and the first Supabase project are gone. Staging runs on the Vercel project `travel-buddy-api` (https://travel-buddy-api-jet.vercel.app, root `backend`, `iad1`, serverless entry point `backend/index.py`, ADR-0019) against a new Supabase project `gbsolbpjnjazhjenynji` (organization "Travel Buddy", Free plan, us-east-1, Data API off). Identity stays on Firebase (`travel-buddy-tb`). Render was tried first, but its dashboard asks this account for a card even for a free service, so `render.yaml` stays as a ready alternative for when a card is available.

* **Database.** The API uses the transaction pooler (`aws-2-us-east-1.pooler.supabase.com:6543`, `DATABASE_TRANSACTION_POOLER=true`, pool 2 + 8: Vercel runs several requests at once in one instance, and with 1 + 1 concurrent sign-in refreshes starved the pool, found in the 2026-12-21 retest), which suits short-lived functions. Realtime therefore uses in-process delivery (`REALTIME_BUS=memory`), and the gateway is switched off with `REALTIME_GATEWAY_ENABLED=false`. Vercel does accept WebSocket upgrades, but each socket lives in its own function instance, so events from other requests never reach it and the app would wait on a silent connection instead of polling (found in the 2026-12-21 two-phone test). With the switch off, every socket closes with `4012` and the apps poll: chat every 4 s, the inbox every 15 s, the notification bell every 30 s. Loaders and migrations use the session pooler (`:5432`).
* **Jobs.** There is no worker process. `JOBS_INLINE_AFTER_RESPONSE=true` runs due jobs after each response, and the daily Vercel cron calls `/internal/jobs/tick` with `CRON_SECRET` (§1.1).
* **Migrations** are applied from a workstation before deploying code that needs them: `DATABASE_URL=<session pooler URL> alembic upgrade head` in `backend/`.
* **Variables** are set per name with `vercel env add|update <NAME> --environment production` from the linked project; secrets are piped in and never printed. Supabase pauses a free project after a week without traffic; restore it from its dashboard.
* **Seeded on 2026-12-21:** 44 destinations, 2 guides and 42 editorial posts (`python -m app.modules.{destinations,guides,social}.seeding`), then the world gazetteer with the owner's approval (§1.6: 225 countries, 64,273 towns, 53,199 places; database 127 MB of 500 MB).
* **Done on 2026-12-21:** the staff console was redeployed against this API (`admin/scripts/deploy-hosting.mjs --api https://travel-buddy-api-jet.vercel.app`), Android 1.0.0 was published as GitHub Release `v1.0.0`, and the LiveKit webhook points at `https://travel-buddy-api-jet.vercel.app/v1/voice-rooms/webhooks/livekit`. The staging superadmin is the owner's verified Gmail login (granted with `python -m app.modules.admin.grant_role --apply`); the owner enrolls TOTP at the first console sign-in. **Test accounts (2026-12-22):** creating groups, and so voice rooms, needs Premium, and billing is off on staging. Staff grant it in the console (user page → Premium grants); from a terminal with the staging settings, `python -m app.modules.admin.grant_premium --email <email> --days 30 --reason "<why>" [--apply]` makes the same time-limited, audited grant. The QA account `+qa1` has Premium until 2027-01-21 this way. `--permanent` in place of `--days` gives Premium with no end date (command line only; the console keeps its one-year limit, and a second run reuses the grant). **The owner's primary test account (their Gmail) always has Premium:** it holds such a grant on staging and production since 2026-12-28; don't revoke it. Coins work the same way: `python -m app.modules.admin.adjust_coins --email <email> --coins <n> --note "<shown to the traveller>" [--apply]` makes the console's audited staff adjustment (negative to correct; never below zero). The owner's account got 10,000 coins on staging and production on 2026-12-28.

### 1.18 Production (2026-12-23)

Production is a separate copy of the staging setup; staging (§1.17) stays as it is for testing, and no data moves between them.

| Part | Production | Staging |
|---|---|---|
| API | Vercel project `travel-buddy-api-production`, https://travel-buddy-api-production.vercel.app (`APP_ENV=production`, root `backend`, `iad1`, deploys from `main`) | `travel-buddy-api`, https://travel-buddy-api-jet.vercel.app |
| Database and media | Supabase project `crjfgbiovysalnupcboa` (organization "Travel Buddy", Free, us-east-1, Data API off), buckets `media-quarantine` (private) and `media-public` | `gbsolbpjnjazhjenynji` |
| Staff console | https://travel-buddy-console.web.app (site `travel-buddy-console` in `travel-buddy-tb`, label "production") | https://travel-buddy-staff.web.app |
| Website | https://travel-buddy-web-production.vercel.app (reserved in the API's `PUBLIC_SITE_URL` and CORS; owned by the web workstream) | https://travel-buddy-six-rho.vercel.app |
| Android | release APK built with `api_base_url=https://travel-buddy-api-production.vercel.app` (same application id, so it replaces a staging build on a phone) | the workflow default |

* **Secrets are production's own:** cursor, refresh-token and cron secrets, the platform JWT key, the offline-manifest key (`OFFLINE_MANIFEST_KEY_ID=offline-prod-1`), the VAPID key and the storage S3 key were generated for production and are never shared with staging. Shared on purpose: the Firebase project (`travel-buddy-tb`, one sign-in for both; each environment has its own accounts table) and the LiveKit project (two webhooks, "Travel Buddy API (staging)" and "(production)"; each API ignores rooms it doesn't know).
* **Payments are off.** `APP_ENV=production` accepts only a live Stripe key, and the Stripe account isn't activated for live payments yet, so `STRIPE_*` is unset: web checkout and portal answer 503. In-app store products are registered (`stripe_setup --apply --stores-only`) but don't exist in the stores yet. To switch web payments on: set `STRIPE_SECRET_KEY` (live), run `stripe_setup --apply --webhook-url https://travel-buddy-api-production.vercel.app/v1/billing/webhooks/stripe --secret-out <file>`, then set `STRIPE_WEBHOOK_SECRET` and `STRIPE_PORTAL_CONFIGURATION`.
* **Migrations run on both databases** before code that needs them reaches `main`: both Vercel projects deploy every push. Production was migrated to 0061 on 2026-12-23.
* **Seeded on 2026-12-23** the same way as staging (44 destinations, 2 guides, 42 editorial posts with their photos, 16 store products) plus the offline packs (Lisbon guide en/pt-BR and the 7 featured map regions). The world gazetteer is **not** loaded in production (it needs the owner's approval, §1.6). There is no test data.
* **Staff:** an account must exist before it gets a role: the owner signs in once on production (app or website), then `python -m app.modules.admin.grant_role --email <email> --role superadmin --apply` with the production settings; the first console sign-in enrolls TOTP.

## 2. Runtime topology (production reference)

```mermaid
flowchart TB
  U[Users] --> CDN[CDN + WAF]
  CDN --> LB[Load balancer<br/>HTTP + WebSocket]
  LB --> API[api service<br/>autoscale on CPU/RPS]
  LB --> RT[realtime service<br/>autoscale on connections<br/>sticky not required]
  API --> PGP[(Postgres primary<br/>Multi-AZ, PITR)]
  API --> PGR[(Read replica<br/>Phase 6+)]
  RT --> PGP
  API --> RC[(Managed Redis<br/>cluster mode off, Multi-AZ)]
  RT --> RC
  WK[worker service<br/>autoscale on queue depth] --> PGP
  WK --> RC
  WK --> S3[(Object storage<br/>quarantine / public / private)]
  SCH[scheduler<br/>1 replica, leader lock] --> PGP
  S3 --> CDN
  API --> SM[Secret manager]
  WK --> SM
  OTEL[OTel collector] --> OBS[Logs / metrics / traces backend]
  API -.-> OTEL
  RT -.-> OTEL
  WK -.-> OTEL
```

| Component | AWS (reference) | GCP | Azure |
|---|---|---|---|
| Containers | **Staging API: Vercel serverless (`iad1`, ADR-0019).** Long-running roles (realtime, workers): Render Docker services (`render.yaml`, ready; needs a card on file) or ECS Fargate | Cloud Run / GKE | Container Apps / AKS |
| Postgres + PostGIS | **Supabase (chosen, ADR-0018)**: project `us-east-1`, Free plan now, Pro + PITR before real user data. Alternatives: RDS for PostgreSQL | Cloud SQL for PostgreSQL | Azure Database for PostgreSQL Flexible |
| Redis | ElastiCache for Redis | Memorystore | Azure Cache for Redis |
| Object storage + CDN | S3 + CloudFront | GCS + Cloud CDN | Blob Storage + Front Door |
| Secrets | Secrets Manager + KMS | Secret Manager + KMS | Key Vault |
| WAF | AWS WAF | Cloud Armor | Front Door WAF |
| Email (transactional) | IdP-managed / SES | IdP / SendGrid | IdP / ACS |
| Malware scan | ClamAV container (worker sidecar) | Same | Same |

## 3. Containers

One backend image (`backend/Dockerfile`, multi-stage, non-root, read-only root filesystem, distroless/slim runtime) runs with different commands per process role:

| Service | Command | Min/Max replicas (launch) | Health |
|---|---|---|---|
| api | `uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers` | 2 / 20 | `/health/live`, `/health/ready` |
| realtime | `uvicorn app.realtime_main:app --port 8001` | 2 / 20 | `/health/live` |
| worker | `python -m app.worker` | 1 / 20 | Heartbeat row + liveness file |
| scheduler | `python -m app.worker --role scheduler` | 1 / 1 | Leader lock metric |

Database migrations run as a **one-off task** before the new version is rolled out (`alembic upgrade head`). Migrations must be backward-compatible with the previous release (expand → migrate → contract), so rolling deploys never break running pods.

## 4. Terraform layout

```
infra/terraform/
  modules/
    network/         # VPC, subnets, NAT, security groups
    database/        # Postgres + PostGIS, parameter group, backups, replicas
    cache/           # Redis
    storage/         # buckets (quarantine/public/private), lifecycle rules, CDN
    service/         # generic container service (image, cmd, env, secrets, autoscaling)
    secrets/         # secret containers (values set out of band)
    observability/   # log groups, dashboards, alerts
  envs/
    staging/         # composition of modules + tfvars (no secrets)
    production/
```

* Remote state in an encrypted bucket with state locking. One state per environment.
* CI uses OIDC federation to the cloud (no long-lived keys). `terraform plan` runs on PRs touching `infra/`, and `apply` requires manual approval.
* Bucket lifecycle: `quarantine` objects expire after 24 h. `private` attachments follow message retention. Versioning is on for `public` and `private`.

## 5. CI/CD pipeline

```mermaid
flowchart LR
  PR[Pull request] --> L[Lint + type<br/>backend & mobile]
  PR --> T[Tests<br/>unit/integration/security/contract]
  PR --> C[Contracts<br/>OpenAPI + realtime schemas]
  PR --> SEC[Secret scan<br/>+ dependency audit]
  L & T & C & SEC --> M[Merge to main]
  M --> B[Build + sign image<br/>SBOM]
  B --> STG[Deploy staging<br/>migrate → roll]
  STG --> SM[Smoke + E2E nightly]
  SM --> TAG[Tag release]
  TAG --> APR{Manual approval}
  APR --> PRD[Deploy production<br/>migrate → canary 10% → 100%]
```

Mobile: EAS Build for store binaries (`development`, `preview`, `production` profiles). OTA updates through EAS Update **only** for JS-only fixes that are compatible with the native runtime, with a runtime-version policy. Store submissions go through EAS Submit after manual QA.

## 6. Configuration and secrets

* 12-factor configuration through environment variables, typed and validated at boot (`app/core/config.py`). Boot fails fast on invalid configuration.
* Secrets (DB password, JWT signing keys, IdP client secrets, store credentials, AI keys) live only in the secret manager, are injected at runtime, and are rotated on a schedule (JWT keys support multiple active `kid`s for rotation).
* `APP_ENV=production` boot guard: development adapters (dev IdP, dev billing, fake push, stub AI) cause startup failure.

## 7. Data protection and recovery

| Control | Setting |
|---|---|
| Postgres backups | Supabase: **none on the Free plan**. Pro gives daily backups (7 days). The PITR add-on gives RPO ≤ 5 min. Upgrade before any real user data (ADR-0018) |
| Restore drill | Quarterly, documented time-to-restore (RTO target ≤ 1 h) |
| Encryption | At rest (KMS) for DB, Redis, buckets. TLS 1.2+ in transit, including DB connections |
| Object storage | Versioning on public/private. Replication to a second region (Phase 6) |
| Audit logs | Monthly partitions exported to WORM storage (object lock) |

## 8. Observability and alerting

| Signal | Alert |
|---|---|
| API 5xx rate | > 1 % for 5 min |
| API p95 latency | > 500 ms for 10 min |
| Outbox lag | Oldest unpublished > 60 s |
| Job queue | Oldest queued > 5 min (per queue). Dead jobs > 0 for billing queue |
| Realtime | Connection drop rate spike. Fanout lag > 2 s |
| Billing webhooks | Processing failures > 0 |
| Moderation | Priority report unassigned > 1 h |
| AI | Daily spend > budget × 0.8 |

SLOs: API availability 99.9 %, message delivery p95 < 500 ms. Error budgets are reviewed monthly.

## 9. Regional strategy

Launch in a single region close to the core markets (an EU region, for GDPR and proximity to EU/UK, with acceptable latency to Brazil through the CDN), with the CDN serving media globally. Phase 7 evaluates a second region (Americas) with read replicas and regional realtime. That needs write-routing design and is deliberately deferred.

## 10. Cost guardrails

Budgets and alerts per environment. Staging scales to zero off-hours. Media size limits and CDN caching. AI: per-user monthly quotas, the server-side daily spend breaker (`AI_DAILY_BUDGET_USD`) and the Anthropic workspace spend limit. Log retention 30 days hot, 1 year cold.
