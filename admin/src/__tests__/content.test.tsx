import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type {
  AdminChallengeReward,
  AdminDataRequest,
  AdminDestination,
  BillingPolicy,
  EditorialMedia,
  OpsSummary,
} from '../api/types';
import { ConsoleRoutes } from '../App';
import { Layout } from '../components/Layout';
import { fakeApi, page, renderConsole } from '../test/render';

const LISBON: AdminDestination = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  region_name: 'Lisbon',
  listed: true,
  cover: null,
  status: 'active',
  is_featured: false,
  cover_media_id: null,
  updated_at: '2026-12-01T10:00:00Z',
};

const PHOTO: EditorialMedia = {
  id: 'm-photo-1',
  status: 'ready',
  attribution: { text: 'Photo by Ana Souza', license: 'CC BY 4.0', url: 'https://example.com/photo' },
  rights_verified_at: null,
  ref: { id: 'm-photo-1', kind: 'image', status: 'ready', url: 'https://cdn.test/p.jpg', url_expires_at: null },
  created_at: '2026-12-10T10:00:00Z',
};

const REWARD: AdminChallengeReward = {
  id: 'r-1',
  challenge_id: 'c-1',
  reward_type: 'discount_code',
  title: '20% off surf lessons',
  description: null,
  badge: null,
  sponsor_name: 'Praia Surf School',
  quantity: 3,
  eligibility_rules: 'Adults living in Portugal.',
  terms_url: 'https://example.com/terms',
  fulfillment_owner: 'sponsor',
  requires_platform_review: true,
  review_status: 'pending',
  created_at: '2026-12-10T10:00:00Z',
  group_id: 'g-1',
  challenge_title: 'Best sunrise photo',
  challenge_status: 'draft',
  challenge_starts_at: '2027-01-05T08:00:00Z',
};

const POLICY: BillingPolicy = {
  quotas: [
    { key: 'ai.itinerary_generations', period: 'monthly', free: 3, premium: 100, default_free: 3, default_premium: 100 },
    { key: 'groups.owned', period: 'none', free: 3, premium: 50, default_free: 3, default_premium: 50 },
  ],
  group_admin_grace_days: 30,
  default_group_admin_grace_days: 30,
  version: 4,
  updated_at: null,
  updated_by: null,
};

const OPS: OpsSummary = {
  generated_at: '2026-12-22T12:00:00Z',
  moderation: {
    open_reports: 7,
    unassigned_reports: 2,
    oldest_open_age_seconds: 30 * 3600,
    open_by_priority: { '80': 2, '50': 5 },
    resolved_last_7d: 41,
    median_resolution_seconds_7d: 5400,
    p90_resolution_seconds_7d: 36_000,
    open_older_than_24h: 3,
    urgent_open: 2,
  },
  outbox: { unpublished_events: 0, oldest_unpublished_age_seconds: null },
  jobs: { queued_due: 1, running: 0, failed_last_24h: 0, dead_last_24h: 1, oldest_due_age_seconds: 12 },
};

function request(kind: AdminDataRequest['kind'], id: string): AdminDataRequest {
  return {
    id,
    user_id: 'u-1',
    kind,
    status: 'received',
    channel: 'email',
    details: null,
    requested_at: '2026-12-20T10:00:00Z',
    due_at: '2027-01-19T10:00:00Z',
    overdue: false,
    scheduled_for: null,
    completed_at: null,
    handled_by: null,
    resolution: null,
  };
}

