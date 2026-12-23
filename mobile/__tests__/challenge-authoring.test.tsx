// req: CHAL-002, CHAL-006, CHAL-012, CHAL-016, SAFE-002
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Challenge, ChallengeDispute } from '@/features/challenges/api';
import { i18n } from '@/i18n';

import ChallengeScreen from '../app/challenges/[id]';
import Disputes from '../app/challenges/disputes';
import NewChallenge from '../app/challenges/new';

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
const mockPickPhotos = jest.fn();
const mockUploadPhoto = jest.fn();

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('@/features/media/upload', () => ({
  UnsupportedPhotoError: class extends Error {},
  pickPhotos: (...args: unknown[]) => mockPickPhotos(...args),
  uploadPhoto: (...args: unknown[]) => mockUploadPhoto(...args),
}));
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => unknown } }) =>
      options?.headerRight ? options.headerRight() : null,
  },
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

const problem = (code: string, status = 409) =>
  new ApiProblem({ type: 'x', title: 'Problem', status, code }, 'r');
const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});
const page = <T,>(data: T[]) => ({ data, page: { next_cursor: null, has_more: false } });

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
} as unknown as Me;

function group(permissions: string[]) {
  return {
    id: 'g1',
    name: 'Lisbon crew',
    description: null,
    cover: null,
    primary_destination: { id: 'd1', name: 'Lisbon' },
    start_date: null,
    end_date: null,
    member_capacity: 10,
    member_count: 4,
    owner: person('u1', 'Owner'),
    status: 'active',
    conversation_id: 'conv-group',
    premium_features_active: true,
    my_membership: { role: 'member', status: 'active', permissions, restricted_until: null },
    version: 1,
  };
}

function challenge(overrides: Partial<Challenge> = {}): Challenge {
  return {
    id: 'c1',
    group_id: 'g1',
    kind: 'riddle',
    title: 'Where is the tower?',
    description: 'I guard the river mouth and saw the caravels leave.',
    content: null,
    media: null,
    solving_mode: 'individual',
    validation_method: 'exact',
    max_attempts: 3,
    attempt_cooldown_seconds: 30,
    winner_policy: 'first_correct',
    max_winners: 1,
    prize_description: null,
    rewards: [],
    participation_rules: null,
    starts_at: '2026-11-10T10:00:00Z',
    ends_at: '2026-11-11T10:00:00Z',
    status: 'judging',
    published_at: '2026-11-10T09:00:00Z',
    results_published_at: null,
    rules_version: 1,
    hints: [],
    my_participation: null,
    ...overrides,
  };
}

function serve(routes: Record<string, unknown>) {
  mockApi.get.mockImplementation((path: string) =>
    path in routes ? Promise.resolve(routes[path]) : Promise.reject(problem('not_found', 404)),
  );
}

let buttons: AlertButton[] = [];
const labels = () => buttons.map((button) => button.text);
const press = (label: string) =>
  act(async () => {
    buttons.find((button) => button.text === label)?.onPress?.();
  });

beforeEach(async () => {
  for (const fn of [
    mockApi.get,
    mockApi.post,
    mockApi.patch,
    mockRouter.push,
    mockRouter.replace,
    mockPickPhotos,
    mockUploadPhoto,
  ]) {
    fn.mockReset();
  }
  buttons = [];
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, given) => {
    buttons = given ?? [];
  });
  mockParams = {};
  useSessionStore.getState().setSignedIn(me);
  await i18n.changeLanguage('en');
});

afterEach(() => jest.restoreAllMocks());

async function fillBasics() {
  await fireEvent.changeText(screen.getByTestId('new-challenge-title'), 'Where is the tower?');
  await fireEvent.changeText(
    screen.getByTestId('new-challenge-riddle'),
    'I guard the river mouth and saw the caravels leave.',
  );
}

