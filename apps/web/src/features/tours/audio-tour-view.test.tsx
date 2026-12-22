import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@travelbuddy/api-client';

vi.mock('next-intl', () => ({ useTranslations: (ns: string) => (key: string) => `${ns}.${key}` }));
vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const api = { audioTours: { get: vi.fn() } };
vi.mock('@/lib/api-browser', () => ({ browserApi: () => api }));

const { AudioTourView } = await import('./audio-tour-view');

const renderView = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AudioTourView tourId="t1" />
    </QueryClientProvider>,
  );

const stop = (n: number, ready: boolean) => ({
  id: `s${n}`,
  sort_order: n,
  place: { id: `p${n}`, name: `Place ${n}` },
  title: `Stop ${n}`,
  audio: { id: `a${n}`, kind: 'audio', status: ready ? 'ready' : 'processing', url: ready ? `https://media.example/${n}.m4a` : null, url_expires_at: null },
  transcript: n === 1 ? 'Welcome.' : null,
  trigger_radius_m: 50,
  duration_s: 120,
});

describe('AudioTourView (GUIDE-005)', () => {
  it('lists stops in order with a player when the audio is ready', async () => {
    api.audioTours.get.mockResolvedValueOnce({
      id: 't1',
      destination: { id: 'd1', name: 'Lisbon', path: 'portugal/lisbon' },
      locale: 'en',
      title: 'Alfama at dusk',
      description: 'A walk.',
      tier: 'free',
      version: 1,
      total_duration_s: 240,
      stops: [stop(2, false), stop(1, true)],
      content_license: 'CC BY-SA 4.0',
    });
    const { container } = renderView();
    expect(await screen.findByRole('heading', { name: 'Alfama at dusk' })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Stop 1', 'Stop 2']);
    expect(container.querySelectorAll('audio')).toHaveLength(1);
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('https://media.example/1.m4a');
    expect(screen.getByText('tourPage.audioUnavailable')).toBeTruthy();
    expect(screen.getByText('Welcome.')).toBeTruthy();
  });

  it('points premium tours to membership instead of failing', async () => {
    api.audioTours.get.mockRejectedValueOnce(new ApiError({ type: 'about:blank', title: 'Premium', status: 403, code: 'entitlement_required' }));
    renderView();
    expect(await screen.findByText('tourPage.premiumTitle')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'tourPage.premiumCta' }).getAttribute('href')).toBe('/membership');
  });
});
