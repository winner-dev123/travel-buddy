// req: POST-001, POST-009, POST-011
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import { i18n } from '@/i18n';

import Compose from '../app/compose';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
const mockRouter = { push: jest.fn(), back: jest.fn() };
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));

const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};

const trip = {
  id: 't1',
  title: 'Four days in Lisbon',
  start_date: '2027-05-10',
  end_date: '2027-05-13',
  status: 'planning',
  origin: 'manual',
  destinations: [{ destination: lisbon }],
  days: [
    { id: 'day1', day_index: 0, date: '2027-05-10', items: [{ id: 'i1' }, { id: 'i2' }] },
    { id: 'day2', day_index: 1, date: '2027-05-11', items: [{ id: 'i3' }] },
  ],
  owner: { id: 'u9', handle: 'me', display_name: 'Me', avatar: null },
  visibility: 'private',
  group_id: null,
  collaborators: [],
  version: 3,
};

const me = {
  account: {
    id: 'u9',
    email: 'me@example.com',
    email_verified: true,
    status: 'active',
    primary_locale: 'en',
  },
  profile: { id: 'u9', handle: 'me', display_name: 'Me', bio: null, account_visibility: 'public' },
  preferences: { ui_locale: 'en', time_zone: 'UTC' },
  privacy: { discovery_enabled: false, search_engine_indexing: false },
  roles: [],
  onboarding_completed: true,
} as Me;

async function renderCompose() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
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
      <QueryClientProvider client={client}>
        <Compose />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

async function pickLisbon() {
  await fireEvent.press(screen.getByTestId('compose-destination'));
  await fireEvent.changeText(await screen.findByTestId('compose-destination-input'), 'lis');
  await fireEvent.press(await screen.findByTestId('compose-destination-lisbon-pt'));
}

const postBody = () =>
  (mockApi.post.mock.calls.find(([path]) => path === '/v1/posts')?.[1] ?? {}).body;

beforeEach(async () => {
  jest.clearAllMocks();
  mockParams = {};
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
  mockApi.get.mockImplementation(async (path: string) => {
    if (path === '/v1/destinations/suggest') {
      return {
        data: [{ type: 'destination', destination: lisbon }],
        page: { next_cursor: null, has_more: false },
      };
    }
    if (path === '/v1/trips/t1') return trip;
    throw new Error(`unexpected GET ${path}`);
  });
  mockApi.post.mockResolvedValue({ id: 'new' });
});

