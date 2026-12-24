import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { LocaleCode } from '@travelbuddy/i18n';
import { Alert, Container } from '@travelbuddy/ui';
import { AccountDeletion, ChildSafety, PrivacyPolicy } from '@/features/legal/documents';
import { entityFor, FULL_TEXT_DOCS, isPublishable, type FullTextDoc, type LegalEntity } from '@/features/legal/entity';
import { publicPageMetadata } from '@/lib/seo';
import { env } from '@/server/env';

const DOCS = ['terms', 'privacy', 'cookies', 'community-guidelines', 'account-deletion', 'child-safety'] as const;
type Doc = (typeof DOCS)[number];
const KEY: Record<Doc, 'terms' | 'privacy' | 'cookies' | 'guidelines' | 'accountDeletion' | 'childSafety'> = {
  terms: 'terms',
  privacy: 'privacy',
  cookies: 'cookies',
  'community-guidelines': 'guidelines',
  'account-deletion': 'accountDeletion',
  'child-safety': 'childSafety',
};
/** Pages that exist only as full texts: unpublished (404) until the owner's details are filled in. */
const FULL_TEXT_ONLY: readonly Doc[] = ['account-deletion', 'child-safety'];

const FULL_TEXT: Record<FullTextDoc, (props: { entity: LegalEntity }) => React.ReactElement> = {
  privacy: PrivacyPolicy,
  'account-deletion': AccountDeletion,
  'child-safety': ChildSafety,
};

const isFullText = (doc: Doc): doc is FullTextDoc => (FULL_TEXT_DOCS as readonly string[]).includes(doc);
const published = (doc: Doc) => !FULL_TEXT_ONLY.includes(doc) || (isFullText(doc) && isPublishable(doc));

export const dynamicParams = false;

export function generateStaticParams() {
  return DOCS.filter(published).map((doc) => ({ doc }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: LocaleCode; doc: string }> }): Promise<Metadata> {
  const { locale, doc } = await params;
  if (!DOCS.includes(doc as Doc) || !published(doc as Doc)) return {};
  const t = await getTranslations({ locale, namespace: 'legal' });
  const key = KEY[doc as Doc];
  const final = isFullText(doc as Doc) && entityFor(doc as FullTextDoc) !== null;
  return {
    ...publicPageMetadata({ siteUrl: env().siteUrl, locale, path: `/legal/${doc}`, title: t(`${key}.title`), description: t(`${key}.summary`) }),
    // Draft summaries stay out of search results until legal review signs them off.
    robots: { index: final, follow: true },
  };
}

/**
 * Legal pages. Privacy, account deletion and child safety render their full texts once the owner's
 * details are filled in (features/legal/entity.ts). The others are placeholders: the binding texts
 * are owned by legal counsel and served by the platform CMS (backlog). They state the product
 * commitments already made in the architecture docs and are clearly marked as drafts.
 */
export default async function LegalPage({ params }: { params: Promise<{ locale: LocaleCode; doc: string }> }) {
  const { locale, doc } = await params;
  if (!DOCS.includes(doc as Doc) || !published(doc as Doc)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations('legal');
  const key = KEY[doc as Doc];
  const entity = isFullText(doc as Doc) ? entityFor(doc as FullTextDoc) : null;
  const FullText = entity ? FULL_TEXT[doc as FullTextDoc] : null;
  return (
    <Container className="max-w-3xl py-16">
      <h1 className="font-display text-headline font-semibold">{t(`${key}.title`)}</h1>
      {FullText && entity ? (
        <>
          {locale === 'en' ? null : (
            <Alert tone="info" className="mt-6">
              {t('englishOnly')}
            </Alert>
          )}
          <div lang="en" className="prose-travel mt-8">
            <FullText entity={entity} />
          </div>
        </>
      ) : (
        <>
          <Alert tone="warning" className="mt-6" title={t('draftTitle')}>
            {t('draftBody')}
          </Alert>
          <div className="prose-travel mt-8">
            <p>{t(`${key}.summary`)}</p>
          </div>
        </>
      )}
    </Container>
  );
}
