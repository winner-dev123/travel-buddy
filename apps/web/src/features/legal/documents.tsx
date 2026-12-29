import { Link } from '@/i18n/navigation';
import type { LegalEntity } from './entity';

/**
 * Full legal texts of the website, which both app stores link to. The facts come from docs/15 (records
 * of processing), docs/07 (subscriptions) and ADR-0042 (coins). Change those first if something here
 * is wrong.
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
          “Delete my account”. We reply to that address to check that it is you, and then start the deletion. The same 30 days apply.
        </li>
      </ul>

      <h2>If you pay for Premium</h2>
      <ul>
        <li>
          <strong>Bought in Google Play or the App Store:</strong> deleting your account does not cancel the subscription, and the store goes on
          charging you. Cancel it in the store first: <a href="https://play.google.com/store/account/subscriptions">Google Play subscriptions</a> or{' '}
          <a href="https://apps.apple.com/account/subscriptions">App Store subscriptions</a>.
        </li>
        <li>
          <strong>Bought on our website:</strong> it stops renewing when you ask for the deletion, and it does not start again by itself if you keep
          your account. Premium ends when the account is deleted, even if part of the paid period is left.
        </li>
      </ul>

      <h2>What happens next</h2>
      <ul>
        <li>
          You have <strong>30 days</strong> to change your mind: signing in again during that time cancels the deletion. After that it is deleted for
          good.
        </li>
        <li>
          We delete your profile, stories, photos, comments, messages, voice messages, trips, saved places and group memberships. Coins you have left
          are lost.
        </li>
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

type TermsEntity = Pick<LegalEntity, 'legalName' | 'postalAddress' | 'supportEmail' | 'termsUpdated'>;

export function TermsOfService({ entity }: { entity: TermsEntity }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">Last updated: {longDate(entity.termsUpdated)}</p>
      <p>
        These terms are the agreement between you and {entity.legalName}, {entity.postalAddress} (“Travel Buddy”, “we”), who runs the Travel Buddy app
        and website. By creating an account you accept these terms and our <Link href="/legal/community-guidelines">community guidelines</Link>. Our{' '}
        <Link href="/legal/privacy">privacy policy</Link> explains how we use your data.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You must be 18 or older.</li>
        <li>Give true details, keep your password safe and do not let others use your account.</li>
        <li>
          You can leave at any time: see <Link href="/legal/account-deletion">Delete your account</Link>.
        </li>
      </ul>

      <h2>What you post</h2>
      <ul>
        <li>You keep all your rights to your stories, photos, messages and other content.</li>
        <li>
          To run the service, we need your permission to store, copy, resize and show your content to the people you share it with. This permission is
          free, worldwide and non-exclusive. It ends when you delete the content or your account, except for copies the law or a safety case requires us
          to keep.
        </li>
        <li>Post only what you made or are allowed to share.</li>
      </ul>

      <h2>Rules and moderation</h2>
      <p>
        We have no tolerance for objectionable content or abusive people. The <Link href="/legal/community-guidelines">community guidelines</Link> and the{' '}
        <Link href="/legal/child-safety">child safety standards</Link> say what is not allowed. You can report content and people in the app, and block
        anyone.
      </p>
      <p>
        We can remove content, limit features, and suspend or close an account that breaks the rules or the law. If you think we made a mistake, write to{' '}
        <Mail to={entity.supportEmail} /> and a person will look at it again.
      </p>

      <h2>Premium</h2>
      <ul>
        <li>We show the price and the period before you pay.</li>
        <li>Monthly and yearly Premium renew automatically until you cancel. Passes last for a fixed time and do not renew.</li>
        <li>
          Cancel where you bought it: in Google Play, in the App Store (at least 24 hours before the period ends), or on our website. Premium then stays
          until the end of the period you paid for. Deleting the app or your account does not cancel a store subscription.
        </li>
      </ul>

      <h2>Coins</h2>
      <ul>
        <li>Coins work only inside Travel Buddy: for example to create a group, add seats, reward members or offer a game prize.</li>
        <li>Coins are not money. They cannot be sold, exchanged for cash or used outside the app.</li>
        <li>They do not expire, but they are lost when your account is deleted.</li>
      </ul>

      <h2>Refunds</h2>
      <p>
        Google Play and the App Store handle refunds for purchases made in the app, under their own rules. For a purchase on our website, write to{' '}
        <Mail to={entity.supportEmail} />. When a purchase is refunded, the Premium or the coins it gave are taken back. You always keep the rights the
        law gives you, for example the right to withdraw from an online purchase: 7 days in Brazil, and in many cases 14 days in the EU and the UK.
      </p>

      <h2>Games and prizes</h2>
      <p>
        Group games are free to enter. The organiser of a game is responsible for the prize they offer. Entry fees, raffles, bets and cash prizes are not
        allowed. Google and Apple do not sponsor these games and have no part in them.
      </p>

      <h2>Meeting other travellers</h2>
      <p>
        We do not check the identity or the background of travellers. Meet in public places first, tell someone you trust where you are going, and do not
        send money to people you have not met. Plans you make with other travellers are between you and them.
      </p>

      <h2>Travel information</h2>
      <p>
        Guides, maps, opening hours and tips come from our editors, other travellers and open data. They can be incomplete or out of date. Check official
        sources before you travel, above all on safety, health and visas.
      </p>

      <h2>Our responsibility</h2>
      <p>
        We work to keep Travel Buddy running, but we cannot promise that it is always available or free of mistakes, and features can change. We answer for
        damage we cause on purpose or through serious negligence, and in every case where the law does not let us limit it, including your rights as a
        consumer. Otherwise we are not responsible for what other people do or post, or for losses that nobody could have expected.
      </p>

      <h2>Changes and ending</h2>
      <p>
        We tell you in the app before an important change to these terms applies. If you do not agree with it, you can delete your account. We can end this
        agreement if you break these terms seriously or repeatedly.
      </p>

      <h2>Law</h2>
      <p>
        Brazilian law applies. If you are a consumer in another country, you also keep the protection of the mandatory laws of that country, and you can go
        to its courts.
      </p>

      <h2>If you got the app from the App Store</h2>
      <ul>
        <li>This agreement is between you and us, not with Apple. Apple is not responsible for the app or its content and does not have to support it.</li>
        <li>You may use the app on Apple devices that you own or control, as the App Store’s usage rules allow. You may not pass this right on.</li>
        <li>
          If the app does not meet a warranty that applies to it, you can tell Apple, and Apple will refund the price you paid for the app, if any. Apple
          has no other warranty obligation.
        </li>
        <li>
          We, not Apple, answer claims about the app, including claims about product liability, consumer protection, privacy and intellectual property.
        </li>
        <li>
          You confirm that you are not in a country under a United States embargo, or named by its government as supporting terrorism, and that you are not
          on its lists of prohibited or restricted parties.
        </li>
        <li>Follow the terms of others that apply while you use the app, such as those of your mobile data plan.</li>
        <li>Apple and its subsidiaries are third-party beneficiaries of this agreement and may enforce it against you.</li>
      </ul>

      <h2>Contact</h2>
      <p>
        {entity.legalName}, {entity.postalAddress}, <Mail to={entity.supportEmail} />.
      </p>
    </>
  );
}

export function CommunityGuidelines({ entity }: { entity: Pick<LegalEntity, 'supportEmail' | 'termsUpdated'> }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">Last updated: {longDate(entity.termsUpdated)}</p>
      <p>
        Travel Buddy is a place for adults to share trips and travel together. These rules apply everywhere: profiles, stories, comments, photos, private
        and group chats, voice messages, voice rooms, groups and games.
      </p>

      <h2>Be respectful</h2>
      <ul>
        <li>No harassment, threats, bullying or unwanted sexual messages.</li>
        <li>
          No hate: nothing that attacks or demeans people for their race, ethnicity, nationality, religion, disability, age, sex, sexual orientation or
          gender identity.
        </li>
        <li>If someone does not want to talk, connect or meet, leave them alone.</li>
      </ul>

      <h2>Keep people safe</h2>
      <ul>
        <li>
          Zero tolerance for the sexual abuse or exploitation of children. See our <Link href="/legal/child-safety">child safety standards</Link>.
        </li>
        <li>No violence, calls for violence, or praise for terrorism or other violent acts.</li>
        <li>Nothing that encourages suicide, self-harm or eating disorders.</li>
        <li>No nudity or sexual content, and no offers of sexual services.</li>
        <li>No illegal goods or activities, such as drugs, weapons, or trade in people or protected animals.</li>
      </ul>

      <h2>Be honest</h2>
      <ul>
        <li>No scams, fake offers or requests for money.</li>
        <li>Do not pretend to be another person, a business or an authority.</li>
        <li>No spam, bulk messages or fake accounts.</li>
      </ul>

      <h2>Respect privacy and rights</h2>
      <ul>
        <li>Do not share other people’s private information, such as an address, phone number, document, exact location or intimate image.</li>
        <li>Do not record voice rooms, and do not pass on private messages without permission.</li>
        <li>Post only what you made or are allowed to share.</li>
      </ul>

      <h2>Groups, games and coins</h2>
      <ul>
        <li>Group owners and admins follow these rules too, and act when members break them.</li>
        <li>Games are free to enter. No entry fees, raffles, bets or cash prizes, and no task that is dangerous or illegal.</li>
        <li>Never use coins or gifts to pay for or reward something that breaks these rules.</li>
      </ul>

      <h2>Report and block</h2>
      <ul>
        <li>
          In the app, open the menu on a profile, story, comment, message, group or game and choose <strong>Report</strong>. We never tell the person who
          reported them.
        </li>
        <li>You can block anyone. You then no longer see each other’s profiles, stories, trips or messages, and they are not told.</li>
        <li>If someone is in danger, call the local emergency services first.</li>
      </ul>

      <h2>What we do</h2>
      <ul>
        <li>Our team reviews reports. Reports about the safety of children come first.</li>
        <li>
          We can remove content, show it to fewer people, warn someone, limit what they can do (posting, commenting, messages and more), or suspend or
          close the account. In serious cases we act at once and inform the authorities.
        </li>
        <li>
          The app shows a limit on your account and when it ends. If you think we made a mistake, write to <Mail to={entity.supportEmail} /> and a person
          will look at it again.
        </li>
      </ul>
    </>
  );
}

const COOKIES: { name: string; why: string; kept: string }[] = [
  { name: 'tb_session', why: 'Keeps you signed in. It is encrypted, and scripts on the page cannot read it', kept: 'Until you sign out, at most 60 days after your last visit' },
  { name: 'tb_csrf', why: 'Protects your account against forged requests from other sites', kept: '30 days' },
  { name: 'tb_idp_flow', why: 'Carries you through signing in or resetting your password', kept: '1 hour' },
  { name: 'tb_idp_pending', why: 'Lets you finish creating your account or choosing a new password', kept: '15 minutes' },
  { name: 'NEXT_LOCALE', why: 'Remembers the language you chose', kept: 'Until you close the browser' },
];

export function CookiePolicy({ entity }: { entity: Pick<LegalEntity, 'privacyEmail' | 'termsUpdated'> }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">Last updated: {longDate(entity.termsUpdated)}</p>
      <p>
        The Travel Buddy website uses only the cookies it needs to work. It has no advertising or analytics cookies, so there is no cookie banner to accept.
      </p>
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th scope="col">Cookie</th>
              <th scope="col">Why</th>
              <th scope="col">Kept</th>
            </tr>
          </thead>
          <tbody>
            {COOKIES.map((cookie) => (
              <tr key={cookie.name}>
                <td>
                  <code>{cookie.name}</code>
                </td>
                <td>{cookie.why}</td>
                <td>{cookie.kept}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Storage on your device</h2>
      <p>
        Your browser also keeps a few settings for the website on your device, such as the light or dark theme, unfinished stories and whether you turned
        location on. They are not used to follow you.
      </p>

      <h2>Other sites</h2>
      <p>“Continue with Google” opens a Google window, and paying opens a Stripe page. Those sites set their own cookies under their own policies.</p>

      <h2>Your choice</h2>
      <p>
        You can delete or block cookies in your browser. Without them you can still read the public pages, but you cannot stay signed in. Questions? Write
        to <Mail to={entity.privacyEmail} />.
      </p>
    </>
  );
}
