// req: PROV-011, PROV-012
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type {
  Inquiry,
  ProviderProfile,
  ProviderReview,
  ProviderRole,
} from '@/features/providers/api';
import { i18n } from '@/i18n';

import RequestDetail from '../app/provider-requests/[id]';
import Provider from '../app/providers/[id]';
import BlockedTravelers from '../app/providers/blocked/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));

async function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

const rio = {
  id: 'd-rio',
  kind: 'city',
  slug: 'rio-de-janeiro',
  path: 'brazil/rio-de-janeiro',
  name: 'Rio de Janeiro',
  country_code: 'BR',
  country_name: 'Brazil',
};
const page = <T,>(data: T[]) => ({ data, page: { next_cursor: null, has_more: false } });
const bo = { id: 'u2', handle: 'bo', display_name: 'Bo', avatar: null };

function provider(role: ProviderRole | null): ProviderProfile {
  return {
    id: 'p1',
    slug: 'carioca-walks-abc123',
    kind: 'guide',
    status: 'approved',
    display_name: 'Carioca Walks',
    tagline: null,
    logo: null,
    cover: null,
    base_destination: rio as ProviderProfile['base_destination'],
    languages: ['en'],
    specialties: ['city_tours'],
    rating_average: 4.5,
    rating_count: 2,
    verified_at: null,
    response_time_seconds: null,
    about: null,
    years_experience: null,
    website_url: null,
    service_areas: [],
    published_offering_count: 0,
    membership: role ? { role, status: 'active' } : null,
  };
}

function review(id: string, reply: ProviderReview['reply'] = null): ProviderReview {
  return {
    id,
    provider_id: 'p1',
    rating: 4,
    body: 'Great walk, a bit rushed at the end.',
    author: bo,
    reply,
    created_at: '2026-11-16T10:00:00Z',
  };
}

function inquiry(overrides: Partial<Inquiry> = {}): Inquiry {
  return {
    id: 'r1',
    provider: provider(null),
    traveler: bo,
    offering: null,
    start_date: '2026-12-01',
    end_date: null,
    flexible_dates: false,
    party_size: 2,
    message: 'Could you show us Santa Teresa?',
    status: 'open',
    decline_reason: null,
    conversation_id: 'c-prov',
    first_response_at: null,
    viewer_side: 'provider',
    can_review: false,
    review_id: null,
    created_at: '2026-11-16T10:00:00Z',
    version: 1,
    ...overrides,
  };
}

let buttons: AlertButton[] = [];
const press = (label: string) =>
  act(async () => {
    buttons.find((button) => button.text === label)?.onPress?.();
  });

beforeEach(async () => {
  for (const fn of [mockApi.get, mockApi.post, mockApi.put, mockApi.delete, mockRouter.push]) {
    fn.mockReset();
  }
  buttons = [];
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, given) => {
    buttons = given ?? [];
  });
  useSessionStore.setState({ status: 'signed_in' });
  mockParams = {};
  await i18n.changeLanguage('en');
});

afterEach(() => jest.restoreAllMocks());

describe('public replies to reviews (PROV-011)', () => {
  function serveProfile(role: ProviderRole | null) {
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/providers/p1') return provider(role);
      if (path === '/v1/providers/p1/offerings') return page([]);
      if (path === '/v1/providers/p1/reviews') {
        return page([
          review('rv1'),
          review('rv2', { body: 'Thank you!', replied_at: '2026-11-17T10:00:00Z' }),
        ]);
      }
      throw new Error(`unexpected ${path}`);
    });
  }

  it('lets a manager reply once to a review', async () => {
    mockParams = { id: 'p1' };
    serveProfile('manager');
    mockApi.post.mockResolvedValue(
      review('rv1', { body: 'Thanks, Bo! Longer tours now.', replied_at: '2026-11-18T10:00:00Z' }),
    );
    await renderUi(<Provider />);
    expect(await screen.findByTestId('review-reply-rv2')).toHaveTextContent(/Thank you!/);
    expect(screen.queryByTestId('review-reply-open-rv2')).toBeNull(); // already answered
    await fireEvent.press(await screen.findByTestId('review-reply-open-rv1'));
    expect(screen.getByTestId('review-reply-send-rv1')).toBeDisabled();
    await fireEvent.changeText(
      screen.getByTestId('review-reply-input-rv1'),
      'Thanks, Bo! Longer tours now.',
    );
    await fireEvent.press(screen.getByTestId('review-reply-send-rv1'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/provider-reviews/rv1/reply', {
        body: { body: 'Thanks, Bo! Longer tours now.' },
      }),
    );
    expect(await screen.findByTestId('review-reply-rv1')).toHaveTextContent(
      /Thanks, Bo! Longer tours now\./,
    );
    expect(screen.queryByTestId('review-reply-input-rv1')).toBeNull();
  });

  it('explains when the team already replied', async () => {
    mockParams = { id: 'p1' };
    serveProfile('owner');
    mockApi.post.mockRejectedValue(
      new ApiProblem({ type: 'x', title: 'Conflict', status: 409, code: 'conflict' }, 'r'),
    );
    await renderUi(<Provider />);
    await fireEvent.press(await screen.findByTestId('review-reply-open-rv1'));
    await fireEvent.changeText(screen.getByTestId('review-reply-input-rv1'), 'Thanks!');
    await fireEvent.press(screen.getByTestId('review-reply-send-rv1'));
    expect(await screen.findByText('Your team already replied to this review.')).toBeTruthy();
  });

  it.each([['agent' as const], [null]])('offers no reply to %s', async (role) => {
    mockParams = { id: 'p1' };
    serveProfile(role);
    await renderUi(<Provider />);
    await screen.findByTestId('review-rv1');
    expect(screen.queryByTestId('review-reply-open-rv1')).toBeNull();
  });
});

