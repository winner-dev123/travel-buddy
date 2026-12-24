import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@travelbuddy/api-client';
import { PlatformProvider } from '@/features/shell/platform-context';

// Translation keys are rendered as-is (with their values), so assertions check which message is chosen.
vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, values?: Record<string, string>) =>
    `${ns}.${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
  useLocale: () => 'en',
}));

const api = {
  posts: { translation: vi.fn() },
  me: { recordConsent: vi.fn(async () => ({})) },
};
vi.mock('@/lib/api-browser', () => ({ browserApi: () => api }));

const { TranslatableBody } = await import('./translatable-body');

const post = { id: '0193f1c2-0000-7000-8000-0000000000aa', body: 'Chegue cedo ao bondinho.', language: 'pt-BR' };

function renderBody(postTranslation = true, p = post) {
  return render(
    <PlatformProvider config={{ webPushKey: null, postTranslation, authProviders: [] }}>
      <TranslatableBody post={p} />
    </PlatformProvider>,
  );
}

beforeEach(() => {
  api.posts.translation.mockReset();
  api.me.recordConsent.mockClear();
});

describe('TranslatableBody (POST-010)', () => {
  it('offers nothing when the platform has translation off, or the post is already in my language', () => {
    renderBody(false);
    expect(screen.queryByRole('button', { name: 'post.translation.translate' })).toBeNull();
    renderBody(true, { ...post, language: 'en-GB' });
    expect(screen.queryByRole('button', { name: 'post.translation.translate' })).toBeNull();
  });

  it('shows a labelled machine translation and can go back to the original', async () => {
    api.posts.translation.mockResolvedValue({ text: 'Arrive early for the cable car.', provider_attribution: null });
    renderBody();
    fireEvent.click(screen.getByRole('button', { name: 'post.translation.translate' }));
    expect(await screen.findByText('Arrive early for the cable car.')).toBeTruthy();
    expect(api.posts.translation).toHaveBeenCalledWith(post.id, 'en');
    expect(screen.getByText(/post\.translation\.from .*Portuguese/)).toBeTruthy();
    expect(screen.getByText('Arrive early for the cable car.').getAttribute('lang')).toBe('en');
    fireEvent.click(screen.getByRole('button', { name: 'post.translation.showOriginal' }));
    expect(screen.getByText(post.body).getAttribute('lang')).toBe('pt-BR');
  });

  it('asks for consent first, records it, then translates', async () => {
    api.posts.translation
      .mockRejectedValueOnce(new ApiError({ type: 'about:blank', title: 'Consent required', status: 403, code: 'consent_required' }))
      .mockResolvedValueOnce({ text: 'Arrive early for the cable car.', provider_attribution: null });
    renderBody();
    fireEvent.click(screen.getByRole('button', { name: 'post.translation.translate' }));
    fireEvent.click(await screen.findByRole('button', { name: 'post.translation.allow' }));
    expect(await screen.findByText('Arrive early for the cable car.')).toBeTruthy();
    expect(api.me.recordConsent).toHaveBeenCalledWith({ consent_type: 'post_translation', version: '2026-11-01', granted: true, source: 'prompt' });
  });

  it('says so when the translation fails, and lets you try again', async () => {
    api.posts.translation.mockRejectedValueOnce(new ApiError({ type: 'about:blank', title: 'Unavailable', status: 503, code: 'service_unavailable' }));
    renderBody();
    fireEvent.click(screen.getByRole('button', { name: 'post.translation.translate' }));
    expect(await screen.findByText('post.translation.failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'post.translation.translate' })).toBeTruthy();
    expect(screen.getByText(post.body)).toBeTruthy();
  });
});
