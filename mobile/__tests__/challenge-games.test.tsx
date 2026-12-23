// req: CHAL-005, CHAL-008, CHAL-010, CHAL-017
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import type { Challenge, ChallengeSubmission } from '@/features/challenges/api';
import {
  blankQuestion,
  buildContent,
  draftContent,
  type DraftQuestion,
} from '@/features/challenges/ContentEditor';
import { i18n } from '@/i18n';

import ChallengeScreen from '../app/challenges/[id]';
import ChallengesScreen from '../app/challenges/index';
import NewChallenge from '../app/challenges/new';
import Review from '../app/challenges/review';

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

const notFound = () =>
  new ApiProblem({ type: 'x', title: 'Problem', status: 404, code: 'not_found' }, 'r');

const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});

function group(permissions: string[]) {
  return {
    id: 'g1',
    name: 'Lisbon crew',
    owner: person('u1', 'Owner'),
    status: 'active',
    premium_features_active: true,
    my_membership: { role: 'member', status: 'active', permissions, restricted_until: null },
    version: 1,
  };
}

function game(overrides: Partial<Challenge> = {}): Challenge {
  return {
    id: 'c1',
    group_id: 'g1',
    kind: 'trivia',
    title: 'Which river?',
    description: 'Lisbon sits on the mouth of which river?',
    content: {
      questions: [{ prompt: 'Which river?', options: ['Douro', 'Tagus', 'Mondego'] }],
      items: [],
      pass_mark: 1,
    },
    media: null,
    solving_mode: 'individual',
    validation_method: 'exact',
    max_attempts: 3,
    attempt_cooldown_seconds: 0,
    winner_policy: 'first_correct',
    max_winners: 1,
    prize_description: null,
    rewards: [],
    participation_rules: null,
    starts_at: '2026-11-10T10:00:00Z',
    ends_at: '2026-11-11T10:00:00Z',
    status: 'active',
    published_at: '2026-11-10T09:00:00Z',
    results_published_at: null,
    rules_version: 1,
    hints: [],
    my_participation: null,
    ...overrides,
  };
}

const HUNT: Partial<Challenge> = {
  kind: 'scavenger_hunt',
  title: 'Alfama hunt',
  description: 'Find and photograph each of these in Alfama.',
  validation_method: 'admin_review',
  content: {
    questions: [],
    items: [
      { title: 'A blue azulejo', hint: 'Look at the doorways' },
      { title: 'A tram stop', hint: null },
    ],
    pass_mark: null,
  },
};

function entry(overrides: Partial<ChallengeSubmission> = {}): ChallengeSubmission {
  return {
    id: 's1',
    challenge_id: 'c1',
    submitted_by: person('u3', 'Caio'),
    team_id: null,
    attempt_no: 1,
    answer_text: '',
    media: [],
    score: null,
    evaluation_status: 'pending',
    evaluator: null,
    submitted_at: '2026-11-10T10:00:00Z',
    evaluated_at: null,
    ...overrides,
  };
}

function serve(routes: Record<string, unknown>) {
  mockApi.get.mockImplementation((path: string) =>
    path in routes ? Promise.resolve(routes[path]) : Promise.reject(notFound()),
  );
}

const verdict = (status: string) => ({
  submission_id: 's9',
  attempt_no: 1,
  evaluation_status: status,
  attempts_remaining: 2,
  next_attempt_at: null,
  is_provisional_winner: status === 'correct',
});

let buttons: AlertButton[] = [];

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
  await i18n.changeLanguage('en');
});

afterEach(() => jest.restoreAllMocks());

