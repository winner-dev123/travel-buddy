import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FLOW_COOKIE, PENDING_COOKIE } from '@/server/idp-flow';
import { CSRF_COOKIE, SESSION_COOKIE } from '@/server/session';
import { entityFor, entityFromEnv, FULL_TEXT_DOCS, isPublishable, type LegalEntityDraft } from './entity';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const { AccountDeletion, ChildSafety, CommunityGuidelines, CookiePolicy, PrivacyPolicy, TermsOfService } = await import('./documents');

const COMPLETE: LegalEntityDraft = {
  legalName: 'Viagem Boa Ltda',
  postalAddress: 'Rua das Flores 10, 01000-000 São Paulo, Brazil',
  privacyEmail: 'privacy@travelbuddy.test',
  supportEmail: 'support@travelbuddy.test',
  childSafetyContact: { role: 'Trust & Safety lead', email: 'safety@travelbuddy.test' },
  transferMechanism: 'standard contractual clauses approved by the European Commission',
  privacyUpdated: '2027-01-15',
  termsUpdated: '2027-01-16',
};

/** The demo and local builds: no owner details in the environment. */
const EMPTY = entityFromEnv({});

describe('legal documents: publishing', () => {
  it('publishes nothing while the owner details are empty', () => {
    expect(FULL_TEXT_DOCS.filter((doc) => isPublishable(doc, EMPTY))).toEqual([]);
  });

  it('publishes each document once the details it prints are filled in', () => {
    expect(isPublishable('account-deletion', { ...EMPTY, supportEmail: 'support@travelbuddy.test' })).toBe(true);
    expect(isPublishable('privacy', { ...EMPTY, supportEmail: 'support@travelbuddy.test' })).toBe(false);
    expect(entityFor('privacy', COMPLETE)).toBe(COMPLETE);
    expect(isPublishable('child-safety', COMPLETE)).toBe(true);
  });

  it('publishes every page when the site sets the owner details', () => {
    const site = { LEGAL_NAME: 'Ana Souza', LEGAL_ADDRESS: 'Rua das Flores 10, São Paulo, Brazil', LEGAL_CONTACT_EMAIL: ' ana@travelbuddy.test ' };
    const entity = entityFromEnv(site);
    expect(FULL_TEXT_DOCS.filter((doc) => !isPublishable(doc, entity))).toEqual([]);
    expect(entity.childSafetyContact).toEqual({ role: 'developer, Ana Souza', email: 'ana@travelbuddy.test' });
    expect(isPublishable('privacy', entityFromEnv({ ...site, LEGAL_ADDRESS: '' }))).toBe(false);
    expect(isPublishable('child-safety', entityFromEnv({ ...site, LEGAL_NAME: undefined }))).toBe(false);
  });

  it('refuses placeholders and malformed values', () => {
    expect(isPublishable('privacy', { ...COMPLETE, legalName: '[OWNER: legal name]' })).toBe(false);
    expect(isPublishable('privacy', { ...COMPLETE, privacyEmail: 'privacy@…' })).toBe(false);
    expect(isPublishable('account-deletion', { ...COMPLETE, supportEmail: 'support@example.com' })).toBe(false);
    expect(isPublishable('account-deletion', { ...COMPLETE, supportEmail: 'not an email' })).toBe(false);
    expect(isPublishable('privacy', { ...COMPLETE, privacyUpdated: 'January 2027' })).toBe(false);
    expect(isPublishable('child-safety', { ...COMPLETE, childSafetyContact: { role: 'TBD', email: 'safety@travelbuddy.test' } })).toBe(false);
  });
});

describe('legal documents: texts', () => {
  const entity = entityFor('privacy', COMPLETE)!;

  it('prints the owner details in the privacy policy, with no placeholder left', () => {
    const { container } = render(<PrivacyPolicy entity={entity} />);
    const text = container.textContent ?? '';
    expect(text).toContain('Viagem Boa Ltda, Rua das Flores 10');
    expect(text).toContain('Last updated: 15 January 2027');
    expect(text).toContain('standard contractual clauses');
    expect(text).toContain('Expo (passes notifications on to Google and Apple');
    expect(text).not.toMatch(/\[|OWNER/);
    expect(container.querySelector('a[href="mailto:privacy@travelbuddy.test"]')).toBeTruthy();
    expect(container.querySelector('a[href="/legal/account-deletion"]')).toBeTruthy();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(12);
  });

  it('offers the app, the website and email as ways to delete an account', () => {
    const { container } = render(<AccountDeletion entity={entity} />);
    expect(container.querySelector('a[href="/settings"]')).toBeTruthy();
    expect(container.querySelector('a[href="mailto:support@travelbuddy.test"]')).toBeTruthy();
    expect(container.textContent).toContain('30 days');
    expect(container.textContent).not.toMatch(/\[|OWNER/);
  });

  it('says what deleting an account does to a subscription, and where to cancel one', () => {
    const { container } = render(<AccountDeletion entity={entity} />);
    // Both stores ask for this: the steps a person has to take before deleting.
    expect(container.textContent).toContain('the store goes on charging you');
    expect(container.querySelector('a[href="https://play.google.com/store/account/subscriptions"]')).toBeTruthy();
    expect(container.querySelector('a[href="https://apps.apple.com/account/subscriptions"]')).toBeTruthy();
    expect(container.textContent).toContain('it stops renewing when you ask for the deletion');
  });

  it('names the child safety point of contact', () => {
    const { container } = render(<ChildSafety entity={entity} />);
    expect(container.textContent).toContain('Trust & Safety lead');
    expect(container.querySelectorAll('a[href="mailto:safety@travelbuddy.test"]')).toHaveLength(2);
    expect(container.textContent).not.toMatch(/\[|OWNER/);
  });

  it('has what the app stores ask of the terms of service', () => {
    const { container } = render(<TermsOfService entity={entity} />);
    const text = container.textContent ?? '';
    expect(text).toContain('Last updated: 16 January 2027');
    // Apple's minimum terms: name, address and contact, Apple's role, third-party beneficiary.
    expect(text.split('Viagem Boa Ltda, Rua das Flores 10')).toHaveLength(3);
    expect(text).toContain('not with Apple');
    expect(text).toContain('third-party beneficiaries');
    // Google Play and App Store: objectionable content, and how a subscription renews and ends.
    expect(text).toContain('no tolerance for objectionable content');
    expect(text).toContain('renew automatically until you cancel');
    expect(container.querySelector('a[href="/legal/community-guidelines"]')).toBeTruthy();
    expect(text).not.toMatch(/\[|OWNER/);
  });

  it('says in the community guidelines what is not allowed, how to report it and how to object', () => {
    const { container } = render(<CommunityGuidelines entity={entity} />);
    for (const topic of ['harassment', 'hate', 'children', 'violence', 'self-harm', 'sexual content', 'scams', 'private information', 'spam', 'Report']) {
      expect(container.textContent).toContain(topic);
    }
    expect(container.querySelector('a[href="/legal/child-safety"]')).toBeTruthy();
    expect(container.querySelector('a[href="mailto:support@travelbuddy.test"]')).toBeTruthy();
  });

  it('lists the cookies the website really sets', () => {
    const { container } = render(<CookiePolicy entity={entity} />);
    const names = [...container.querySelectorAll('tbody code')].map((el) => el.textContent);
    expect(names).toEqual([SESSION_COOKIE, CSRF_COOKIE, FLOW_COOKIE, PENDING_COOKIE, 'NEXT_LOCALE']);
  });
});
