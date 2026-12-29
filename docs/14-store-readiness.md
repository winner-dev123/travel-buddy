# 14. App Store and Google Play readiness

Status of the store requirements for the mobile app (BL-6.06), with the facts the store forms need.
Update it whenever the app gains a permission, an SDK or a data flow.

**Status (2026-11-11):** the policy features exist in the backend, the app and the staff console. Before
the first submission, close the gaps listed in [§6](#6-gaps-before-the-first-submission).

**Status (2026-12-22):** no store submission yet.

* **Android** ships to testers as APKs attached to GitHub Releases (`v1.0.0` to `v1.0.5`, each
  with its SHA-256 in the notes; 1.0.5 is versionCode 6). The APKs come from the manual
  `mobile-apk` workflow and point at the staging API. From 1.0.5 they are signed with the private
  release key (certificate SHA-256 `fcf9db95…7b2d`); 1.0.0–1.0.4 used the template debug key, so
  testers uninstalled once.
* **Google Play:** the upload is postponed by the owner.
* **App Store:** the iOS build works (2026-12-28: EAS `ios-simulator` profile, 1.0.27 build 28, built on Expo's macOS workers). The store build needs Travel Buddy's own Apple Developer account (owner enrolling; the NIRC team in the browser is another company's and must not be used) and an App Store Connect API key (Admin) so EAS creates the distribution certificate and profile: `eas build -p ios --profile production` then `eas submit -p ios`. The iOS OAuth client exists in Firebase (2026-12-28; `iosUrlScheme` in `app.json`, `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` in `eas.json`). The listing texts are in `mobile/store/app-store/listing.md`. Still to do for iOS: Sign in with Apple in Firebase (needs the Apple account), the export-compliance answer (§6). `.easignore` limits the upload to `mobile/`.
* **Since the last review the app gained** voice messages (ADR-0040), group voice rooms on LiveKit
  (ADR-0039), 24 gold gifts (ADR-0034), place and destination photos from Wikimedia Commons
  (ADR-0038) and the microphone permission. §4, §5 and §7 now include audio.
* **Background playback for audio tours (2026-12-22):** tour narration keeps playing with the
  screen off, with the system media notification and lock screen controls. On Android this is a
  `mediaPlayback` foreground service, which needs the Play Console declaration in §6; on iOS the
  `audio` background mode. Arrival triggers stay foreground-only.

## 1. User-generated content (App Store Review Guideline 1.2, Google Play UGC policy)

| Requirement | Where it lives | Status |
|---|---|---|
| Filter objectionable content | Moderation states on posts, comments and messages; automated checks on upload (media scanning hook); hidden content never reaches feeds (SAFE-004); staff-managed keyword filter on direct messages from connections younger than 7 days (SAFE-006) | ✅ backend · ⚠️ the scanning hook is the no-op stand-in in every environment, and CSAM hash matching isn't built (docs/08 T-MED-01, T-MED-03) |
| Report content and people | `POST /v1/reports` for users, posts, comments, messages, groups and challenges (SAFE-002); the app reports profiles, stories, comments and messages from their menus (SCR-131) | ✅ |
| Voice content (voice messages, live voice rooms) | Voice messages are messages: reported, blocked and unsent like any other. Voice rooms: report the person or the group; hosts and group moderators end rooms; restricted members only listen; nothing is recorded, so there is no audio evidence (docs/08 T-VOICE-05) | ✅ reporting · ✅ staff play a reported voice clip in the console, and unsending keeps it hidden but held until the report is closed (docs/08 T-MSG-11; 4f7d79b, 8ed6d42) |
| Block abusive users | `PUT /v1/users/{id}/block` hides profiles, posts, messages, trips and challenges both ways (SAFE-001); the app blocks from the profile after a confirmation and lists blocked people | ✅ |
| Users control their own content | Authors edit and delete their stories and comments in the app; story authors can remove comments on their stories; feed "hide / not interested"; group admins remove and restrict members | ✅ |
| Act on reports within 24 hours | Moderation queue ordered by priority (SAFE-003), audit, and the staff console (ADR-0032, https://travel-buddy-staff.web.app): queue, evidence, actions on content and authors, the oldest waiting report on the overview | ✅ tooling · ⚠️ staffing rota and the first staff accounts needed |
| Published contact information | Profile → Help & legal (SCR-116): support email (`support` in `/v1/client-config`, `SUPPORT_EMAIL`), help centre link once `SUPPORT_URL` is set, terms, privacy policy and guidelines | ✅ app · ⚠️ store listing and public help page |
| Terms with zero tolerance for abuse | Terms of service, accepted at sign-up, and the community guidelines they point to (`/legal/terms`, `/legal/community-guidelines`; URLs from `/v1/client-config`) | ✅ full texts, not reviewed by counsel |

## 2. Accounts

| Requirement | Where it lives | Status |
|---|---|---|
| Account deletion inside the app (App Store 5.1.1(v)) | Settings → Delete account (SCR-113): 30-day grace, cancellable, then full deletion (AUTH-010) | ✅ · the Firebase sign-in account is deleted too (`GOOGLE_SERVICE_ACCOUNT_JSON` on production since 2026-12-28, docs/11 §1.3) |
| Subscriptions when an account is deleted (Apple's account deletion guidance; Play: steps before deletion must be stated) | The deletion screen says who goes on charging (Apple, Google Play) and links to the store's subscription page. A website subscription stops renewing when deletion is requested, and the Stripe customer is deleted with the account. The public page says the same | ✅ app, from the first build after 2026-12-28 · ✅ API · ⬜ the website's own Settings → Delete account shows no notice yet (web workstream) |
| Deletion outside the app (Google Play data deletion URL) | Website Settings → Delete account (same API, 4c05aaa) and the public page `/legal/account-deletion`. For someone who can't sign in, the page gives the support address, and staff schedule the deletion in the console (user page → Privacy requests → Delete account) | ✅ published 2026-12-28 |
| Data access (GDPR Art. 15/20) | Settings → Your data: archive within minutes, 7-day link (AUTH-011, BL-6.03) | ✅ |
| Sign in with Apple (App Store 4.8) | Required when the app offers other third-party sign-in. The apps show "Continue with Apple / Google" only for providers listed in `AUTH_SOCIAL_PROVIDERS`, with Apple first on iOS; enable Apple together with Google (docs/11 §1.12). With Firebase, the native Google Sign-In and Sign in with Apple modules return the provider's token to Firebase (BL-6.12) | ✅ built · ⬜ providers to enable in Firebase Authentication and in `AUTH_SOCIAL_PROVIDERS` |
| Minimum age | 18 by default (`MINIMUM_AGE`), birth date at sign-up, under-age sign-ups refused | ✅ |

## 3. Payments

| Requirement | Where it lives | Status |
|---|---|---|
| Digital goods through store billing (App Store 3.1.1, Play Payments policy) | Premium and paid guides through StoreKit / Play Billing; verification server-side (ADR-0017) | ✅ App Store (needs `APPLE_BUNDLE_ID`, `APPLE_ROOT_CA_SHA256`) · ✅ Google Play (needs the Play service account key and the RTDN Pub/Sub push settings, `GOOGLE_*`) |
| No steering to web purchases inside the app | Stripe Checkout exists for the web only; the app shows no web price or link | ✅ keep it that way |
| Plans bought on the website work in the app (App Store 3.1.3(b)) | Allowed only while the same plans are also sold as in-app purchases | ✅ entitlements are provider-neutral (ADR-0006) |
| External payment links (US App Store, EU DMA, Japan; Google alternative billing) | Not built: regional rules changed in 2025–2026 and need legal confirmation per launch country (ADR-0031) | ⏸ decision pending |
| Passes (Premium for a fixed period) | App Store: non-renewing subscription; Google Play: one-time product; Stripe: one-time payment. The backend grants the period (BILL-010) | ✅ backend · ⚠️ products to create in both consoles |
| Subscription disclosure on the paywall (App Store 3.1.2) | SCR-133 states auto-renewal, cancellation 24 hours before the period ends, where to manage it, and links the terms and privacy policy; restore is on the paywall and in Subscription | ✅ text · ✅ store builds show the StoreKit / Play Billing prices (BL-3.11) · ⚠️ products to create in both consoles |
| Purchase history in the app | Settings → Subscription → Purchase history (SCR-118): information only, receipts open the store's or Stripe's page | ✅ |
| Restore purchases | `POST /v1/billing/purchases/restore`; paywall has a restore action | ✅ |
| Challenge prizes | No cash, cash equivalents, raffles, wagers or paid entry (CHAL-013); sponsored rewards reviewed by staff (CHAL-014) | ✅ |
| Chat gifts | 32 free gifts (8 classics, 24 gold), bundled in the app; no price and nothing to buy, cash or convert; gifts are not paid for with coins (ADR-0034). No in-app purchase questions arise; selling gifts later would go through store billing | ✅ |
| Coins (in-app currency) | Packs sold as consumables through StoreKit / Play Billing in the apps and Stripe on the web only (ADR-0042); spent only inside the app (groups, seats, rewards to group members, game prizes); no cash-out, no sale or exchange between people, no random rewards. Store listing must say the app offers in-app purchases of coins | ✅ backend · ⚠️ create the four consumables in both consoles · ⏸ flag `coins` |
| Guides and travel companies | Phase 1 is requests only: no payment in the app, which says so; paid bookings would be real-world services (ADR-0036, ADR-0031). Flag `provider_marketplace` off | ✅ · ⏸ flag off |

## 4. App Store privacy label ("nutrition label")

Tracking: **none** (no advertising SDKs, no data shared with data brokers, no cross-app
tracking). No analytics or crash-reporting SDK in the app today. Third-party SDKs and services the
app talks to directly (checked against `mobile/package.json` and `mobile/app.json`, 2026-12-22):
Expo modules (including `expo-audio` for voice messages and `expo-notifications`), the LiveKit
React Native SDK with its WebRTC module (voice-room audio goes to LiveKit Cloud), Google Sign-In
and Sign in with Apple (social sign-in through Firebase), the Firebase Authentication REST API, and
a map page in a WebView that loads MapLibre from jsDelivr and tiles from OpenFreeMap. Place photos
come through our API, not from Wikimedia. If an SDK is added, update this table and the label.

| Data type (Apple) | Collected | Linked to the user | Purpose |
|---|---|---|---|
| Contact info: email address | Yes | Yes | App functionality (sign-in, account notices) |
| User content: photos or videos | Yes (uploads) | Yes | App functionality |
| User content: other (posts, comments, trips, challenge answers) | Yes | Yes | App functionality |
| User content: messages (direct and group chats) | Yes | Yes | App functionality |
| User content: audio data (voice or sound recordings) | Yes: voice messages are stored (private, up to 3 minutes, life of the conversation); voice-room audio is relayed live by LiveKit and not stored | Yes | App functionality |
| Contact info: name | Yes: the display name, which people may set to their real name | Yes | App functionality |
| Location: coarse | Yes, only while the app is open, to find the city; not stored (PROF-005, NFR-007) | No storage · used transiently | App functionality |
| Location: precise | Yes, only while the app is open and only if the traveller allows precise location: rounded to about 110 m on the device, used for one lookup (city, places near me) and never stored (LOC-003) | No storage · used transiently | App functionality |
| Identifiers: user ID | Yes | Yes | App functionality |
| Identifiers: device ID | Yes (push registration and offline-guide licences, per session) | Yes | App functionality |
| Purchases: purchase history | Yes | Yes | App functionality |
| Diagnostics | No in-app crash SDK; server logs carry request IDs, no content | – | – |
| Sensitive info, health, financial info, browsing history, contacts | No | – | – |
| Other data: identity and registration documents | Only from people who apply as guides or travel companies, and only once `provider_marketplace` is on (staff only, files deleted 90 days after the decision, ADR-0036) | Yes | App functionality (verification). Owner decision: declare it in the first submission or only when the flag is turned on |

## 5. Google Play data safety form

| Question | Answer |
|---|---|
| Data encrypted in transit | Yes (TLS 1.2+, NFR-006) |
| Users can request deletion | Yes (in the app and on the web) |
| Data shared with third parties | No sale or sharing for advertising. Only service providers acting for us, which Google Play does not count as sharing: Vercel (API hosting, US), Supabase (database and file storage, US), Google (Firebase Authentication; FCM for push), LiveKit (voice-room audio, relayed, not stored), Anthropic (AI itineraries and translations, only the request text, no account data), Expo (push relay), Apple and Google for purchases. Railway and Cloud SQL are no longer used (docs/15 §2) |
| Data types | As in §4: name (display name), email, photos and videos, **audio (voice or sound recordings: voice messages; voice-room audio)**, other user content (posts, comments, trips, answers, gifts), in-app messages, approximate and precise location (transient, rounded to about 110 m; ADR-0035), user IDs and device or other IDs, purchase history. Identity documents only once the provider marketplace is on |
| Processed ephemerally | Voice-room audio (relayed, never stored) and device location (resolved, never stored) |
| Optional collection | Discovery location, post translation, voice messages and voice rooms are optional (consents or the user's own action; the microphone permission is asked only when needed, §7) |
| Final answers | Owner decision: entered in Play Console by the owner when the upload is resumed; re-check against this table then |

## 6. Gaps before the first submission

**Distribution today (2026-12-22):** Android APKs on GitHub Releases for testers; the Google Play
upload is postponed by the owner (Owner decision: when to resume it); no iOS build. Before any
store or wider distribution:

* **Signing:** release APKs are signed with a private keystore kept in the repository secrets
  `ANDROID_RELEASE_KEYSTORE_BASE64` / `ANDROID_RELEASE_KEYSTORE_PASSWORD` (c38d85d); each build
  prints its certificate. Owner: keep an offline backup of the keystore, since losing it means
  no more updates over installed apps ✅. For Play: use this key as the upload key; `mobile-apk.yml`
  with `variant=bundle` builds the release AAB for Play App Signing (all four ABIs) ✅
* **Voice needs a native build:** LiveKit and `expo-audio` are native modules; Expo Go shows that
  voice rooms aren't available. The release APKs include them ✅.
* **Permissions to check in the built APK:** the app declares `RECORD_AUDIO`,
  `MODIFY_AUDIO_SETTINGS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `CAMERA`,
  location (background location removed); plugins add
  `BLUETOOTH`, `WAKE_LOCK` and `SYSTEM_ALERT_WINDOW`. Checked in the 1.0.23 release APK on 2026-12-24:
  `SYSTEM_ALERT_WINDOW` came from the WebRTC config plugin (for screen sharing, which the app doesn't do)
  and is now in `android.blockedPermissions`. `USE_BIOMETRIC` / `USE_FINGERPRINT` come from the AndroidX
  biometric library behind secure storage (normal permissions, no declaration), and storage permissions
  stop at API 32 ✅
* **iOS usage strings:** every string is in all five languages (`mobile/native-locales/*.json`,
  2026-12-28). The modules' generic defaults are gone: motion and temporary precise location are
  switched off in the `expo-location` plugin (the app asks for neither). `NSLocationAlways…` and
  `NSFaceIDUsageDescription` stay because the libraries link those APIs, and leaving them out risks an
  upload warning. Their text now says the app never tracks in the background and doesn't use Face ID.
  App Transport Security is `NSAllowsArbitraryLoads: false` with local networking only. ✅

**Google Play specifics (checked 2026-11-11):**

* **Developer account:** register an **organization** account for the company (needs a D-U-N-S number, which can take up to 30 days). A personal account created after 13 Nov 2023 must first run a closed test with at least 12 opted-in testers for 14 days before production access. ⬜ Owner decision: organization or personal account, and when.
* **Target API level:** new apps and updates must target Android 16 (API 36) since 31 Aug 2026. The app targets 36 (React Native 0.88 defaults) ✅.
* **Child Safety Standards policy (social apps):** publish a public web page with standards that explicitly prohibit child sexual abuse and exploitation (CSAE). It must also explain how to report it in the app and how we act, including reporting CSAM to the authorities. Name a child-safety point of contact in Play Console. In-app reporting exists, and the staff console puts `minor_safety` reports first with a warning ✅. CSAM hash matching of uploads is not built ⬜ (docs/08 T-MED-03). The page `/legal/child-safety` names the developer as the point of contact (owner, 2026-12-28) ✅.
* **Release build:** an Android App Bundle (AAB) signed with an upload key and Play App Signing: `gh workflow run mobile-apk.yml -f variant=bundle -f api_base_url=https://travel-buddy-api-production.vercel.app` (see *Signing* above) ✅
* **Play Console declarations:**
  * Data safety (§5);
  * content rating questionnaire, declaring user-generated content and messaging between users;
  * target audience 18+;
  * ads (none);
  * app access (a reviewer demo account);
  * the account deletion web link (§2);
  * **foreground service permissions** (App content → Foreground service permissions), needed
    since the app declares `FOREGROUND_SERVICE_MEDIA_PLAYBACK` (expo-audio's
    `AudioControlsService`, `foregroundServiceType="mediaPlayback"`). Declare the type **Media
    playback** and describe the use: "Audio tours: the narration of a walking tour the traveller
    started keeps playing with the screen off or while another app is open, with play/pause and
    seek controls in the media notification and on the lock screen. The service runs only while a
    tour is playing or paused and stops when the traveller leaves the tour." Impact if deferred or
    interrupted: the narration stops mid-stop while the traveller walks with the phone locked.
    Play asks for a short video of the feature: start a tour, lock the screen, show the
    narration continuing and the lock screen controls. Voice messages and voice rooms do not use
    this service (voice messages play in the foreground only).

  All ⬜, postponed with the Play upload. The content rating answers must now also declare voice
  chat between users (voice rooms) and audio messages.

1. **Push notifications:** the app is ready (`expo-notifications`: permission asked in context
   on the Notifications screen, never at launch; token registered per session to
   `POST /v1/users/me/devices`; taps open the right screen). Live on Android in production through
   Expo and FCM (docs/11 §1.9) ✅. iPhone still needs the APNs key in EAS, which needs the Apple
   Developer account ⬜
2. ~~Photo uploads~~: done. The composer attaches up to ten photos (system picker or camera),
   uploads them through the presigned flow and finalizes them; permission strings are in
   [§7](#7-device-permissions), localized in five languages.
3. ~~Encryption export compliance~~: done, `ITSAppUsesNonExemptEncryption = false` in
   `ios.infoPlist` (standard HTTPS only). Since then the app includes WebRTC for voice rooms, which
   brings its own media encryption (DTLS-SRTP) rather than only the operating system's HTTPS.
   Owner decision: confirm the export-compliance answer before the first iOS submission. ⬜
4. **Support contact:** in the app (Help & legal). Still needed: a public help page on the web
   (web session), then set `SUPPORT_URL` so the app links to it; the same URL goes into both
   store listings. ⬜
5. **Review account:** on production since 2026-12-28, with Premium, a sample trip and a private
   group where reviewers can start a voice room or a challenge. Its login goes only into the store
   consoles' submission notes ✅
6. **Store listings:** Play listing text in five languages is drafted in
   `mobile/store/google-play/listing.md` (2026-12-24, production features only). Also ready on
   2026-12-24: six English phone screenshots from the production app in guest mode
   (`screenshots/phone-en-US`), feature graphics in five languages (`graphics/`), the Play Console
   answers in form order (`play-console.md`), and the three public pages Play checks: privacy
   policy, account deletion, child safety standards (`web-pages.md`). They are on the production
   site since 2026-12-28; the owner's details come from its `LEGAL_*` settings, not from this
   repository. The terms of service, community guidelines and cookie policy have full texts as well.
   No lawyer has reviewed any of them yet (docs/15 §5) ⬜. Apple also wants the developer's phone
   number in the terms. Still needed: localized screenshots and screenshots of signed-in screens, age rating questionnaires (user-generated
   content, unrestricted messaging between users, **voice chat between users**) ⬜.
7. **Google Play billing:** the code is ready (verification, acknowledgement, RTDN). Still needed:
   a service account with Play Developer API access, a Pub/Sub topic linked in Play Console with
   an authenticated push subscription to `/v1/billing/webhooks/google`, and the four `GOOGLE_*`
   settings (BL-6.01). ⬜ (postponed with the Play upload)

## 7. Device permissions

Each permission is asked only when the user starts the action that needs it, never at launch.
iOS usage strings come from the config plugins (English) and `mobile/native-locales/*.json`
(en, es, pt-BR, fr, de, through `expo.locales`).

| Permission | When it is asked | iOS key | Android |
|---|---|---|---|
| Location (while in use) | Opening the Nearby feed tab, "Places near me" or "Use my current location" in search | `NSLocationWhenInUseUsageDescription` (precise is the traveller's choice in the iOS prompt) | `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`: Android 12+ lets the traveller pick approximate or precise; background location blocked. With approximate only, Explore explains that places may be off and links to the settings |
| Photos | Not asked: the system photo picker returns only the photos the user picks | `NSPhotoLibraryUsageDescription` (required by the picker module) | Photo picker, no media permission; legacy storage permissions only up to Android 12 (`maxSdkVersion 32`) |
| Camera | Tapping "Take a photo" in the composer | `NSCameraUsageDescription` | `CAMERA` |
| Microphone | Recording a voice message (asked by `expo-audio` when the record button is pressed), or taking a seat in a group voice room (Android asks when the seat is given; iOS asks when the microphone is first used). Listening in a room needs no permission; refusing it leaves the member listening only. No background recording | `NSMicrophoneUsageDescription` (five languages) | `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` (the voice-room plugins also add `BLUETOOTH`) |
| Background audio (audio tours) | Not a prompt: narration the traveller started keeps playing with the screen off, with the media notification and lock screen controls. Leaving the tour ends it. Arrival triggers use foreground location only, while the tour screen is open | `UIBackgroundModes: audio` (from the `expo-audio` plugin, `enableBackgroundPlayback`); App Review may ask for the audible feature: audio tours | `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_MEDIA_PLAYBACK` (Play Console declaration, §6). The media-session notification does not need `POST_NOTIFICATIONS` |
| Notifications | "Turn on" on the Notifications screen | — (system prompt) | `POST_NOTIFICATIONS` (Android 13+) |
