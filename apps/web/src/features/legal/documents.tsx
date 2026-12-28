import { Link } from '@/i18n/navigation';
import type { LegalEntity } from './entity';

/**
 * Full legal texts for Google Play (privacy policy, account deletion, child safety). They come from
 * the drafts in mobile/store/google-play/web-pages.md, whose facts come from docs/15 (records of
 * processing). Change those first if something here is wrong.
 *
 * English only until counsel has reviewed the texts; other locales show these with a note.
 * Each document renders only with a complete entity, so a placeholder can never go live
 * (see entity.ts).
 */

const longDate = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const Mail = ({ to }: { to: string }) => <a href={`mailto:${to}`}>{to}</a>;

type PrivacyEntity = Pick<LegalEntity, 'legalName' | 'postalAddress' | 'privacyEmail' | 'transferMechanism' | 'privacyUpdated'>;

const PROCESSING: { data: string; why: string; kept: React.ReactNode }[] = [
  {
    data: 'Email address, sign-in details (through Google Firebase Authentication, including “Continue with Google”), your birth year and your consents',
    why: 'To create and secure your account',
    kept: 'While you have an account',
  },
  { data: 'Your profile: display name, photo, bio and the details you choose to add', why: 'To show your profile to other travellers', kept: 'Until you change or delete it' },
  {
    data: 'What you do in the app: stories, photos, comments, reactions, people you follow, trips, saved places, travel groups, challenge answers',
    why: 'To provide the features you use',
    kept: 'Until you delete it or your account',
  },
  {
    data: 'Messages: direct and group chats, photos and voice messages (up to 3 minutes)',
    why: 'To deliver your conversations',
    kept: 'For the life of the conversation; deleted with your account',
  },
  {
    data: 'Voice rooms in travel groups',
    why: 'Live audio is relayed to the people in the room and is never recorded. We keep who was in the room and when',
    kept: 'Room records 90 days after the room ends',
  },
  {
    data: 'Your device’s location, only when you use a feature that needs it (nearby stories, places near me, “use my current location”) and only if you allow it',
    why: 'To find your city or places near you',
    kept: (
      <>
        <strong>Not stored.</strong> It is rounded to about 110 m on your device and used once
      </>
    ),
  },
  {
    data: 'Traveler discovery, if you turn it on (off by default)',
    why: 'To let other travellers at the same destination find you. Others see only your city or neighbourhood, never your exact position',
    kept: 'Until the discovery session ends or you turn it off',
  },
  {
    data: 'Purchases: Premium and coin packs bought through Google Play or the App Store, or on our website through Stripe; your coin history',
    why: 'To give you what you bought and for tax law',
    kept: '7 years, then deleted; pseudonymized if you delete your account earlier. We never receive your card details',
  },
  {
    data: 'The push address of your phone or browser, if you allow notifications',
    why: 'To send you notifications. They can name a person, a group or a title, but never quote a private message',
    kept: 'Until you sign out on that device',
  },
  {
    data: 'Your IP address, when you open the Companions map',
    why: 'To start the map near your city. We look it up on our own servers',
    kept: <strong>Not stored</strong>,
  },
  {
    data: 'Device and session details: device id, platform, last IP address of a session; short-lived counts of requests',
    why: 'To keep your account secure, stop abuse and manage offline guides',
    kept: 'While the session or licence lasts; request counts for hours to days',
  },
  { data: 'Reports and moderation records', why: 'To keep the community safe', kept: 'Reports 12 months after they are resolved; moderation actions 3 years' },
];