describe('creating a challenge (CHAL-002, CHAL-006)', () => {
  it('sends the picture, judging method, hints, prize and rules', async () => {
    mockParams = { groupId: 'g1' };
    mockPickPhotos.mockResolvedValue([
      { uri: 'file:///tower.jpg', width: 1200, height: 800, mimeType: 'image/jpeg' },
    ]);
    mockUploadPhoto.mockResolvedValue('media-7');
    mockApi.post.mockResolvedValueOnce({ id: 'c9' });
    await renderUi(<NewChallenge />);
    await fillBasics();
    await fireEvent.press(screen.getByTestId('new-challenge-picture'));
    expect(await screen.findByTestId('new-challenge-picture-preview')).toBeTruthy();
    expect(mockUploadPhoto.mock.calls[0]?.[2]).toBe('challenge');
    await fireEvent.press(screen.getByTestId('new-challenge-method-ai_assisted'));
    expect(screen.getByTestId('new-challenge-method-help')).toHaveTextContent(/AI judge/);
    await fireEvent.changeText(screen.getByTestId('new-challenge-answers'), 'Belém Tower');
    expect(screen.getByTestId('new-challenge-add-hint')).toBeDisabled(); // fill the first one
    await fireEvent.changeText(screen.getByTestId('new-challenge-hint-0'), 'Think Manueline.');
    await fireEvent.press(screen.getByTestId('new-challenge-add-hint'));
    await fireEvent.changeText(screen.getByTestId('new-challenge-hint-1'), 'By the river.');
    await fireEvent.changeText(screen.getByTestId('new-challenge-prize'), 'A pastel de nata');
    await fireEvent.changeText(screen.getByTestId('new-challenge-rules'), 'One account each.');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    const [, options] = mockApi.post.mock.calls[0];
    expect(options.body).toMatchObject({
      media_id: 'media-7',
      validation_method: 'ai_assisted',
      accepted_answers: ['Belém Tower'],
      hints: [{ body: 'Think Manueline.' }, { body: 'By the river.' }],
      prize_description: 'A pastel de nata',
      participation_rules: 'One account each.',
      rewards: [],
    });
  });

  it('lets judges decide every answer without accepted answers', async () => {
    mockParams = { groupId: 'g1' };
    mockApi.post.mockResolvedValueOnce({ id: 'c9' });
    await renderUi(<NewChallenge />);
    await fillBasics();
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled(); // exact needs answers
    await fireEvent.press(screen.getByTestId('new-challenge-method-admin_review'));
    expect(screen.getByText('Accepted answers (optional)')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    const [, options] = mockApi.post.mock.calls[0];
    expect(options.body.validation_method).toBe('admin_review');
    expect(options.body).not.toHaveProperty('accepted_answers');
  });
});

describe('rewards beyond badges (CHAL-012)', () => {
  it('needs eligibility rules for a discount code and sends who delivers it', async () => {
    mockParams = { groupId: 'g1' };
    mockApi.post.mockResolvedValueOnce({ id: 'c9' });
    await renderUi(<NewChallenge />);
    await fillBasics();
    await fireEvent.changeText(screen.getByTestId('new-challenge-answers'), 'Belém');
    await fireEvent.press(screen.getByTestId('new-challenge-reward-discount_code'));
    expect(screen.getByTestId('new-challenge-reviewed')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('new-challenge-badge'), '10% off a tram tour');
    await fireEvent.changeText(
      screen.getByTestId('new-challenge-reward-description'),
      'Any tour this summer',
    );
    await fireEvent.changeText(screen.getByTestId('new-challenge-reward-quantity'), '3');
    await fireEvent.changeText(screen.getByTestId('new-challenge-reward-sponsor'), 'Tram 28 Co.');
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled();
    await fireEvent.changeText(
      screen.getByTestId('new-challenge-reward-eligibility'),
      'Adults only; valid in Lisbon until September.',
    );
    await fireEvent.changeText(
      screen.getByTestId('new-challenge-reward-terms'),
      'https://tram28.example/terms',
    );
    await fireEvent.press(screen.getByTestId('new-challenge-deliverer-sponsor'));
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    const [, options] = mockApi.post.mock.calls[0];
    expect(options.body.rewards).toEqual([
      {
        reward_type: 'discount_code',
        title: '10% off a tram tour',
        description: 'Any tour this summer',
        quantity: 3,
        sponsor_name: 'Tram 28 Co.',
        eligibility_rules: 'Adults only; valid in Lisbon until September.',
        terms_url: 'https://tram28.example/terms',
        fulfillment_owner: 'sponsor',
      },
    ]);
  });

  it('sends an achievement without a badge key', async () => {
    mockParams = { groupId: 'g1' };
    mockApi.post.mockResolvedValueOnce({ id: 'c9' });
    await renderUi(<NewChallenge />);
    await fillBasics();
    await fireEvent.changeText(screen.getByTestId('new-challenge-answers'), 'Belém');
    await fireEvent.press(screen.getByTestId('new-challenge-reward-achievement'));
    expect(screen.queryByTestId('new-challenge-reviewed')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('new-challenge-badge'), 'River sleuth');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    const [, options] = mockApi.post.mock.calls[0];
    expect(options.body.rewards).toEqual([
      {
        reward_type: 'achievement',
        title: 'River sleuth',
        quantity: 1,
        fulfillment_owner: 'platform',
      },
    ]);
  });

  it('edits the prize and rules of a draft', async () => {
    mockParams = { groupId: 'g1', edit: 'c1' };
    serve({
      '/v1/challenges/c1/manage': {
        ...challenge({ status: 'draft', prize_description: 'Bragging rights' }),
        answer_count: 1,
        participant_count: 0,
        pending_review_count: 0,
        version: 3,
      },
    });
    mockApi.patch.mockResolvedValue({ id: 'c1' });
    await renderUi(<NewChallenge />);
    await waitFor(() =>
      expect(screen.getByTestId('new-challenge-prize')).toHaveProp('value', 'Bragging rights'),
    );
    await fireEvent.changeText(screen.getByTestId('new-challenge-prize'), '');
    await fireEvent.changeText(screen.getByTestId('new-challenge-rules'), 'Phones away at dinner.');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
    const [path, options] = mockApi.patch.mock.calls[0];
    expect(path).toBe('/v1/challenges/c1');
    expect(options.ifMatchVersion).toBe(3);
    expect(options.body).toMatchObject({
      prize_description: null,
      participation_rules: 'Phones away at dinner.',
    });
    expect(options.body).not.toHaveProperty('media_id');
  });
});

describe('editing a draft (CHAL-002, CHAL-006, CHAL-012)', () => {
  const draft = (overrides: Record<string, unknown> = {}) => ({
    ...challenge({ status: 'draft', validation_method: 'admin_review' }),
    all_hints: [
      { id: 'h2', sort_order: 2, body: 'Look west.', release_at: null },
      { id: 'h1', sort_order: 1, body: 'Think Manueline.', release_at: null },
    ],
    reward_details: [
      {
        id: 'rw1',
        challenge_id: 'c1',
        reward_type: 'badge',
        title: 'Tower Sleuth',
        description: null,
        badge: { id: 'b1', key: 'tower-sleuth', name: 'Tower Sleuth' },
        sponsor_name: null,
        quantity: 1,
        eligibility_rules: null,
        terms_url: null,
        fulfillment_owner: 'platform',
        requires_platform_review: false,
        review_status: 'not_required',
      },
    ],
    answer_count: 0,
    participant_count: 0,
    pending_review_count: 0,
    version: 2,
    ...overrides,
  });

  it('prefills and sends changed judging, hints and rewards', async () => {
    mockParams = { groupId: 'g1', edit: 'c1' };
    serve({ '/v1/challenges/c1/manage': draft() });
    mockApi.patch.mockResolvedValue({ id: 'c1' });
    await renderUi(<NewChallenge />);
    await waitFor(() =>
      expect(screen.getByTestId('new-challenge-hint-0')).toHaveProp('value', 'Think Manueline.'),
    );
    expect(screen.getByTestId('new-challenge-hint-1')).toHaveProp('value', 'Look west.');
    expect(screen.getByTestId('new-challenge-badge')).toHaveProp('value', 'Tower Sleuth');
    expect(screen.getByTestId('new-challenge-method-admin_review')).toBeSelected();
    // Exact judging needs answers, and this draft has none yet.
    await fireEvent.press(screen.getByTestId('new-challenge-method-exact'));
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('new-challenge-answers'), 'Belém Tower');
    await fireEvent.changeText(screen.getByTestId('new-challenge-hint-1'), 'Look at the river.');
    await fireEvent.press(screen.getByTestId('new-challenge-reward-achievement'));
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
    const [, options] = mockApi.patch.mock.calls[0];
    expect(options.ifMatchVersion).toBe(2);
    expect(options.body).toMatchObject({
      validation_method: 'exact',
      accepted_answers: ['Belém Tower'],
      hints: [{ body: 'Think Manueline.' }, { body: 'Look at the river.' }],
      rewards: [
        {
          reward_type: 'achievement',
          title: 'Tower Sleuth',
          quantity: 1,
          fulfillment_owner: 'platform',
        },
      ],
    });
  });

  it('keeps an unchanged reward and leaves several rewards alone', async () => {
    mockParams = { groupId: 'g1', edit: 'c1' };
    const details = draft().reward_details;
    serve({
      '/v1/challenges/c1/manage': draft({
        reward_details: [...details, { ...details[0], id: 'rw2', title: 'Runner-up' }],
      }),
    });
    mockApi.patch.mockResolvedValue({ id: 'c1' });
    await renderUi(<NewChallenge />);
    expect(await screen.findByTestId('new-challenge-rewards-kept')).toBeTruthy();
    expect(screen.queryByTestId('new-challenge-badge')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('new-challenge-title'), 'Which tower?');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
    const [, options] = mockApi.patch.mock.calls[0];
    expect(options.body.title).toBe('Which tower?');
    for (const field of ['rewards', 'hints', 'validation_method']) {
      expect(options.body).not.toHaveProperty(field);
    }
  });
});

