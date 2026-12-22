import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';

import type { AdminGuide, ContentTier, GuideSection } from '../../api/content';
import { ApiError } from '../../api/http';
import { useSession } from '../../auth/session';
import { Button, Card, ErrorNotice, Field, Loading } from '../../components/ui';
import { useI18n } from '../../i18n/I18n';
import { Lifecycle } from './Lifecycle';
import { ProductField, SectionPlaces } from './pickers';
import { ContentStatusBadge, ProblemList, TierField, fromLocalInput, toLocalInput } from './shared';

export function GuideEditPage() {
  const { id = '' } = useParams();
  const { t, language } = useI18n();
  const { api } = useSession();
  const queryClient = useQueryClient();
  const guide = useQuery({ queryKey: ['content', 'guide', id], queryFn: () => api.content.guide(id) });
  const changed = (item: AdminGuide | null) => {
    if (item) queryClient.setQueryData(['content', 'guide', item.id], item);
    void queryClient.invalidateQueries({ queryKey: ['content', 'guides'] });
  };

  if (guide.isPending) return <Loading />;
  if (guide.isError) return <ErrorNotice error={guide.error} onRetry={() => void guide.refetch()} />;
  const g = guide.data;
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/content">{t('content.backToList')}</Link>
          <h1>{g.title}</h1>
          <div className="row">
            <ContentStatusBadge status={g.status} />
            <span className="muted">
              {t('content.versionOf', { version: g.version, locale: language(g.locale) })}
            </span>
            <span className="mono muted">{g.slug}</span>
          </div>
        </div>
        <Lifecycle<AdminGuide>
          status={g.status}
          listPath="/content"
          detailPath={(next) => `/content/guides/${next}`}
          publish={() => api.content.publishGuide(g.id)}
          unpublish={() => api.content.unpublishGuide(g.id)}
          newVersion={() => api.content.newGuideVersion(g.id)}
          discard={() => api.content.deleteGuide(g.id)}
          onChanged={changed}
        />
      </div>
      {g.status !== 'draft' && <div className="notice">{t('content.readOnly')}</div>}
      <GuideForm key={`${g.id}-${g.updated_at}`} guide={g} onSaved={changed} />
    </>
  );
}

let sectionCounter = 0;
function newSectionId(existing: GuideSection[]): string {
  const taken = new Set(existing.map((s) => s.id));
  for (;;) {
    sectionCounter += 1;
    const id = `section-${existing.length + sectionCounter}`;
    if (!taken.has(id)) return id;
  }
}