describe('content and operations pages', () => {
  it('appear in the menu only for roles with the permission', () => {
    const { unmount } = renderConsole(
      <Layout>
        <p>content</p>
      </Layout>,
      { role: 'moderator' },
    );
    let nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Challenge rewards' })).toHaveAttribute('href', '/rewards');
    expect(within(nav).queryByRole('link', { name: 'Destinations' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Editorial images' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Plan limits' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Operations' })).toBeNull();
    unmount();

    renderConsole(
      <Layout>
        <p>content</p>
      </Layout>,
      { role: 'superadmin' },
    );
    nav = screen.getByRole('navigation', { name: 'Main' });
    for (const name of ['Destinations', 'Editorial images', 'Plan limits', 'Operations']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
  });

  it.each([
    ['moderator', '/destinations'],
    ['moderator', '/media'],
    ['admin', '/billing/policy'],
    ['moderator', '/ops'],
    ['support', '/rewards'],
  ] as const)('a %s cannot open %s', (role, route) => {
    renderConsole(<ConsoleRoutes />, { role, route });
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});

describe('destinations', () => {
  it('features and hides a destination', async () => {
    const api = fakeApi({
      destinations: vi.fn(async () => page([LISBON])),
      updateDestination: vi.fn(async () => LISBON),
    });
    renderConsole(<ConsoleRoutes />, { api, route: '/destinations' });
    const user = userEvent.setup();
    const row = (await screen.findByText('Lisbon', { selector: 'strong' })).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Feature' }));
    await waitFor(() => expect(api.updateDestination).toHaveBeenCalledWith('d-lisbon', { is_featured: true }));
    await user.click(within(row).getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(api.updateDestination).toHaveBeenCalledWith('d-lisbon', { status: 'hidden' }));
  });

  it('searches the whole catalog', async () => {
    const api = fakeApi({ destinations: vi.fn(async () => page([])) });
    renderConsole(<ConsoleRoutes />, { api, route: '/destinations' });
    const user = userEvent.setup();
    expect(await screen.findByText('No destinations match.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name or slug'), 'sintra');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(api.destinations).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'sintra' }), null));
  });

  it('sets a cover among verified editorial images', async () => {
    const verified = { ...PHOTO, rights_verified_at: '2026-12-11T10:00:00Z' };
    const api = fakeApi({
      destinations: vi.fn(async () => page([LISBON])),
      editorialMedia: vi.fn(async () => page([verified])),
      updateDestination: vi.fn(async () => LISBON),
    });
    renderConsole(<ConsoleRoutes />, { api, route: '/destinations' });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Cover…' }));
    const dialog = screen.getByRole('dialog', { name: 'Cover for Lisbon' });
    expect(api.editorialMedia).toHaveBeenCalledWith('verified', null);
    await user.click(await within(dialog).findByRole('radio', { name: 'Photo by Ana Souza' }));
    await user.click(within(dialog).getByRole('button', { name: 'Use this image' }));
    await waitFor(() =>
      expect(api.updateDestination).toHaveBeenCalledWith('d-lisbon', { cover_media_id: 'm-photo-1' }),
    );
  });

  it('flags a cover whose rights were revoked', async () => {
    const api = fakeApi({
      destinations: vi.fn(async () => page([{ ...LISBON, cover_media_id: 'm-gone', status: 'hidden' as const }])),
    });
    renderConsole(<ConsoleRoutes />, { api, route: '/destinations' });
    expect(await screen.findByText('Cover not shown (rights revoked)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show again' })).toBeInTheDocument();
  });
});

describe('editorial images', () => {
  it('verifies the rights with a corrected credit', async () => {
    const api = fakeApi({
      editorialMedia: vi.fn(async () => page([PHOTO])),
      setEditorialRights: vi.fn(async () => ({ ...PHOTO, rights_verified_at: '2026-12-22T10:00:00Z' })),
    });
    renderConsole(<ConsoleRoutes />, { api, route: '/media' });
    const user = userEvent.setup();
    await waitFor(() => expect(api.editorialMedia).toHaveBeenCalledWith('pending', null));
    await user.click(await screen.findByRole('button', { name: 'Verify rights' }));
    const dialog = screen.getByRole('dialog', { name: 'Verify the rights' });
    const credit = within(dialog).getByLabelText('Credit (author)');
    await user.clear(credit);
    await user.type(credit, 'Photo by Ana Souza / Unsplash');
    const source = within(dialog).getByLabelText('Source link (optional)');
    await user.clear(source);
    await user.type(source, 'ftp://nope');
    expect(within(dialog).getByRole('button', { name: 'Verify rights' })).toBeDisabled();
    await user.clear(source);
    await user.click(within(dialog).getByRole('button', { name: 'Verify rights' }));
    await waitFor(() =>
      expect(api.setEditorialRights).toHaveBeenCalledWith('m-photo-1', {
        verified: true,
        attribution: { text: 'Photo by Ana Souza / Unsplash', license: 'CC BY 4.0', url: null },
      }),
    );
  });

  it('revokes the rights', async () => {
    const api = fakeApi({
      editorialMedia: vi.fn(async () => page([PHOTO])),
      setEditorialRights: vi.fn(async () => ({ ...PHOTO, status: 'deleted' as const })),
    });
    renderConsole(<ConsoleRoutes />, { api, route: '/media?rights=all' });
    const user = userEvent.setup();
    await waitFor(() => expect(api.editorialMedia).toHaveBeenCalledWith('all', null));
    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    const dialog = screen.getByRole('dialog', { name: 'Revoke the rights' });
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(api.setEditorialRights).toHaveBeenCalledWith('m-photo-1', { verified: false }));
  });
});