describe('game content', () => {
  const question = (correct: number | null): DraftQuestion => ({
    prompt: 'Which river?',
    options: ['Douro', 'Tagus'],
    correct,
  });

  it('starts each kind with the questions or items it needs', () => {
    expect(draftContent('trivia').questions).toHaveLength(1);
    expect(draftContent('quiz').questions).toHaveLength(2);
    expect(draftContent('scavenger_hunt').items).toHaveLength(2);
    expect(draftContent('riddle')).toEqual({ questions: [], items: [], passMark: '' });
  });

  it('reopens a draft without the right options, which stay hidden', () => {
    const reopened = draftContent('quiz', {
      questions: [{ prompt: 'Which river?', options: ['Douro', 'Tagus'] }],
      items: [],
      pass_mark: 1,
    });
    expect(reopened.questions[0]).toEqual({
      prompt: 'Which river?',
      options: ['Douro', 'Tagus'],
      correct: null,
    });
    expect(reopened.passMark).toBe('1');
  });

  it('builds content only once the game is complete', () => {
    expect(buildContent('trivia', [question(null)], [], '')).toBeNull(); // no right answer
    expect(buildContent('trivia', [question(1)], [], '')).toEqual({
      questions: [{ prompt: 'Which river?', options: ['Douro', 'Tagus'], correct_option: 1 }],
    });
    expect(buildContent('quiz', [question(1)], [], '')).toBeNull(); // a quiz has 2+
    expect(buildContent('quiz', [question(1), question(0)], [], '')).toMatchObject({
      pass_mark: 2, // all of them by default
    });
    expect(buildContent('quiz', [question(1), question(0)], [], '3')).toBeNull();
    const twin = { ...question(0), options: ['Tagus', ' tagus'] };
    expect(buildContent('trivia', [twin], [], '')).toBeNull(); // options must differ
    expect(buildContent('trivia', [blankQuestion()], [], '')).toBeNull();
    expect(
      buildContent(
        'scavenger_hunt',
        [],
        [
          { title: 'A tram stop', hint: '' },
          { title: 'Azulejo', hint: ' doorways ' },
        ],
        '',
      ),
    ).toEqual({ items: [{ title: 'A tram stop' }, { title: 'Azulejo', hint: 'doorways' }] });
    expect(buildContent('scavenger_hunt', [], [{ title: 'Only one', hint: '' }], '')).toBeNull();
    expect(buildContent('photo', [], [], '')).toEqual({});
  });
});