function GuideForm({ guide, onSaved }: { guide: AdminGuide; onSaved: (guide: AdminGuide) => void }) {
  const { t } = useI18n();
  const { api } = useSession();
  const editable = guide.status === 'draft';
  const [title, setTitle] = useState(guide.title);
  const [summary, setSummary] = useState(guide.summary);
  const [tier, setTier] = useState<ContentTier>(guide.tier);
  const [productId, setProductId] = useState(guide.product_id ?? '');
  const [license, setLicense] = useState(guide.content_license);
  const [attribution, setAttribution] = useState(guide.attribution ?? '');
  const [expires, setExpires] = useState(toLocalInput(guide.rights_expire_at));
  const [sections, setSections] = useState<GuideSection[]>(guide.sections);
  const save = useMutation({
    mutationFn: () =>
      api.content.updateGuide(guide.id, {
        title: title.trim(),
        summary,
        tier,
        product_id: productId.trim() || null,
        content_license: license.trim(),
        attribution: attribution.trim() || null,
        rights_expire_at: fromLocalInput(expires),
        sections: sections.map(cleanSection),
      }),
    onSuccess: onSaved,
  });
  const valid = title.trim().length > 0 && license.trim().length > 0 && sections.every((s) => s.heading.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && editable) save.mutate();
  };
  const setSection = (index: number, next: GuideSection) =>
    setSections((all) => all.map((s, i) => (i === index ? next : s)));
  const move = (index: number, by: number) =>
    setSections((all) => {
      const target = index + by;
      if (target < 0 || target >= all.length) return all;
      const copy = [...all];
      [copy[index], copy[target]] = [copy[target]!, copy[index]!];
      return copy;
    });

  return (
    <form className="stack" onSubmit={submit}>
      <Card title={t('content.details')}>
        <fieldset disabled={!editable} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <Field label={t('content.titleField')}>
            {(props) => (
              <input {...props} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            )}
          </Field>
          <Field label={t('content.summary')} hint={t('content.summaryHint')}>
            {(props) => (
              <textarea
                {...props}
                rows={3}
                value={summary}
                maxLength={1000}
                onChange={(e) => setSummary(e.target.value)}
              />
            )}
          </Field>
          <div className="grid">
            <TierField value={tier} onChange={setTier} />
            <ProductField value={productId} onChange={setProductId} />
            <Field label={t('content.license')} hint={t('content.licenseHint')}>
              {(props) => (
                <input {...props} value={license} maxLength={200} onChange={(e) => setLicense(e.target.value)} />
              )}
            </Field>
            <Field label={t('content.attribution')}>
              {(props) => (
                <input
                  {...props}
                  value={attribution}
                  maxLength={300}
                  onChange={(e) => setAttribution(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('content.rightsExpire')} hint={t('content.rightsExpireHint')}>
              {(props) => (
                <input {...props} type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
              )}
            </Field>
          </div>
        </fieldset>
      </Card>

      <Card
        title={t('content.sections')}
        actions={
          editable ? (
            <>
              <Button
                small
                onClick={() =>
                  setSections((all) => [...all, { id: newSectionId(all), kind: 'prose', heading: '', body_markdown: '' }])
                }
              >
                {t('content.addProse')}
              </Button>
              <Button
                small
                onClick={() =>
                  setSections((all) => [
                    ...all,
                    {
                      id: newSectionId(all),
                      kind: 'faq',
                      heading: '',
                      body_markdown: '',
                      faq_items: [{ question: '', answer_markdown: '' }],
                    },
                  ])
                }
              >
                {t('content.addFaq')}
              </Button>
            </>
          ) : undefined
        }
      >
        {sections.length === 0 && <p className="muted">{t('content.noSections')}</p>}
        {sections.map((section, index) => (
          <SectionEditor
            key={section.id}
            destinationId={guide.destination_id}
            index={index}
            section={section}
            editable={editable}
            onChange={(next) => setSection(index, next)}
            onMove={(by) => move(index, by)}
            onRemove={() => setSections((all) => all.filter((_, i) => i !== index))}
            last={index === sections.length - 1}
          />
        ))}
      </Card>

      {save.isError &&
        (save.error instanceof ApiError && save.error.problemErrors.length > 0 ? (
          <ProblemList error={save.error} />
        ) : (
          <ErrorNotice error={save.error} />
        ))}
      {save.isSuccess && (
        <div className="notice success" role="status">
          {t('common.saved')}
        </div>
      )}
      {editable && (
        <div className="row">
          <Button type="submit" variant="primary" disabled={!valid || save.isPending}>
            {t('content.saveDraft')}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Drops what the section kind doesn't use, so the API's section check passes. */
function cleanSection(section: GuideSection): GuideSection {
  const base = {
    id: section.id,
    kind: section.kind ?? 'prose',
    heading: section.heading.trim(),
    body_markdown: section.body_markdown ?? '',
    place_ids: section.place_ids ?? [],
  };
  if (base.kind === 'faq') {
    return {
      ...base,
      faq_items: (section.faq_items ?? []).filter((item) => item.question.trim() || item.answer_markdown.trim()),
    };
  }
  return base;
}

function SectionEditor({
  destinationId,
  index,
  section,
  editable,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  destinationId: string;
  index: number;
  section: GuideSection;
  editable: boolean;
  last: boolean;
  onChange: (section: GuideSection) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const faq = section.kind === 'faq';
  const items = section.faq_items ?? [];
  const setItem = (i: number, changes: Partial<{ question: string; answer_markdown: string }>) =>
    onChange({ ...section, faq_items: items.map((item, j) => (j === i ? { ...item, ...changes } : item)) });
  return (
    <fieldset
      className="stack card"
      disabled={!editable}
      aria-label={t('content.sectionNumber', { number: index + 1 })}
    >
      <div className="row spread">
        <strong>
          {t('content.sectionNumber', { number: index + 1 })} ·{' '}
          {faq ? t('content.kindFaq') : t('content.kindProse')}
        </strong>
        {editable && (
          <div className="row">
            <Button small variant="quiet" disabled={index === 0} onClick={() => onMove(-1)}>
              {t('content.moveUp')}
            </Button>
            <Button small variant="quiet" disabled={last} onClick={() => onMove(1)}>
              {t('content.moveDown')}
            </Button>
            <Button small variant="danger" onClick={onRemove}>
              {t('content.remove')}
            </Button>
          </div>
        )}
      </div>
      <Field label={t('content.heading')}>
        {(props) => (
          <input
            {...props}
            value={section.heading}
            maxLength={200}
            onChange={(e) => onChange({ ...section, heading: e.target.value })}
          />
        )}
      </Field>
      <Field label={faq ? t('content.faqIntro') : t('content.body')} hint={t('content.markdownHint')}>
        {(props) => (
          <textarea
            {...props}
            rows={faq ? 2 : 8}
            value={section.body_markdown ?? ''}
            maxLength={20000}
            onChange={(e) => onChange({ ...section, body_markdown: e.target.value })}
          />
        )}
      </Field>
      <SectionPlaces
        destinationId={destinationId}
        placeIds={section.place_ids ?? []}
        editable={editable}
        onChange={(placeIds) => onChange({ ...section, place_ids: placeIds })}
      />
      {faq && (
        <div className="stack">
          {items.map((item, i) => (
            <div key={i} className="stack">
              <Field label={t('content.question', { number: i + 1 })}>
                {(props) => (
                  <input
                    {...props}
                    value={item.question}
                    maxLength={300}
                    onChange={(e) => setItem(i, { question: e.target.value })}
                  />
                )}
              </Field>
              <Field label={t('content.answer')}>
                {(props) => (
                  <textarea
                    {...props}
                    rows={3}
                    value={item.answer_markdown}
                    maxLength={4000}
                    onChange={(e) => setItem(i, { answer_markdown: e.target.value })}
                  />
                )}
              </Field>
              {editable && items.length > 1 && (
                <Button
                  small
                  variant="quiet"
                  onClick={() => onChange({ ...section, faq_items: items.filter((_, j) => j !== i) })}
                >
                  {t('content.removeQuestion')}
                </Button>
              )}
            </div>
          ))}
          {editable && items.length < 30 && (
            <Button
              small
              onClick={() => onChange({ ...section, faq_items: [...items, { question: '', answer_markdown: '' }] })}
            >
              {t('content.addQuestion')}
            </Button>
          )}
        </div>
      )}
    </fieldset>
  );
}