describe('reviews', () => {
  it('needs a place and a star rating, then sends the rating', async () => {
    await renderCompose();
    await fireEvent.press(screen.getByTestId('compose-kind-review'));
    await fireEvent.changeText(screen.getByTestId('compose-body'), 'Best custard tarts in town');
    expect(screen.getByText('Choose a rating from 1 to 5 stars.')).toBeTruthy();
    expect(screen.getByTestId('compose-publish')).toBeDisabled();

    await pickLisbon();
    expect(screen.getByTestId('compose-publish')).toBeDisabled(); // still no stars
    await fireEvent.press(screen.getByLabelText('4 stars'));
    expect(screen.getByTestId('compose-rating-4').props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByTestId('compose-publish')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('compose-publish'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(postBody()).toEqual({
      kind: 'review',
      body: 'Best custard tarts in town',
      visibility: 'public',
      location_precision: 'destination',
      destination_id: 'd-lisbon',
      rating: 4,
      language: 'en',
    });
  });

  it('sends no rating with another kind of story', async () => {
    await renderCompose();
    await fireEvent.press(screen.getByTestId('compose-kind-review'));
    await fireEvent.press(screen.getByTestId('compose-rating-5'));
    await fireEvent.press(screen.getByTestId('compose-kind-tip'));
    expect(screen.queryByTestId('compose-rating')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('compose-body'), 'Go early');
    await fireEvent.press(screen.getByTestId('compose-publish'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(postBody()).not.toHaveProperty('rating');
  });
});

describe('stories', () => {
  it('needs a photo, like a photo post', async () => {
    await renderCompose();
    await fireEvent.press(screen.getByTestId('compose-kind-story'));
    await fireEvent.changeText(screen.getByTestId('compose-body'), 'Sunset');
    expect(screen.getByText('Add at least one photo to a photo story.')).toBeTruthy();
    expect(screen.getByTestId('compose-publish')).toBeDisabled();
  });
});

describe('itinerary summaries from a trip', () => {
  it('opens with the trip, previews it and sends its id', async () => {
    mockParams = { kind: 'itinerary_summary', trip_id: 't1' };
    await renderCompose();
    expect(screen.getByTestId('compose-kind-itinerary_summary').props.accessibilityState).toEqual({
      selected: true,
    });
    const preview = await screen.findByTestId('compose-trip');
    expect(preview).toHaveTextContent(/Four days in Lisbon/);
    expect(preview).toHaveTextContent(/4 days/);
    expect(preview).toHaveTextContent(/3 planned stops/);

    await fireEvent.changeText(screen.getByTestId('compose-body'), 'Our long weekend');
    await fireEvent.press(screen.getByTestId('compose-publish'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(postBody()).toEqual({
      kind: 'itinerary_summary',
      body: 'Our long weekend',
      visibility: 'public',
      location_precision: 'none',
      trip_id: 't1',
      language: 'en',
    });
  });

  it('says so when the trip does not load', async () => {
    mockParams = { kind: 'itinerary_summary', trip_id: 't2' };
    await renderCompose();
    expect(await screen.findByTestId('compose-trip-error')).toBeTruthy();
  });

  it('offers no itinerary kind without a trip', async () => {
    mockParams = { kind: 'itinerary_summary' };
    await renderCompose();
    expect(screen.queryByTestId('compose-kind-itinerary_summary')).toBeNull();
    expect(screen.getByTestId('compose-kind-tip').props.accessibilityState).toEqual({
      selected: true,
    });
  });
});

describe('tags (POST-009)', () => {
  it('normalizes tags as the API does, removes them, and sends them', async () => {
    await renderCompose();
    await fireEvent.changeText(screen.getByTestId('compose-body'), 'Lunch at the market');
    await fireEvent.changeText(screen.getByTestId('compose-tags'), '#Street  Food');
    await fireEvent(screen.getByTestId('compose-tags'), 'submitEditing');
    // A comma finishes a tag; a repeated tag is kept once.
    await fireEvent.changeText(screen.getByTestId('compose-tags'), 'markets, street food,');
    await fireEvent.changeText(screen.getByTestId('compose-tags'), 'lisbon');
    await fireEvent.press(screen.getByTestId('compose-tags-add'));
    expect(screen.getByTestId('compose-tags-chip-street food')).toBeTruthy();
    expect(screen.getByTestId('compose-tags-chip-markets')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('compose-tags-chip-lisbon'));
    expect(screen.queryByTestId('compose-tags-chip-lisbon')).toBeNull();
    expect(screen.getByText('You can add 8 more tags. Separate tags with commas.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('compose-publish'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(postBody()).toMatchObject({ tags: ['street food', 'markets'] });
  });

  it('refuses a tag over 40 characters and stops at ten', async () => {
    await renderCompose();
    await fireEvent.changeText(screen.getByTestId('compose-tags'), 'x'.repeat(41));
    await fireEvent(screen.getByTestId('compose-tags'), 'submitEditing');
    expect(screen.getByTestId('compose-tags-problem')).toHaveTextContent(
      'A tag can have at most 40 characters.',
    );
    await fireEvent.changeText(
      screen.getByTestId('compose-tags'),
      Array.from({ length: 12 }, (_, i) => `tag${i}`).join(',') + ',',
    );
    expect(screen.queryByTestId('compose-tags-problem')).toBeNull();
    expect(screen.getByTestId('compose-tags-chip-tag9')).toBeTruthy();
    expect(screen.queryByTestId('compose-tags-chip-tag10')).toBeNull();
    expect(screen.getByText("You've added as many tags as a story can have.")).toBeTruthy();
    expect(screen.getByTestId('compose-tags')).not.toBeEnabled();
  });
});

describe("the story's language (POST-011)", () => {
  it("defaults to the app's language and sends the one chosen", async () => {
    await i18n.changeLanguage('pt-BR');
    await renderCompose();
    expect(screen.getByTestId('compose-language-pt-BR').props.accessibilityState).toEqual({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('compose-language-es'));
    await fireEvent.changeText(screen.getByTestId('compose-body'), 'Hola desde Lisboa');
    await fireEvent.press(screen.getByTestId('compose-publish'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(postBody()).toMatchObject({ language: 'es' });
  });
});

describe('spam rules (SAFE-005)', () => {
  it.each([
    ['duplicate_post', 409, 'You posted this already in the last 24 hours.'],
    [
      'link_limit_exceeded',
      422,
      'New accounts can include only 1 link per post for their first week.',
    ],
  ])('explains %s', async (code, status, message) => {
    mockApi.post.mockRejectedValueOnce(
      new ApiProblem({ type: 'x', title: 'No', status, code }, 'r'),
    );
    await renderCompose();
    await fireEvent.changeText(screen.getByTestId('compose-body'), 'See https://example.com');
    await fireEvent.press(screen.getByTestId('compose-publish'));
    expect(await screen.findByTestId('compose-error')).toHaveTextContent(message);
  });
});
