'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { isApiError } from '@travelbuddy/api-client';
import { usePlatform } from '@/features/shell/platform-context';
import { browserApi } from '@/lib/api-browser';

/** Version of the post-translation consent text (I18N-006); the same as the mobile app. */
export const TRANSLATION_CONSENT_VERSION = '2026-11-01';

const base = (tag: string) => tag.split('-')[0]!.toLowerCase();

function languageName(locale: string, tag: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export async function allowTranslations(source: 'prompt' | 'settings', granted = true): Promise<void> {
  await browserApi().me.recordConsent({ consent_type: 'post_translation', version: TRANSLATION_CONSENT_VERSION, granted, source });
}

type State = { kind: 'original' } | { kind: 'loading' } | { kind: 'translated'; text: string; attribution: string | null } | { kind: 'consent' } | { kind: 'failed' };

/**
 * A post's text with an optional machine translation (POST-010, I18N-006): offered when the post is
 * in another language and the platform has translation on; always labelled as machine-translated,
 * and the original is one click away. The original is never replaced on the server.
 */
export function TranslatableBody({ post }: { post: { id: string; body: string; language: string } }) {
  const t = useTranslations('post.translation');
  const locale = useLocale();
  const { postTranslation } = usePlatform();
  const [state, setState] = useState<State>({ kind: 'original' });
  const offer = postTranslation && post.body.trim().length > 0 && base(post.language) !== base(locale);

  async function translate() {
    setState({ kind: 'loading' });
    try {
      const result = await browserApi().posts.translation(post.id, locale);
      setState({ kind: 'translated', text: result.text, attribution: result.provider_attribution ?? null });
    } catch (error) {
      setState(isApiError(error) && error.code === 'consent_required' ? { kind: 'consent' } : { kind: 'failed' });
    }
  }

  async function allow() {
    try {
      await allowTranslations('prompt');
    } catch {
      setState({ kind: 'failed' });
      return;
    }
    await translate();
  }

  const translated = state.kind === 'translated';
  const link = 'rounded-sm text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className="flex flex-col gap-1.5">
      <p className="whitespace-pre-line text-[0.95rem] leading-relaxed" lang={translated ? locale : post.language}>
        {translated ? state.text : post.body}
      </p>
      {offer ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
          {translated ? (
            <>
              <span>
                {t('from', { language: languageName(locale, post.language) })}
                {state.attribution ? ` · ${state.attribution}` : null}
              </span>
              <button type="button" className={link} onClick={() => setState({ kind: 'original' })}>
                {t('showOriginal')}
              </button>
            </>
          ) : state.kind === 'consent' ? (
            <>
              <span>{t('consent')}</span>
              <button type="button" className={link} onClick={() => void allow()}>
                {t('allow')}
              </button>
            </>
          ) : state.kind === 'loading' ? (
            <span>{t('loading')}</span>
          ) : (
            <>
              {state.kind === 'failed' ? <span>{t('failed')}</span> : null}
              <button type="button" className={link} onClick={() => void translate()}>
                {t('translate')}
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
