import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { entityFor, entityFromEnv, isPublishable, type LegalEntityDraft } from './entity';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const { AccountDeletion, ChildSafety, PrivacyPolicy } = await import('./documents');

const COMPLETE: LegalEntityDraft = {
  legalName: 'Viagem Boa Ltda',
  postalAddress: 'Rua das Flores 10, 01000-000 São Paulo, Brazil',
  privacyEmail: 'privacy@travelbuddy.test',
  supportEmail: 'support@travelbuddy.test',
  childSafetyContact: { role: 'Trust & Safety lead', email: 'safety@travelbuddy.test' },
  transferMechanism: 'standard contractual clauses approved by the European Commission',
  privacyUpdated: '2027-01-15',
};

/** The demo and local builds: no owner details in the environment. */
const EMPTY = entityFromEnv({});

describe('legal documents: publishing', () => {
  it('publishes nothing while the owner details are empty', () => {
    expect(isPublishable('privacy', EMPTY)).toBe(false);
    expect(isPublishable('account-deletion', EMPTY)).toBe(false);
    expect(isPublishable('child-safety', EMPTY)).toBe(false);
  });

  it('publishes each document once the details it prints are filled in', () => {
    expect(isPublishable('account-deletion', { ...EMPTY, supportEmail: 'support@travelbuddy.test' })).toBe(true);
    expect(isPublishable('privacy', { ...EMPTY, supportEmail: 'support@travelbuddy.test' })).toBe(false);
    expect(entityFor('privacy', COMPLETE)).toBe(COMPLETE);
    expect(isPublishable('child-safety', COMPLETE)).toBe(true);
  });

  it('publishes the three pages when the site sets the owner details', () => {
    const site = { LEGAL_NAME: 'Ana Souza', LEGAL_ADDRESS: 'Rua das Flores 10, São Paulo, Brazil', LEGAL_CONTACT_EMAIL: ' ana@travelbuddy.test ' };
    const entity = entityFromEnv(site);
    expect(isPublishable('privacy', entity)).toBe(true);
    expect(isPublishable('account-deletion', entity)).toBe(true);
    expect(isPublishable('child-safety', entity)).toBe(true);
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

  it('names the child safety point of contact', () => {
    const { container } = render(<ChildSafety entity={entity} />);
    expect(container.textContent).toContain('Trust & Safety lead');
    expect(container.querySelectorAll('a[href="mailto:safety@travelbuddy.test"]')).toHaveLength(2);
    expect(container.textContent).not.toMatch(/\[|OWNER/);
  });
});
