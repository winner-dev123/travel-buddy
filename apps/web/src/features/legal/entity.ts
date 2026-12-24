/**
 * The owner's details that the full legal texts need. Google Play requires three public pages:
 * the privacy policy, account deletion and child-safety standards. Drafts are in
 * mobile/store/google-play/web-pages.md.
 *
 * A document is published only once every field it uses is filled in. Until then
 * /legal/account-deletion and /legal/child-safety return 404, and /legal/privacy keeps its
 * "draft" summary. Fill these in only with the owner's real details, never with placeholders.
 */
export interface LegalEntity {
  /** Legal name of the business that runs Travel Buddy. */
  legalName: string;
  /** Postal address, on one line. */
  postalAddress: string;
  /** Contact for anything about personal data. */
  privacyEmail: string;
  /** Where people without the app ask for account deletion. */
  supportEmail: string;
  /** Child-safety point of contact, as Google Play requires. */
  childSafetyContact: { role: string; email: string };
  /** Counsel's wording, e.g. "standard contractual clauses approved by the European Commission". */
  transferMechanism: string;
  /** Publication date of the privacy policy, YYYY-MM-DD. */
  privacyUpdated: string;
}

export type LegalEntityDraft = { [K in keyof LegalEntity]: LegalEntity[K] | null };

export const LEGAL_ENTITY: LegalEntityDraft = {
  legalName: null,
  postalAddress: null,
  privacyEmail: null,
  supportEmail: null,
  childSafetyContact: null,
  transferMechanism: null,
  privacyUpdated: null,
};

export const FULL_TEXT_DOCS = ['privacy', 'account-deletion', 'child-safety'] as const;
export type FullTextDoc = (typeof FULL_TEXT_DOCS)[number];

/** Fields each document prints. The privacy policy links to account deletion, so it needs that page too. */
const NEEDS = {
  privacy: ['legalName', 'postalAddress', 'privacyEmail', 'transferMechanism', 'privacyUpdated', 'supportEmail'],
  'account-deletion': ['supportEmail'],
  'child-safety': ['childSafetyContact'],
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
  if (key === 'privacyUpdated') return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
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
