# Google Play Console: answers to enter

Ready-to-enter answers for the Play Console forms, in the order Play asks for them
(App content, Store listing, Release). They describe the **production** build on 2026-12-28
(version 1.0.28, versionCode 29, production feature flags). The source records are
[docs/14](../../../docs/14-store-readiness.md) (store readiness, permissions, data safety) and
[docs/15](../../../docs/15-records-of-processing.md) (records of processing). Re-check them
when a feature flag changes. Example: turning on `post_video` adds Videos, and turning on
`provider_marketplace` adds Files and docs.

Items marked **Owner:** need an answer or an action from the owner. Everything else can be
entered as written.

**App:** created on 2026-12-29 as "Travel Buddy" (app ID 4975159664224243362), package
`com.edumes.travelbuddy` (Google Play said `com.travelbuddy.app` was already taken), default
language English (United States), app, free.

**Status on 2026-12-29:** every App content form below is filled in except **Foreground service
permissions**, which needs the owner's video (§2). Also done: store settings (category Travel &
Local, contact email, website) and the en-US store listing (icon, feature graphic, the six
screenshots). The closed test track "Closed testing - Alpha" has all countries, the "Travel
Buddy testers" email list and release 29 (1.0.28). Its 16 changes were sent to Google for
review on 2026-12-29 and approved the same day; the closed track is Active. The internal
testing track is PAUSED and has no tester list, on purpose. While it had the same release (29)
as the closed track, Play labelled the app "(Internal Early Access)" with "You're an internal
tester", even after the list was removed. Pausing it fixed that: testers now see "Travel Buddy
(Early Access)". Only the closed test counts toward the 12 testers / 14 days. Entered differently from the text below:

- Content rating: "Social" app, users can block, report and are moderated in chat; no precise
  location shared with other users; digital purchases yes, no random items. Result: ClassInd 14,
  IARC 12+, PEGI "parental guidance", ESRB Teen.
- Target audience: 18+ only, with "restrict users Google thinks are minors" on.
- Data safety: sign-up by username and password, and OAuth. No way to delete data without
  deleting the account (that optional question is "No").
- Location permissions: precise location is used for "nearby search" only, once per search,
  rounded on the device to about 110 m, never stored, never in the background.

## 1. Files to upload