export function PrivacyPolicy({ entity }: { entity: PrivacyEntity }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">Last updated: {longDate(entity.privacyUpdated)}</p>
      <p>
        Travel Buddy is a travel guide and a community of travellers. This policy explains what personal data we collect when you use the Travel Buddy
        app and website, why, who receives it, how long we keep it and what you can do about it.
      </p>

      <h2>Who we are</h2>
      <p>
        The service is run by {entity.legalName}, {entity.postalAddress} (“Travel Buddy”, “we”). For anything about your data, write to{' '}
        <Mail to={entity.privacyEmail} />.
      </p>

      <h2>Who can use Travel Buddy</h2>
      <p>You must be 18 or older. We ask for your date of birth when you sign up, keep only the year, and refuse younger people.</p>

      <h2>What we collect and why</h2>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th scope="col">Data</th>
              <th scope="col">Why</th>
              <th scope="col">Kept</th>
            </tr>
          </thead>
          <tbody>
            {PROCESSING.map((row) => (
              <tr key={row.data}>
                <td>{row.data}</td>
                <td>{row.why}</td>
                <td>{row.kept}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        We use most of this data to give you the service you signed up for (our contract with you). We ask for your consent for your device’s
        location and for traveler discovery. We rely on our legitimate interest in keeping people safe and the service working for security records,
        request counts, the start of the Companions map and moderation. We keep purchase records because tax law requires it.
      </p>
      <p>We do not sell your data, we show no ads, and we use no advertising or analytics trackers in the app or on the website.</p>
      <p>
        The website uses only cookies that are strictly necessary to sign you in, keep your session secure and remember your language; see our{' '}
        <Link href="/legal/cookies">cookie policy</Link>.
      </p>

      <h2>Who receives your data</h2>
      <p>Only service providers that run parts of Travel Buddy for us, under contract:</p>
      <ul>
        <li>Google (Firebase Authentication for sign-in; Firebase Cloud Messaging for notifications on Android; Google Play for purchases);</li>
        <li>Vercel (hosts our servers and website, United States);</li>
        <li>Supabase (database and file storage, United States);</li>
        <li>LiveKit (relays voice-room audio; it receives your user id and display name, and records nothing);</li>
        <li>
          Expo (passes notifications on to Google and Apple; it receives the push address of your phone and the text of the notification, United
          States);
        </li>
        <li>Apple (notifications on iPhone; App Store purchases) and Stripe (website payments);</li>
        <li>the push service of your browser, if you allow notifications on the website (we encrypt the content for your browser);</li>
        <li>
          maps load map tiles from OpenFreeMap directly from your device (the app also loads the map software from jsDelivr), and the website can load
          photos of places from Wikimedia Commons, so those services see your IP address and what you view.
        </li>
      </ul>
      <p>Other travellers see what you choose to share: your profile, your posts, and your messages to them.</p>

      <h2>Features not in use</h2>
      <p>
        AI trip planning, the AI travel assistant, automatic post translation, video posts and the guides and travel companies marketplace are not
        available today. If we turn them on, we will update this policy first.
      </p>

      <h2>International transfers</h2>
      <p>Our providers store data in the United States. We protect these transfers with {entity.transferMechanism}.</p>

      <h2>Your rights</h2>
      <p>You can:</p>
      <ul>
        <li>download a copy of your data: in the app, Settings → Your data;</li>
        <li>correct your profile at any time;</li>
        <li>
          delete your account: in the app or on the website, Settings → Delete account, or see{' '}
          <Link href="/legal/account-deletion">Delete your account</Link>;
        </li>
        <li>withdraw a consent (location permission, traveler discovery) at any time;</li>
        <li>object to or ask us to restrict processing, by writing to the contact above.</li>
      </ul>
      <p>Depending on where you live (for example the EU GDPR or Brazil’s LGPD), you can also complain to your data protection authority.</p>

      <h2>Security</h2>
      <p>
        All connections use HTTPS. Private photos and voice messages are only reachable through short-lived signed links. Staff access to accounts
        requires two-factor authentication and a reason, and is logged.
      </p>

      <h2>Changes</h2>
      <p>We will post changes here and tell you in the app before significant changes take effect.</p>
    </>
  );
}

export function AccountDeletion({ entity }: { entity: Pick<LegalEntity, 'supportEmail'> }) {
  return (
    <>
      <p>You can delete your Travel Buddy account and its data at any time.</p>

      <h2>How to delete your account</h2>
      <ul>
        <li>
          <strong>In the app:</strong> Profile → Settings → Delete account.
        </li>
        <li>
          <strong>On the website:</strong> sign in, open <Link href="/settings">Settings</Link> and choose Delete account.
        </li>
        <li>
          <strong>If you can’t sign in:</strong> write to <Mail to={entity.supportEmail} /> from the email address of your account, with the subject
          “Delete my account”. We confirm and delete it within 30 days.
        </li>
      </ul>

      <h2>What happens next</h2>
      <ul>
        <li>
          You have <strong>30 days</strong> to change your mind: signing in again during that time cancels the deletion. After that it is deleted for
          good.
        </li>
        <li>We delete your profile, stories, photos, comments, messages, voice messages, trips, saved places and group memberships.</li>
        <li>
          We keep only what the law requires: purchase records for 7 years for tax purposes, with your identity removed; and records of safety reports
          and moderation actions for the periods in our <Link href="/legal/privacy">privacy policy</Link>.
        </li>
        <li>Before deleting, you can download a copy of your data in the app: Settings → Your data.</li>
      </ul>
    </>
  );
}

export function ChildSafety({ entity }: { entity: Pick<LegalEntity, 'childSafetyContact'> }) {
  const contact = entity.childSafetyContact;
  return (
    <>
      <p>
        Travel Buddy is for adults (18+) and has <strong>zero tolerance</strong> for child sexual abuse and exploitation (CSAE), including child sexual
        abuse material (CSAM), grooming, sexualising minors, and any attempt to contact a minor for sexual purposes.
      </p>

      <h2>What is prohibited</h2>
      <p>
        Any content, message or behaviour that sexualises, exploits or endangers a child, in public posts, comments, private and group chats, photos,
        voice messages and voice rooms.
      </p>

      <h2>How to report</h2>
      <p>
        In the app, open the menu on the profile, story, comment or message and choose <strong>Report</strong>, then the child safety reason. On the
        website you can report a story the same way. You can also write to <Mail to={contact.email} />. If a child is in immediate danger, contact your local police first.
      </p>

      <h2>What we do</h2>
      <ul>
        <li>Child safety reports go to the top of our moderation queue and are reviewed by staff with priority.</li>
        <li>We remove the content, suspend the accounts involved and preserve the evidence.</li>
        <li>We report CSAM to the National Center for Missing &amp; Exploited Children (NCMEC) and to the relevant authorities, as the law requires.</li>
        <li>We cooperate with law enforcement requests made through legal process.</li>
      </ul>

      <h2>Minimum age</h2>
      <p>Accounts must belong to people aged 18 or over. We remove accounts we believe belong to minors.</p>

      <h2>Contact</h2>
      <p>
        Our child safety point of contact is the {contact.role}: <Mail to={contact.email} />.
      </p>
    </>
  );
}