describe('creating each kind of game', () => {
  beforeEach(() => {
    mockParams = { groupId: 'g1' };
    mockApi.post.mockResolvedValue({ id: 'c9' });
  });

  async function basics(intro: string) {
    await fireEvent.changeText(screen.getByTestId('new-challenge-title'), 'Lisbon game');
    await fireEvent.changeText(screen.getByTestId('new-challenge-riddle'), intro);
  }

  it('offers the five games', async () => {
    await renderUi(<NewChallenge />);
    for (const kind of ['riddle', 'trivia', 'quiz', 'photo', 'scavenger_hunt']) {
      expect(screen.getByTestId(`new-challenge-kind-${kind}`)).toBeTruthy();
    }
    await fireEvent.press(screen.getByTestId('new-challenge-kind-photo'));
    expect(screen.getByTestId('new-challenge-kind-help')).toHaveTextContent(/one photo/);
    expect(screen.queryByTestId('new-challenge-answers')).toBeNull();
    expect(screen.queryByTestId('new-challenge-method-exact')).toBeNull();
  });

  it('sends a quiz with the right options and a pass mark', async () => {
    await renderUi(<NewChallenge />);
    await fireEvent.press(screen.getByTestId('new-challenge-kind-quiz'));
    await basics('Two questions about the city.');
    const fill = async (index: number, prompt: string, options: string[], right: number) => {
      await fireEvent.changeText(screen.getByTestId(`question-${index}-prompt`), prompt);
      for (const [at, option] of options.entries()) {
        await fireEvent.changeText(screen.getByTestId(`question-${index}-option-${at}`), option);
      }
      await fireEvent.press(screen.getByTestId(`question-${index}-right-${right}`));
    };
    await fill(0, 'Which river?', ['Douro', 'Tagus'], 1);
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled(); // question 2 is empty
    await fireEvent.press(screen.getByTestId('question-1-add-option'));
    await fill(1, 'Which tram is famous?', ['12', '15', '28'], 2);
    await fireEvent.changeText(screen.getByTestId('question-pass-mark'), '1');
    await fireEvent.press(screen.getByTestId('new-challenge-policy-first_n_correct'));
    await fireEvent.changeText(screen.getByTestId('new-challenge-max-winners'), '3');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    const [path, options] = mockApi.post.mock.calls[0];
    expect(path).toBe('/v1/groups/g1/challenges');
    expect(options.body).toMatchObject({
      kind: 'quiz',
      validation_method: 'exact',
      winner_policy: 'first_n_correct',
      max_winners: 3,
      content: {
        questions: [
          { prompt: 'Which river?', options: ['Douro', 'Tagus'], correct_option: 1 },
          { prompt: 'Which tram is famous?', options: ['12', '15', '28'], correct_option: 2 },
        ],
        pass_mark: 1,
      },
    });
    expect(options.body).not.toHaveProperty('accepted_answers');
  });

  it('sends a scavenger hunt judged by people', async () => {
    await renderUi(<NewChallenge />);
    await fireEvent.press(screen.getByTestId('new-challenge-kind-scavenger_hunt'));
    await basics('Find and photograph each of these.');
    await fireEvent.changeText(screen.getByTestId('item-0-title'), 'A blue azulejo');
    await fireEvent.changeText(screen.getByTestId('item-0-hint'), 'Look at the doorways');
    await fireEvent.changeText(screen.getByTestId('item-1-title'), 'A tram stop');
    await fireEvent.press(screen.getByTestId('item-add'));
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled(); // item 3 is empty
    await fireEvent.press(screen.getByTestId('item-2-remove'));
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    expect(mockApi.post.mock.calls[0][1].body).toMatchObject({
      kind: 'scavenger_hunt',
      validation_method: 'admin_review',
      content: {
        items: [
          { title: 'A blue azulejo', hint: 'Look at the doorways' },
          { title: 'A tram stop' },
        ],
      },
    });
  });

  it('keeps a reopened quiz as it is unless its questions change', async () => {
    mockParams = { groupId: 'g1', edit: 'c1' };
    serve({
      '/v1/challenges/c1/manage': {
        ...game({
          kind: 'quiz',
          status: 'draft',
          winner_policy: 'admin_selects',
          max_winners: 2,
          content: {
            questions: [
              { prompt: 'Which river?', options: ['Douro', 'Tagus'] },
              { prompt: 'Which tram?', options: ['12', '28'] },
            ],
            items: [],
            pass_mark: 2,
          },
        }),
        all_hints: [],
        reward_details: [],
        answer_count: 1,
        participant_count: 0,
        pending_review_count: 0,
        version: 4,
      },
    });
    mockApi.patch.mockResolvedValue({ id: 'c1' });
    await renderUi(<NewChallenge />);
    expect(await screen.findByDisplayValue('Which tram?')).toBeTruthy();
    expect(screen.getByText(/tick the right answer of each one again/)).toBeTruthy();
    // The winner rule is kept, not reset (it used to fall back to the first correct).
    expect(screen.getByTestId('new-challenge-policy-admin_selects')).toBeSelected();
    await fireEvent.changeText(screen.getByTestId('new-challenge-title'), 'Lisbon quiz');
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
    const [, options] = mockApi.patch.mock.calls[0];
    expect(options.ifMatchVersion).toBe(4);
    expect(options.body.title).toBe('Lisbon quiz');
    expect(options.body).not.toHaveProperty('content');
    expect(options.body).not.toHaveProperty('validation_method');

    // Editing a question needs every right option ticked again.
    await fireEvent.changeText(screen.getByTestId('question-1-prompt'), 'Which famous tram?');
    expect(screen.getByTestId('new-challenge-save')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('question-0-right-1'));
    await fireEvent.press(screen.getByTestId('question-1-right-1'));
    await fireEvent.press(screen.getByTestId('new-challenge-save'));
    await waitFor(() => expect(mockApi.patch).toHaveBeenCalledTimes(2));
    expect(mockApi.patch.mock.calls[1][1].body.content).toEqual({
      questions: [
        { prompt: 'Which river?', options: ['Douro', 'Tagus'], correct_option: 1 },
        { prompt: 'Which famous tram?', options: ['12', '28'], correct_option: 1 },
      ],
      pass_mark: 2,
    });
  });
});