| What                        | Where                                                                                                                                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App bundle                  | `app-release.aab` from the `mobile-apk` workflow with `variant: bundle` and the production API (run 52605367524, commit e4a23d0, `com.edumes.travelbuddy` 1.0.28 / versionCode 29; checked on 2026-12-29, see below; **uploaded to internal testing on 2026-12-29**) | **Not** the `.aab` files on the GitHub releases up to v1.0.27: they were built before in-app purchases, and Play only offers in-app products once a bundle with the billing permission is uploaded. Signed with the upload key (CN=Travel Buddy, SHA-1 `75:FA:94:EA:A3:76:A3:B5:20:98:05:30:10:40:28:05:25:CA:7E:56`). Opt in to Play App Signing and keep this key as the **upload key** |
| App icon 512×512            | Play makes it from the bundle, or upload `mobile/assets/icon.png` scaled to 512                                                                                                             | 32-bit PNG                                                                                                                                                                                                                                                                                                                                                                                |
| Feature graphic 1024×500    | `graphics/feature-graphic-<locale>.png` (en-US, de-DE, es-ES, fr-FR, pt-BR)                                                                                                                 | Brand only, no photos, so no photo credits needed                                                                                                                                                                                                                                                                                                                                         |
| Phone screenshots 1080×1920 | `screenshots/phone-en-US/01…06`                                                                                                                                                             | Taken from the production app in guest mode (real catalog and editors' stories, demo status bar). Same images for every language until localized screenshots are taken. Screens that need an account (places, maps, trips, groups, voice rooms) need the reviewer account in §4 first                                                                                                     |
| Listing text                | [listing.md](listing.md)                                                                                                                                                                    | App name, short and full description in five languages                                                                                                                                                                                                                                                                                                                                    |

Checked in that bundle: production API, store purchases on, `BILLING` permission, target Android 16 (API 36, Play's minimum since 2026-08-31), all 64-bit libraries aligned for 16 KB pages, Firebase push configured. Also checked: the Delete account screen's subscription notice and its Google Play link are in it, and it is signed with the upload key above. The workflow keeps its files for 14 days; after 2027-01-12 run it again (same inputs) to get a fresh one.

Earlier bundles (runs 52353982626 and 52509561101) use the old package name `com.travelbuddy.app`: Play can't take them.

Play signs the app with its own key, so a phone that has the APK from GitHub cannot update to the Play version: the tester uninstalls the APK first, then installs from the test link and signs in again.

Done on 2026-12-29: the SHA-1s of Play's app signing keys (classic `32:D8:…:86:FD`, post-quantum
`CF:8E:…:68:8D`, earlier `1F:18:…:E6:99`) are on the Firebase Android app
`com.edumes.travelbuddy`, and `mobile/google-services.json` was downloaded again. For reference, the original note:
add the SHA-1 of the **Play App Signing key** from App integrity to
the Firebase Android app (project `travel-buddy-tb`). Without it, "Continue with Google"
fails in apps installed from Play. Firebase then updates the Android OAuth client, and
`mobile/google-services.json` needs to be downloaded again for the next build.

## 2. App content

### Privacy policy

URL: `https://travel-buddy-web-production.vercel.app/legal/privacy`.
**Owner:** today that page is a short summary marked "Draft — pending legal review". Play
needs a complete policy: who we are, what we collect, why, who receives it, how long it is
kept, and how to delete it. A draft is in [web-pages.md](web-pages.md) §1. It needs the
controller's legal name and contact, then legal review and publishing by the web session.

### App access

All functionality beyond browsing needs an account. Choose "All or some functionality is
restricted" and give:

- Username / password of the review account (see §4);
- Instructions: "Browsing destinations and stories works without an account. Sign in with
  the account above to try trips, places, maps, travel groups, group chat and voice rooms.
  The account has Premium so it can create a group."

### Ads

**No**, the app contains no ads.

### Content rating (IARC questionnaire)

Category: the social / user-generated content category (a travel guide with user posts and
chat between users), not "Game" and not "Reference".

| Question                                              | Answer                                                                                                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Violence, blood, fear                                 | No                                                                                                                                              |
| Sexuality, nudity                                     | No                                                                                                                                              |
| Language (profanity, crude humour)                    | No (user content is moderated; not part of the app)                                                                                             |
| Controlled substances (drugs, alcohol, tobacco)       | No                                                                                                                                              |
| Gambling (real or simulated)                          | No. Coins are bought and spent inside the app; there are no chance-based rewards, wagers, raffles or cash-out                                   |
| Miscellaneous: users can interact or exchange content | **Yes**: posts, comments, direct and group chats, photos, voice messages, live voice rooms                                                      |
| Shares the user's location with other users           | **Yes**, conservatively: traveler discovery (opt-in, off by default) shows other travellers your city or neighbourhood, never an exact position |
| Allows digital purchases                              | **Yes**: Premium and coin packs through Google Play billing                                                                                     |
| Unrestricted internet or web browser                  | No                                                                                                                                              |

### Target audience and content

Age groups: **18 and over only**. Sign-up asks for the date of birth, keeps only the year and
refuses anyone younger than `MINIMUM_AGE` (18). Not designed for children; no child-directed content. Answer **No**
to "Could your store listing unintentionally appeal to children?".

### News app

No.

### Data safety

General questions:

| Question                                                              | Answer                                                                                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Does the app collect or share any of the required user data types?    | Yes                                                                                                                                           |
| Is all collected data encrypted in transit?                           | Yes (HTTPS, TLS 1.2+)                                                                                                                         |
| Do you provide a way for users to request that their data be deleted? | Yes: in the app and on the website (Settings → Delete account), and by email from the account deletion page (§2 _Account deletion_)           |
| Data shared with third parties                                        | **None.** Hosting, database, sign-in, voice relay and store billing are service providers acting for us, which Play does not count as sharing |

Data types (collected, not shared, not sold; "Ephemeral" means processed in memory only, never
stored):

| Play category → type                        | Collected                                                                                                                 | Ephemeral                                                    | Required or optional     | Purposes                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------ |
| Location → Approximate location             | Yes                                                                                                                       | **Yes** (used for one lookup, never stored)                  | Optional                 | App functionality                                            |
| Location → Precise location                 | Yes                                                                                                                       | **Yes** (rounded to about 110 m on the device, never stored) | Optional                 | App functionality                                            |
| Personal info → Name                        | Yes (display name, which people may set to their real name)                                                               | No                                                           | Required                 | App functionality, Account management                        |
| Personal info → Email address               | Yes                                                                                                                       | No                                                           | Required                 | App functionality, Account management                        |
| Personal info → User IDs                    | Yes                                                                                                                       | No                                                           | Required                 | App functionality, Account management                        |
| Personal info → Other info                  | Yes (date of birth for the age check, of which only the year is kept; optional profile details such as bio and home city) | No                                                           | Required (date of birth) | App functionality, Account management                        |
| Financial info → Purchase history           | Yes (Google Play purchases of Premium and coins; no card details)                                                         | No                                                           | Optional                 | App functionality                                            |
| Messages → Other in-app messages            | Yes (direct and group chats)                                                                                              | No                                                           | Optional                 | App functionality                                            |
| Photos and videos → Photos                  | Yes (photos people post or send)                                                                                          | No                                                           | Optional                 | App functionality                                            |
| Audio → Voice or sound recordings           | Yes (voice messages up to 3 minutes are stored; voice-room audio is relayed live and not recorded)                        | No                                                           | Optional                 | App functionality                                            |
| App activity → Other user-generated content | Yes (stories, comments, trips, saved places, challenge answers)                                                           | No                                                           | Optional                 | App functionality                                            |
| App activity → Other actions                | Yes (follows, reactions, bookmarks, group memberships)                                                                    | No                                                           | Optional                 | App functionality                                            |
| Device or other IDs                         | Yes (device id for sessions and offline-guide licences; push token for notifications)                                     | No                                                           | Required                 | App functionality, Fraud prevention, security and compliance |

Answer **not collected** for: Videos (video posts are off in production), Files and docs,
Calendar, Contacts, Web browsing, In-app search history, Installed apps, App interactions
(no analytics SDK), Crash logs and Diagnostics (no crash or analytics SDK), Health and
fitness, Financial info other than purchase history, Address, Phone number, Race and
ethnicity, Political or religious beliefs, Sexual orientation.

### Account deletion

- In-app path: Profile → Settings → Delete account (30-day grace period, cancellable, then
  full deletion).
- Web URL: `https://travel-buddy-web-production.vercel.app/legal/account-deletion`. It explains the
  way in the app, on the website (Settings → Delete account) and by email, and what a person
  with a subscription has to do first (cancel it in the store).
- What is deleted: the account and everything linked to it (profile, stories, comments,
  messages, photos, voice messages, trips, group memberships). What is kept: purchase records
  for 7 years for tax law, pseudonymized; moderation records for the periods in docs/15.

### Government apps, financial features, health

Not a government app. No financial features (Premium and coins are store purchases). No
health features.

### Foreground service permissions

`FOREGROUND_SERVICE_MEDIA_PLAYBACK`. Declare type **Media playback** with this
description:

> Audio tours: the narration of a walking tour the traveller started keeps playing with the
> screen off or while another app is open, with play/pause and seek controls in the media
> notification and on the lock screen. The service runs only while a tour is playing or
> paused and stops when the traveller leaves the tour.

Impact if deferred or interrupted: the narration stops in the middle of a stop while the
traveller walks with the phone locked. Video link: **Owner:** a short screen recording
(start a tour, lock the screen, narration continues with lock-screen controls), uploaded
unlisted to YouTube or a public Drive link.

### Child safety standards (required for social apps)

- Standards URL: `https://travel-buddy-web-production.vercel.app/legal/child-safety`.
- In-app reporting: yes (report on profiles, stories, comments and messages; `minor_safety`
  reports go first in the staff queue).
- Compliance with child safety laws: yes, as a commitment the owner runs: staff remove CSAM
  at once, preserve the evidence and report it to the NCMEC CyberTipline and the relevant
  authorities. Automated hash matching of uploads (PhotoDNA or similar) is **not built** yet
  (docs/08 T-MED-03); reports are handled by staff from the moderation queue.
- Child-safety point of contact: the developer, with the account's contact email (owner,
  2026-12-28). Google writes there about CSAE, so the mailbox has to be read.