describe('challenge rewards', () => {
  it('shows the terms and rejects with a note', async () => {
    const api = fakeApi({
      challengeRewards: vi.fn(async () => page([REWARD])),
      reviewChallengeReward: vi.fn(async () => ({ ...REWARD, review_status: 'rejected' as const })),
    });
    renderConsole(<ConsoleRoutes />, { api, role: 'moderator', route: '/rewards' });
    const user = userEvent.setup();
    await waitFor(() => expect(api.challengeRewards).toHaveBeenCalledWith('pending', null));
    expect(await screen.findByText('Sponsor: Praia Surf School')).toBeInTheDocument();
    expect(screen.getByText('Adults living in Portugal.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sponsor terms' })).toHaveAttribute('href', 'https://example.com/terms');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog', { name: 'Reject “20% off surf lessons”' });
    await user.type(within(dialog).getByLabelText('Note (optional)'), 'Terms page is missing');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(api.reviewChallengeReward).toHaveBeenCalledWith('r-1', {
        decision: 'rejected',
        note: 'Terms page is missing',
      }),
    );
  });

  it('approves without a note, and leaves published challenges alone', async () => {
    const published = { ...REWARD, id: 'r-2', title: 'Free coffee', challenge_status: 'active' };
    const api = fakeApi({
      challengeRewards: vi.fn(async () => page([REWARD, published])),
      reviewChallengeReward: vi.fn(async () => ({ ...REWARD, review_status: 'approved' as const })),
    });
    renderConsole(<ConsoleRoutes />, { api, role: 'moderator', route: '/rewards' });
    const user = userEvent.setup();
    const later = (await screen.findByText('Free coffee')).closest('tr')!;
    expect(within(later).queryByRole('button')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve “20% off surf lessons”' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.reviewChallengeReward).toHaveBeenCalledWith('r-1', { decision: 'approved' }));
  });
});

describe('plan limits', () => {
  it('saves only the values that differ from the defaults', async () => {
    const api = fakeApi({
      billingPolicy: vi.fn(async () => POLICY),
      updateBillingPolicy: vi.fn(async () => ({ ...POLICY, version: 5 })),
    });
    renderConsole(<ConsoleRoutes />, { api, role: 'superadmin', route: '/billing/policy' });
    const user = userEvent.setup();
    const free = await screen.findByLabelText('Free: AI itineraries');
    await user.clear(free);
    await user.type(free, '5');
    const grace = screen.getByLabelText('Days');
    await user.clear(grace);
    await user.type(grace, '120');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(grace);
    await user.type(grace, '14');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateBillingPolicy).toHaveBeenCalledWith({
        version: 4,
        quotas: { 'ai.itinerary_generations': { free: 5, premium: 100 } },
        group_admin_grace_days: 14,
      }),
    );
    expect(await screen.findByText('The limits are saved.')).toBeInTheDocument();
  });

  it('goes back to the defaults', async () => {
    const custom: BillingPolicy = {
      ...POLICY,
      quotas: [{ ...POLICY.quotas[0]!, free: 10 }, POLICY.quotas[1]!],
      group_admin_grace_days: 7,
    };
    const api = fakeApi({
      billingPolicy: vi.fn(async () => custom),
      updateBillingPolicy: vi.fn(async () => POLICY),
    });
    renderConsole(<ConsoleRoutes />, { api, role: 'superadmin', route: '/billing/policy' });
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Free: AI itineraries')).toHaveValue('10');
    await user.click(screen.getByRole('button', { name: 'Use the defaults' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateBillingPolicy).toHaveBeenCalledWith({ version: 4, quotas: {}, group_admin_grace_days: null }),
    );
  });
});

describe('operations', () => {
  it('shows moderation service levels and background processing', async () => {
    const api = fakeApi({ ops: vi.fn(async () => OPS) });
    renderConsole(<ConsoleRoutes />, { api, route: '/ops' });
    const moderation = await screen.findByRole('region', { name: 'Moderation' });
    expect(within(moderation).getByText('Urgent waiting')).toBeInTheDocument();
    expect(within(moderation).getByText('41')).toBeInTheDocument();
    expect(within(moderation).getByText('Behind')).toBeInTheDocument();
    const system = screen.getByRole('region', { name: 'Background processing' });
    expect(within(system).getByText('Check the logs')).toBeInTheDocument();
  });

  it('speaks Portuguese', async () => {
    const api = fakeApi({ ops: vi.fn(async () => OPS) });
    renderConsole(<ConsoleRoutes />, { api, route: '/ops', locale: 'pt-BR' });
    expect(await screen.findByRole('heading', { name: 'Operações' })).toBeInTheDocument();
    expect(await screen.findByText('Urgentes aguardando')).toBeInTheDocument();
  });
});

describe('privacy requests', () => {
  it('lets staff close corrections only, and filters by type', async () => {
    const api = fakeApi({
      dataRequests: vi.fn(async () => page([request('rectification', 'dr-1'), request('export', 'dr-2')])),
    });
    renderConsole(<ConsoleRoutes />, { api, route: '/privacy' });
    const user = userEvent.setup();
    const correction = (await screen.findByText('Correction', { selector: 'td' })).closest('tr')!;
    expect(within(correction).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    const copy = screen.getByText('Copy of their data', { selector: 'td' }).closest('tr')!;
    expect(within(copy).queryByRole('button', { name: 'Close' })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Type'), 'rectification');
    await waitFor(() =>
      expect(api.dataRequests).toHaveBeenLastCalledWith({ state: 'open', kind: 'rectification' }, null),
    );
  });
});