describe('playing', () => {
  beforeEach(() => {
    mockParams = { id: 'c1' };
  });

  it('answers trivia by picking an option', async () => {
    serve({
      '/v1/challenges/c1': game(),
      '/v1/groups/g1': group([]),
      '/v1/challenges/c1/submissions': { data: [], page: { next_cursor: null } },
    });
    mockApi.post.mockResolvedValueOnce(verdict('correct'));
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-kind')).toHaveTextContent('Trivia');
    expect(screen.queryByTestId('challenge-answer')).toBeNull(); // no typing
    expect(screen.getByTestId('challenge-submit')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('choice-0-1'));
    await fireEvent.press(screen.getByTestId('challenge-submit'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/challenges/c1/submissions', {
        idempotencyKey: 'key-1',
        body: { choices: [1] },
      }),
    );
    expect(await screen.findByTestId('challenge-outcome')).toHaveTextContent(/Correct!/);
  });

  it('shows a quiz pass mark and needs an answer to every question', async () => {
    serve({
      '/v1/challenges/c1': game({
        kind: 'quiz',
        content: {
          questions: [
            { prompt: 'Which river?', options: ['Douro', 'Tagus'] },
            { prompt: 'Which tram?', options: ['12', '28'] },
          ],
          items: [],
          pass_mark: 1,
        },
      }),
      '/v1/groups/g1': group([]),
    });
    mockApi.post.mockResolvedValueOnce(verdict('incorrect'));
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-kind')).toHaveTextContent(
      'Quiz · win with 1 of 2 right',
    );
    await fireEvent.press(screen.getByTestId('choice-0-0'));
    expect(screen.getByTestId('challenge-submit')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('choice-1-1'));
    await fireEvent.press(screen.getByTestId('challenge-submit'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    expect(mockApi.post.mock.calls[0][1].body).toEqual({ choices: [0, 1] });
  });

  it('sends a photo of each scavenger hunt item, uploaded as challenge media', async () => {
    serve({ '/v1/challenges/c1': game(HUNT), '/v1/groups/g1': group([]) });
    mockPickPhotos
      .mockResolvedValueOnce([{ uri: 'file:///azulejo.jpg', mimeType: 'image/jpeg' }])
      .mockResolvedValueOnce([{ uri: 'file:///tram.jpg', mimeType: 'image/jpeg' }]);
    mockUploadPhoto.mockResolvedValueOnce('m1').mockResolvedValueOnce('m2');
    mockApi.post.mockResolvedValueOnce(verdict('pending'));
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByText('A blue azulejo')).toBeTruthy();
    expect(screen.getByText('Look at the doorways')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('photo-slot-0-pick'));
    await waitFor(() => expect(mockUploadPhoto).toHaveBeenCalledTimes(1));
    expect(mockUploadPhoto.mock.calls[0]?.[2]).toBe('challenge');
    expect(screen.getByTestId('challenge-submit')).toBeDisabled(); // one item still missing
    await fireEvent.press(screen.getByTestId('photo-slot-1-pick'));
    await waitFor(() => expect(screen.getByTestId('challenge-submit')).toBeEnabled());
    await fireEvent.changeText(screen.getByTestId('challenge-answer'), ' Found them all ');
    await fireEvent.press(screen.getByTestId('challenge-submit'));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    expect(mockApi.post.mock.calls[0][1].body).toEqual({
      media_ids: ['m1', 'm2'],
      answer: 'Found them all',
    });
    expect(await screen.findByTestId('challenge-outcome')).toHaveTextContent(
      'Entry received. The judges will look at your photos.',
    );
  });

  it('knows from the server that I solved it, and shows how each entry was judged', async () => {
    serve({
      '/v1/challenges/c1': game({
        kind: 'riddle',
        content: null,
        my_participation: {
          attempts_used: 2,
          attempts_remaining: 1,
          next_attempt_at: null,
          team_id: null,
          is_captain: false,
          status: 'active',
        },
      }),
      '/v1/groups/g1': group([]),
      '/v1/challenges/c1/submissions': {
        data: [
          entry({
            id: 's1',
            attempt_no: 1,
            answer_text: 'Jerónimos',
            evaluation_status: 'incorrect',
          }),
          entry({
            id: 's2',
            attempt_no: 2,
            answer_text: 'Belém Tower',
            evaluation_status: 'correct',
          }),
        ],
        page: { next_cursor: null },
      },
    });
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-solved')).toBeTruthy();
    expect(screen.queryByTestId('challenge-answer')).toBeNull();
    expect(screen.getByTestId('challenge-entry-s2')).toHaveTextContent(
      'Attempt 2: Correct · Belém Tower',
    );
    expect(screen.getByTestId('challenge-entry-s1')).toHaveTextContent(
      'Attempt 1: Incorrect · Jerónimos',
    );
    expect(mockApi.get).toHaveBeenCalledWith('/v1/challenges/c1/submissions', {
      query: { scope: 'mine', limit: 50 },
    });
  });

  it('hides the answer box once my attempts are used up', async () => {
    serve({
      '/v1/challenges/c1': game({
        my_participation: {
          attempts_used: 3,
          attempts_remaining: 0,
          next_attempt_at: null,
          team_id: null,
          is_captain: false,
          status: 'active',
        },
      }),
      '/v1/groups/g1': group([]),
    });
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-no-attempts')).toHaveTextContent(
      "You've used all your attempts.",
    );
    expect(screen.queryByTestId('challenge-submit')).toBeNull();
  });
});