## 3. Store settings

| Setting       | Value                                                                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App category  | Travel & Local                                                                                                                                                                |
| Tags          | Travel guide, Travel planning, Social                                                                                                                                         |
| Contact email | The Play account's contact email (owner, 2026-12-28). `SUPPORT_EMAIL` on the production API has the same address, so the app's Help screen matches                            |
| Website       | `https://travel-buddy-web-production.vercel.app`                                                                                                                              |
| Countries     | **All countries** (owner, 2026-12-28: Travel Buddy is a global app). The privacy policy therefore has to cover the GDPR (EU, UK) and the LGPD (Brazil) from the first release |
| Pricing       | Free, with in-app purchases                                                                                                                                                   |

## 4. Before the review

1. **Review account:** on production since 2026-12-28 (owner approved): private profile
   `app_review`, Premium until 2027-12-29, 200 coins, a private Lisbon trip and a private group.
   It is the only test-like data allowed on production. Its login goes only into Play Console
   and App Store Connect, never into this repository. Its email still has to be confirmed
   (link sent); until then it cannot post or ask to connect. Delete it after review if wanted.
2. **Play billing:** create the Premium subscriptions and the four coin consumables in Play
   Console with the product ids the API lists (`GET /v1/billing/products`). Then add the
   Play service account and the RTDN Pub/Sub push to `/v1/billing/webhooks/google`, and the
   `GOOGLE_*` settings on the production API (docs/14 §6 item 7).
3. **Developer account:** created on 2026-12-28 as a personal account ("Travel Buddy App"),
   declared as a trader. The Android device check is done. Google is reviewing the identity
   documents. The contact phone and the public phone are confirmed after that, each with its own
   code by SMS or call, and only then does "Create app" unlock.
4. **Order of the tests:** an internal test (up to 100 testers) can start as soon as the app
   exists. The closed test needs the whole app setup finished first: the three public pages, the
   review account and the declarations in §2. A personal account must then keep at least 12
   testers opted in for 14 days in a row before it can ask for production access
   ([Google's rule](https://support.google.com/googleplay/android-developer/answer/14151465)).
   An organization account (D-U-N-S number) skips this.
5. **APKs shared outside Play:** Android's developer verification covers only participating
   stores today (in Brazil since 2026-09-30) and extends to all apps in 2027
   ([Google's timeline](https://developer.android.com/developer-verification)). Before then,
   register `com.edumes.travelbuddy` with the GitHub APK's signing key in Play Console, or stop
   sharing APKs.
