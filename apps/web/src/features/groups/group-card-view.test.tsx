import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@travelbuddy/api-client';
import type { GroupCard } from '@travelbuddy/domain-types';

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
  useFormatter: () => ({ dateTime: () => 'date', dateTimeRange: () => 'range' }),
}));
vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const api = { groups: { card: vi.fn(), requestToJoin: vi.fn(), cancelJoinRequest: vi.fn(async () => undefined) } };
vi.mock('@/lib/api-browser', () => ({ browserApi: () => api }));

const { GroupCardView } = await import('./group-card-view');

const group = {
  id: '0193f1c2-0000-7000-8000-0000000000g1',
  name: 'Lisbon food walkers',
  description: 'Pastéis every day.',
  cover: null,
  primary_destination: { id: 'd1', name: 'Lisbon', path: 'portugal/lisbon', kind: 'city' },
  start_date: '2027-03-01',
  end_date: '2027-03-07',
  visibility: 'public',
  join_policy: 'request_to_join',
  member_count: 3,
  member_capacity: 8,
  interests: ['food'],
  status: 'active',
  is_member: false,
  my_join_request: null,
} as unknown as GroupCard;

const renderView = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupCardView groupId={group.id} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  api.groups.card.mockReset();
  api.groups.requestToJoin.mockReset();
});

describe('GroupCardView (GRP-004, GRP-006)', () => {
  it('asks to join with an optional message', async () => {
    api.groups.card.mockResolvedValueOnce(group).mockResolvedValue({ ...group, my_join_request: { id: 'r1', status: 'pending', created_at: '' } });
    api.groups.requestToJoin.mockResolvedValue({});
    renderView();
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '  Hi! ' } });
    fireEvent.click(screen.getByRole('button', { name: 'groupPage.ask' }));
    expect(await screen.findByText('groupPage.pending')).toBeTruthy();
    expect(api.groups.requestToJoin).toHaveBeenCalledWith(group.id, 'Hi!', expect.any(String));
  });

  it.each([
    ['invite-only groups', { join_policy: 'invite_only' }, 'groupPage.inviteOnly'],
    ['full groups', { member_count: 8 }, 'groupPage.full'],
    ['members', { is_member: true }, 'groupPage.member'],
  ])('offers no join button to %s', async (_label, patch, message) => {
    api.groups.card.mockResolvedValue({ ...group, ...patch });
    renderView();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'groupPage.ask' })).toBeNull();
  });

  it('explains a full group when the request races the last seat', async () => {
    api.groups.card.mockResolvedValue(group);
    api.groups.requestToJoin.mockRejectedValue(new ApiError({ type: 'about:blank', title: 'Full', status: 409, code: 'group_capacity_reached' }));
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'groupPage.ask' }));
    expect(await screen.findByText('groupPage.full')).toBeTruthy();
  });

  it('says a hidden group is not available (404)', async () => {
    api.groups.card.mockRejectedValue(new ApiError({ type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' }));
    renderView();
    expect(await screen.findByText('groupPage.notFoundTitle')).toBeTruthy();
  });
});