it('disputes my latest judged entry, so an upheld dispute can reopen it', async () => {
  mockParams = { id: 'c1' };
  serve({
    '/v1/challenges/c1': game({
      kind: 'riddle',
      content: null,
      status: 'judging',
      my_participation: {
        attempts_used: 2,
        attempts_remaining: 1,
        next_attempt_at: null,
        team_id: null,
        is_captain: false,
        status: 'active',
      },
    }),
    '/v1/groups/g1': group([]),
    '/v1/challenges/c1/submissions': {
      data: [
        entry({ id: 's1', attempt_no: 1, evaluation_status: 'incorrect' }),
        entry({ id: 's2', attempt_no: 2, evaluation_status: 'incorrect' }),
      ],
      page: { next_cursor: null },
    },
  });
  mockApi.post.mockResolvedValueOnce({ id: 'd1' });
  await renderUi(<ChallengeScreen />);
  expect(await screen.findByTestId('challenge-entry-s2')).toBeTruthy();
  await fireEvent.changeText(
    screen.getByTestId('challenge-dispute-reason'),
    'My answer was right but marked wrong.',
  );
  await fireEvent.press(screen.getByTestId('challenge-dispute-send'));
  await waitFor(() =>
    expect(mockApi.post).toHaveBeenCalledWith('/v1/challenges/c1/disputes', {
      body: { reason: 'My answer was right but marked wrong.', submission_id: 's2' },
    }),
  );
});

it('tells organizers why an old draft cannot be published', async () => {
  mockParams = { id: 'c1' };
  serve({
    '/v1/challenges/c1': game({ status: 'draft' }),
    '/v1/challenges/c1/manage': { ...game({ status: 'draft' }), version: 2 },
    '/v1/groups/g1': group(['challenges.manage', 'challenges.judge']),
  });
  mockApi.post.mockRejectedValueOnce(
    new ApiProblem(
      {
        type: 'x',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'validation_failed',
        errors: [
          { field: '/ends_at', code: 'invalid', message: 'The challenge would already be over.' },
        ],
      },
      'r',
    ),
  );
  await renderUi(<ChallengeScreen />);
  await fireEvent.press(await screen.findByTestId('challenge-publish'));
  expect(
    await screen.findByText("This draft's end has passed. Edit it to set new dates, then publish."),
  ).toBeTruthy();
});

