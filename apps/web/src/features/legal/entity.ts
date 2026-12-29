/**
 * The owner's details that the full legal texts need. Google Play checks the privacy policy, account
 * deletion and child-safety pages; both stores also want complete terms and community rules.
 *
 * A document is published only once every field it uses is filled in. Until then
 * /legal/account-deletion and /legal/child-safety return 404, and the others keep their "draft"
 * summary. Set only the owner's real details, never placeholders.
 */
export interface LegalEntity {
  /** Legal name of the person or business that runs Travel Buddy, as shown on Google Play. */
  legalName: string;
  /** Postal address, on one line. */
  postalAddress: string;
  /** Contact for anything about personal data. */
  privacyEmail: string;
  /** Where people without the app ask for account deletion. */
  supportEmail: string;
  /** Child-safety point of contact, as Google Play requires. */
  childSafetyContact: { role: string; email: string };
  /** What protects transfers to the United States (docs/15 §2 lists each provider's terms). */
  transferMechanism: string;
  /** Publication date of the privacy policy, YYYY-MM-DD. */
  privacyUpdated: string;
  /** Publication date of the terms, community guidelines and cookie policy, YYYY-MM-DD. */
  termsUpdated: string;
}

export type LegalEntityDraft = { [K in keyof LegalEntity]: LegalEntity[K] | null };

/**
 * The owner's name, address and mailbox come from the environment, because this repository is
 * public and they are one person's details. Only the production site sets them, so the demo and
 * local builds never publish these pages. The wording and its date belong to the text: when it
 * changes, change the date here and `PRIVACY_VERSION` or `TERMS_VERSION` on the production API.
 */
export function entityFromEnv(source: Record<string, string | undefined>): LegalEntityDraft {
  const read = (name: string) => source[name]?.trim() || null;
  const legalName = read('LEGAL_NAME');
  const email = read('LEGAL_CONTACT_EMAIL');
  return {
    legalName,
    postalAddress: read('LEGAL_ADDRESS'),
    privacyEmail: email,
    supportEmail: email,
    childSafetyContact: legalName && email ? { role: `developer, ${legalName}`, email } : null,
    transferMechanism:
      'the standard contractual clauses approved by the European Commission, which are part of our agreements with these providers, and with the EU–US Data Privacy Framework where a provider is certified',
    privacyUpdated: '2026-12-28',
    termsUpdated: '2026-12-29',
  };
}

export const LEGAL_ENTITY: LegalEntityDraft = entityFromEnv(process.env);

export const FULL_TEXT_DOCS = ['terms', 'privacy', 'cookies', 'community-guidelines', 'account-deletion', 'child-safety'] as const;
export type FullTextDoc = (typeof FULL_TEXT_DOCS)[number];

/** Fields each document prints, plus those of the unpublished-until-ready pages it links to. */
const NEEDS = {
  privacy: ['legalName', 'postalAddress', 'privacyEmail', 'transferMechanism', 'privacyUpdated', 'supportEmail'],
  'account-deletion': ['supportEmail'],
  'child-safety': ['childSafetyContact'],
  terms: ['legalName', 'postalAddress', 'supportEmail', 'termsUpdated', 'childSafetyContact'],
  'community-guidelines': ['supportEmail', 'termsUpdated', 'childSafetyContact'],
  cookies: ['privacyEmail', 'termsUpdated'],
} as const satisfies Record<FullTextDoc, readonly (keyof LegalEntity)[]>;

const EMAIL = /^[^\s@[\]]+@[^\s@[\]]+\.[^\s@[\]]+$/;
const PLACEHOLDER = /\[|\]|OWNER|TODO|TBD|…|\.\.\.|example\.(com|org)/i;

function filled(key: keyof LegalEntity, value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (key === 'childSafetyContact') {
    const c = value as LegalEntity['childSafetyContact'];
    return filled('legalName', c.role) && EMAIL.test(c.email) && !PLACEHOLDER.test(c.email);
  }
  if (typeof value !== 'string' || value.trim().length < 2 || PLACEHOLDER.test(value)) return false;
  if (key.endsWith('Email')) return EMAIL.test(value);
  if (key.endsWith('Updated')) return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  return true;
}

/** True when every detail `doc` prints is filled in with a real value. */
export function isPublishable(doc: FullTextDoc, entity: LegalEntityDraft = LEGAL_ENTITY): boolean {
  return NEEDS[doc].every((key) => filled(key, entity[key]));
}

/** The entity narrowed to a complete one, or null when `doc` cannot be published yet. */
export function entityFor(doc: FullTextDoc, entity: LegalEntityDraft = LEGAL_ENTITY): LegalEntity | null {
  return isPublishable(doc, entity) ? (entity as LegalEntity) : null;
}
