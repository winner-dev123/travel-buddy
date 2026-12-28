# Public web pages Google Play needs (drafts)

Google Play checks three public pages: the privacy policy, an account-deletion page and the
child-safety standards (social apps). The website's legal pages are owned by the web session
(`apps/web`, route `/legal/[doc]`). These are English drafts for it to publish and translate
into the site's five languages.

**Before publishing:**

- **Owner:** fill in the `[OWNER: …]` fields: the legal name of the business, its postal
  address and the contact addresses.
- Have the privacy policy reviewed by counsel: the lawful bases and transfer mechanisms are
  still open items in docs/15 §5.
- Keep the page in step with the production feature flags. The draft covers what production
  runs on 2026-12-24 and names the features that are off (AI, video, guides marketplace) as
  not in use.

Facts come from [docs/15](../../../docs/15-records-of-processing.md) (records of processing)
and [docs/14](../../../docs/14-store-readiness.md). Change those first if something here is
wrong.

---

## 1. Privacy policy (`/legal/privacy`)

**Privacy policy**

Last updated: [OWNER: publication date]

Travel Buddy is a travel guide and a community of travellers. This policy explains what
personal data we collect when you use the Travel Buddy app and website, why, who receives it,
how long we keep it and what you can do about it.

**Who we are.** The service is run by [OWNER: legal name], [OWNER: postal address]
("Travel Buddy", "we"). For anything about your data, write to [OWNER: privacy contact, e.g.
privacy@…].

**Who can use Travel Buddy.** You must be 18 or older. We ask for your birth year when you
sign up and refuse younger people.

**What we collect and why**

| Data                                                                                                                                                   | Why                                                                                                                             | Kept                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Email address, sign-in details (through Google Firebase Authentication, including "Continue with Google"), your birth year and your consents           | To create and secure your account                                                                                               | While you have an account                                                                                   |
| Your profile: display name, photo, bio and the details you choose to add                                                                               | To show your profile to other travellers                                                                                        | Until you change or delete it                                                                               |
| What you post: stories, photos, comments, reactions, trips, saved places, challenge answers                                                            | To provide the features you use                                                                                                 | Until you delete it or your account                                                                         |
| Messages: direct and group chats, photos and voice messages (up to 3 minutes)                                                                          | To deliver your conversations                                                                                                   | For the life of the conversation; deleted with your account                                                 |
| Voice rooms in travel groups                                                                                                                           | Live audio is relayed to the people in the room and **never recorded**. We keep who was in the room and when                    | Room records 90 days after the room ends                                                                    |
| Your device's location, only when you use a feature that needs it (nearby stories, places near me, "use my current location") and only if you allow it | To find your city or places near you                                                                                            | **Not stored.** It is rounded to about 110 m on your device and used once                                   |
| Traveler discovery, if you turn it on (off by default)                                                                                                 | To let other travellers at the same destination find you. Others see only your city or neighbourhood, never your exact position | Until the discovery session ends or you turn it off                                                         |
| Purchases: Premium and coin packs bought through Google Play or the App Store, or on our website through Stripe                                        | To give you what you bought and for tax law                                                                                     | 7 years, then deleted; pseudonymized if you delete your account earlier. We never receive your card details |
| Device and session details: device id, platform, last IP address of a session                                                                          | To keep your account secure and manage offline guides                                                                           | While the session or licence lasts                                                                          |
| Reports and moderation records                                                                                                                         | To keep the community safe                                                                                                      | Reports 12 months after they are resolved; moderation actions 3 years                                       |

We do not sell your data, we show no ads, and we use no advertising or analytics trackers in
the app.

**Who receives your data.** Only service providers that run parts of Travel Buddy for us,
under contract:

- Google (Firebase Authentication for sign-in; Google Play for purchases);
- Vercel (hosts our servers, United States);
- Supabase (database and file storage, United States);
- LiveKit (relays voice-room audio; it receives your user id and display name, and records
  nothing);
- Apple (App Store purchases) and Stripe (website payments);
- map pages load map tiles from OpenFreeMap and the map software from jsDelivr directly from
  your device, so those services see your IP address and the map area you view.

Other travellers see what you choose to share: your profile, your posts, and your messages to
them.

**Features not in use.** AI trip planning, the AI travel assistant, automatic post
translation, video posts and the guides and travel companies marketplace are not available
today. If we turn them on, we will update this policy first.

**International transfers.** Our providers store data in the United States. [OWNER / counsel:
the transfer mechanism, e.g. the EU–US Data Privacy Framework or standard contractual
clauses.]

**Your rights.** You can:

- download a copy of your data: in the app, Settings → Your data;
- correct your profile at any time;
- delete your account: Settings → Delete account (in the app or on the website), or see
  [Delete your account](/legal/account-deletion);
- withdraw a consent (location permission, traveler discovery) at any time;
- object to or ask us to restrict processing, by writing to the contact above.

Depending on where you live (for example the EU GDPR or Brazil's LGPD), you can also complain
to your data protection authority.

**Security.** All connections use HTTPS. Private photos and voice messages are only reachable
through short-lived signed links. Staff access to accounts requires two-factor
authentication, a reason, and is logged.

**Changes.** We will post changes here and tell you in the app before significant changes
take effect.

---

## 2. Delete your account (`/legal/account-deletion`)

**Delete your Travel Buddy account**

You can delete your account and its data at any time.

**In the app:** Profile → Settings → Delete account.

**On the website:** [sign in](/login), open Settings and choose Delete account.

**Without the app, or if you can't sign in:** write to [OWNER: support address] from the
email address of your account, with the subject "Delete my account". We confirm and delete it
within 30 days.

**What happens next**

- You have **30 days** to change your mind: signing in again during that time cancels the
  deletion. After that it is deleted for good.
- We delete your profile, stories, photos, comments, messages, voice messages, trips, saved
  places and group memberships.
- We keep only what the law requires: purchase records for 7 years for tax purposes, with
  your identity removed; and records of safety reports and moderation actions for the periods
  in our [privacy policy](/legal/privacy).
- Before deleting, you can download a copy of your data in the app: Settings → Your data.

---

## 3. Child safety standards (`/legal/child-safety`)

**Child safety standards**

Travel Buddy is for adults (18+) and has **zero tolerance** for child sexual abuse and
exploitation (CSAE), including child sexual abuse material (CSAM), grooming, sexualising
minors, and any attempt to contact a minor for sexual purposes.

**What is prohibited.** Any content, message or behaviour that sexualises, exploits or
endangers a child, in public posts, comments, private and group chats, photos, voice messages
and voice rooms.

**How to report.** In the app, open the menu on the profile, story, comment or message and
choose **Report**, then the child safety reason. You can also write to [OWNER: child-safety
contact address]. If a child is in immediate danger, contact your local police first.

**What we do.**

- Child safety reports go to the top of our moderation queue and are reviewed by staff with
  priority.
- We remove the content, suspend the accounts involved and preserve the evidence.
- We report CSAM to the National Center for Missing & Exploited Children (NCMEC) and to the
  relevant authorities, as the law requires.
- We cooperate with law enforcement requests made through legal process.

**Minimum age.** Accounts must belong to people aged 18 or over. We remove accounts we
believe belong to minors.

**Contact.** Our child safety point of contact is [OWNER: name or role, and email].