describe('disputes (CHAL-016)', () => {
  const dispute = (overrides: Partial<ChallengeDispute> = {}): ChallengeDispute => ({
    id: 'd1',
    challenge_id: 'c1',
    raised_by: person('u1', 'Ana'),
    submission_id: null,
    reason: 'My answer "Torre de Belém" should count.',
    status: 'open',
    resolution_note: null,
    created_at: '2026-11-11T11:00:00Z',
    resolved_at: null,
    ...overrides,
  });

  it('lists disputes and resolves one with a note', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1/disputes': page([
        dispute(),
        dispute({ id: 'd2', raised_by: person('u9', 'Me') }),
        dispute({
          id: 'd3',
          status: 'rejected',
          resolution_note: 'The answer was the bridge.',
        }),
      ]),
    });
    mockApi.post.mockResolvedValue(
      dispute({ status: 'upheld', resolution_note: 'Agreed, it counts.' }),
    );
    await renderUi(<Disputes />);
    expect(await screen.findByTestId('dispute-d1')).toHaveTextContent(/Ana.*Open/);
    expect(screen.getByTestId('dispute-note-d3')).toHaveTextContent(
      'Decision: The answer was the bridge.',
    );
    // My own dispute waits for another judge.
    expect(screen.getByTestId('dispute-d2')).toHaveTextContent(/another judge decides it/);
    expect(screen.queryByTestId('dispute-uphold-d2')).toBeNull();
    expect(screen.getByTestId('dispute-uphold-d1')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('dispute-note-input-d1'), 'Agreed, it counts.');
    await fireEvent.press(screen.getByTestId('dispute-uphold-d1'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/challenges/c1/disputes/d1/resolve', {
        body: { status: 'upheld', resolution_note: 'Agreed, it counts.' },
      }),
    );
    expect(await screen.findByTestId('dispute-note-d1')).toHaveTextContent(
      'Decision: Agreed, it counts.',
    );
  });

  it('explains a dispute another judge already decided', async () => {
    mockParams = { id: 'c1' };
    serve({ '/v1/challenges/c1/disputes': page([dispute()]) });
    mockApi.post.mockRejectedValue(problem('conflict'));
    await renderUi(<Disputes />);
    await fireEvent.changeText(await screen.findByTestId('dispute-note-input-d1'), 'No.');
    await fireEvent.press(screen.getByTestId('dispute-reject-d1'));
    expect(await screen.findByTestId('disputes-error')).toHaveTextContent(
      'Another judge already decided this dispute.',
    );
  });

  it('opens from the challenge for judges', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1': challenge(),
      '/v1/groups/g1': group(['challenges.judge']),
      '/v1/challenges/c1/results': {
        challenge_id: 'c1',
        status: 'judging',
        published: false,
        results_published_at: null,
        participant_count: 2,
        winners: [],
      },
    });
    await renderUi(<ChallengeScreen />);
    await fireEvent.press(await screen.findByTestId('challenge-disputes'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/challenges/disputes',
      params: { id: 'c1' },
    });
  });
});

describe('reporting a challenge (SAFE-002)', () => {
  it('lets members report it from the menu', async () => {
    mockParams = { id: 'c1' };
    serve({ '/v1/challenges/c1': challenge({ status: 'active' }), '/v1/groups/g1': group([]) });
    await renderUi(<ChallengeScreen />);
    await fireEvent.press(await screen.findByTestId('challenge-more'));
    expect(labels()).toEqual(['Report challenge', 'Cancel']);
    await press('Report challenge');
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/report',
      params: { type: 'challenge', target: 'c1', name: 'Where is the tower?' },
    });
  });

  it('shows organizers no report button', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1': challenge({ status: 'active' }),
      '/v1/groups/g1': group(['challenges.manage']),
    });
    await renderUi(<ChallengeScreen />);
    await screen.findByTestId('challenge-cancel');
    expect(screen.queryByTestId('challenge-more')).toBeNull();
  });
});