describe('organizers running a game', () => {
  const organizer = group(['challenges.manage', 'challenges.judge']);

  it('extends a live game by a day with the version read', async () => {
    mockParams = { id: 'c1' };
    serve({
      '/v1/challenges/c1': game(),
      '/v1/challenges/c1/manage': { ...game(), version: 5 },
      '/v1/groups/g1': organizer,
    });
    mockApi.patch.mockResolvedValueOnce({ id: 'c1' });
    await renderUi(<ChallengeScreen />);
    await fireEvent.press(await screen.findByTestId('challenge-extend'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/challenges/c1', {
        body: { ends_at: '2026-11-12T10:00:00.000Z' },
        ifMatchVersion: 5,
      }),
    );
  });

  it('can still cancel while judging', async () => {
    mockParams = { id: 'c1' };
    serve({ '/v1/challenges/c1': game({ status: 'judging' }), '/v1/groups/g1': organizer });
    await renderUi(<ChallengeScreen />);
    expect(await screen.findByTestId('challenge-cancel')).toBeTruthy();
    expect(screen.queryByTestId('challenge-extend')).toBeNull();
  });

  it('edits a scheduled game', async () => {
    mockParams = { id: 'c1' };
    serve({ '/v1/challenges/c1': game({ status: 'scheduled' }), '/v1/groups/g1': organizer });
    await renderUi(<ChallengeScreen />);
    await fireEvent.press(await screen.findByTestId('challenge-edit-scheduled'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/challenges/new',
      params: { groupId: 'g1', edit: 'c1' },
    });
  });
});

it('shows each game with its kind on the group list', async () => {
  mockParams = { groupId: 'g1' };
  serve({
    '/v1/groups/g1': group([]),
    '/v1/groups/g1/challenges': {
      data: [game(), game({ ...HUNT, id: 'c2' })],
      page: { next_cursor: null },
    },
  });
  await renderUi(<ChallengesScreen />);
  expect(await screen.findByTestId('challenge-c1')).toHaveTextContent(/Trivia · SoloLive/);
  expect(screen.getByTestId('challenge-c2')).toHaveTextContent(/Scavenger hunt · SoloLive/);
});

describe('judging photo games', () => {
  beforeEach(() => {
    mockParams = { id: 'c1' };
  });

  function serveReview(submissions: ChallengeSubmission[]) {
    mockApi.get.mockImplementation((path: string, options?: { query?: Record<string, string> }) => {
      if (path === '/v1/challenges/c1/submissions') {
        return Promise.resolve({
          data: options?.query?.evaluation_status === 'pending' ? submissions : [],
          page: { next_cursor: null },
        });
      }
      if (path === '/v1/challenges/c1') return Promise.resolve(game(HUNT));
      return Promise.resolve({
        challenge_id: 'c1',
        status: 'judging',
        published: false,
        results_published_at: null,
        participant_count: 2,
        winners: [
          {
            id: 'w1',
            rank: 1,
            user: person('u2', 'Ana'),
            team: null,
            status: 'provisional',
            determined_by: 'admin',
            determined_at: '2026-11-10T10:00:00Z',
          },
        ],
      });
    });
  }

  it('shows the photos of an entry to judge', async () => {
    serveReview([
      entry({
        id: 's9',
        answer_text: 'Found them all',
        media: [
          { id: 'm1', kind: 'image', status: 'ready', url: 'https://cdn.test/m1.webp' },
          { id: 'm2', kind: 'image', status: 'ready', url: 'https://cdn.test/m2.webp' },
        ],
      }),
    ]);
    await renderUi(<Review />);
    expect(await screen.findByTestId('review-photo-s9-0')).toBeTruthy();
    expect(screen.getByTestId('review-photo-s9-1')).toBeTruthy();
    expect(screen.getByText('Found them all')).toBeTruthy();
  });

  it('asks before revoking a win, which cannot be undone', async () => {
    serveReview([]);
    mockApi.post.mockResolvedValue({});
    await renderUi(<Review />);
    await fireEvent.press(await screen.findByTestId('review-revoke-w1'));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Revoke this win?',
      "They lose the place and any reward. This can't be undone.",
      expect.any(Array),
    );
    expect(mockApi.post).not.toHaveBeenCalled();
    await act(async () => {
      buttons.find((button) => button.style === 'destructive')?.onPress?.();
    });
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/challenges/c1/winners/w1/revoke'),
    );
  });
});