describe('blocking a traveler (PROV-012)', () => {
  let blockedBy: Inquiry['blocked_by'] = null;
  function serveRequest(role: ProviderRole, by: Inquiry['blocked_by'] = null) {
    blockedBy = by;
    mockApi.get.mockImplementation(async (path: string) => {
      if (path === '/v1/provider-inquiries/r1') return inquiry({ blocked_by: blockedBy });
      if (path === '/v1/providers/p1') return provider(role);
      throw new Error(`unexpected ${path}`);
    });
    mockApi.put.mockImplementation(async () => {
      blockedBy = 'provider';
    });
    mockApi.delete.mockImplementation(async () => {
      blockedBy = null;
    });
  }

  it('blocks the traveler after confirming, then can unblock', async () => {
    mockParams = { id: 'r1' };
    serveRequest('owner');
    await renderUi(<RequestDetail />);
    await fireEvent.press(await screen.findByTestId('request-block'));
    expect(buttons.map((b) => b.text)).toEqual(['Cancel', 'Block traveler']);
    await press('Block traveler');
    await waitFor(() =>
      expect(mockApi.put).toHaveBeenCalledWith('/v1/providers/p1/blocked-travelers/u2'),
    );
    expect(await screen.findByTestId('request-blocked')).toHaveTextContent(
      "Bo can't send your team requests or messages.",
    );
    await fireEvent.press(screen.getByTestId('request-unblock'));
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/providers/p1/blocked-travelers/u2'),
    );
    expect(await screen.findByTestId('request-block')).toBeTruthy();
  });

  it('shows a traveler blocked earlier', async () => {
    mockParams = { id: 'r1' };
    serveRequest('manager', 'provider');
    await renderUi(<RequestDetail />);
    expect(await screen.findByTestId('request-unblock')).toBeTruthy();
    expect(screen.getByTestId('request-blocked')).toBeTruthy();
  });

  it('offers no unblock when the traveler made the block', async () => {
    mockParams = { id: 'r1' };
    serveRequest('owner', 'traveler');
    await renderUi(<RequestDetail />);
    expect(await screen.findByTestId('request-blocked-by-traveler')).toHaveTextContent(
      "Bo blocked your team, so you can't reach each other here. Only they can undo it.",
    );
    expect(screen.queryByTestId('request-unblock')).toBeNull();
    expect(screen.queryByTestId('request-block')).toBeNull();
  });

  it('offers agents no block', async () => {
    mockParams = { id: 'r1' };
    serveRequest('agent');
    await renderUi(<RequestDetail />);
    await screen.findByTestId('request-accept');
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/v1/providers/p1'));
    expect(screen.queryByTestId('request-block-section')).toBeNull();
  });
});

describe('blocked travelers (PROV-012)', () => {
  const blocked = (user: typeof bo, at: string) => ({ user, blocked_at: at });
  const cy = { id: 'u3', handle: 'cy', display_name: 'Cy', avatar: null };

  it('lists blocked travelers page by page and unblocks one', async () => {
    mockParams = { id: 'p1' };
    let remaining = [blocked(bo, '2026-12-20T10:00:00Z'), blocked(cy, '2026-12-01T10:00:00Z')];
    mockApi.get.mockImplementation(
      async (path: string, options?: { query?: { cursor?: string } }) => {
        if (path !== '/v1/providers/p1/blocked-travelers') throw new Error(`unexpected ${path}`);
        const second = options?.query?.cursor === 'next';
        return {
          data: second ? remaining.slice(1) : remaining.slice(0, 1),
          page: second
            ? { next_cursor: null, has_more: false }
            : { next_cursor: 'next', has_more: remaining.length > 1 },
        };
      },
    );
    mockApi.delete.mockImplementation(async () => {
      remaining = remaining.filter((row) => row.user.id !== 'u2');
    });
    await renderUi(<BlockedTravelers />);
    expect(await screen.findByTestId('blocked-u2')).toHaveTextContent(
      /Bo.*Blocked on Dec 20, 2026/,
    );
    expect(screen.queryByTestId('blocked-u3')).toBeNull();
    await fireEvent.press(screen.getByTestId('blocked-more'));
    expect(await screen.findByTestId('blocked-u3')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('blocked-unblock-u2'));
    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/v1/providers/p1/blocked-travelers/u2'),
    );
    await waitFor(() => expect(screen.queryByTestId('blocked-u2')).toBeNull());
    expect(screen.getByTestId('blocked-u3')).toBeTruthy();
  });

  it('says when nobody is blocked', async () => {
    mockParams = { id: 'p1' };
    mockApi.get.mockResolvedValue(page([]));
    await renderUi(<BlockedTravelers />);
    expect(await screen.findByTestId('blocked-empty')).toHaveTextContent(
      "You haven't blocked anyone.",
    );
  });
});
