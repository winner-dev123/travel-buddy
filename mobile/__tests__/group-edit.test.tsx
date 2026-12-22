// req: GRP-003, GRP-004, GRP-005, GRP-006, SAFE-002
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProblem } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import type { Me } from '@/auth/types';
import type { Group } from '@/features/groups/api';
import { i18n } from '@/i18n';

import GroupScreen from '../app/groups/[id]';
import EditGroup from '../app/groups/edit';
import InviteToGroup from '../app/groups/invite';
import NewGroup from '../app/groups/new';
import JoinRequests from '../app/groups/requests';
import Report from '../app/report';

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
  // The header's menu button is part of the screen.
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
  entitlements: { plan: 'premium', features: { 'groups.create': true } },
} as unknown as Me;

const lisbon = {
  id: 'd-lisbon',
  kind: 'city',
  slug: 'lisbon-pt',
  path: 'portugal/lisbon',
  name: 'Lisbon',
  country_code: 'PT',
  country_name: 'Portugal',
};
const person = (id: string, name: string) => ({
  id,
  handle: name.toLowerCase(),
  display_name: name,
  avatar: null,
});
const ana = person('u1', 'Ana');
const bo = person('u2', 'Bo');
const page = <T,>(data: T[]) => ({ data, page: { next_cursor: null, has_more: false } });
const problem = (code: string, status: number) =>
  new ApiProblem({ type: 'x', title: 'Problem', status, code }, 'r');

function group(overrides: Partial<Group> = {}, permissions: string[] = []): Group {
  return {
    id: 'g1',
    name: 'Alfama supper club',
    description: 'Tascas and fado',
    cover: null,
    primary_destination: lisbon as Group['primary_destination'],
    start_date: '2027-05-01',
    end_date: '2027-05-08',
    member_capacity: 8,
    member_count: 3,
    interests: ['food'],
    trip_id: null,
    visibility: 'private',
    join_policy: 'invite_only',
    owner: ana,
    status: 'active',
    conversation_id: 'c-group',
    premium_features_active: true,
    my_membership: { role: 'admin', status: 'active', permissions, restricted_until: null },
    version: 4,
    ...overrides,
  };
}

/** The "Where to?" field opens the full-screen search; type, then pick a result. */
async function pickDestination(testID: string, text: string, slug: string) {
  await fireEvent.press(await screen.findByTestId(testID));
  await fireEvent.changeText(await screen.findByTestId(`${testID}-input`), text);
  await fireEvent.press(await screen.findByTestId(`${testID}-${slug}`));
}

function serve(routes: Record<string, unknown>) {
  mockApi.get.mockImplementation((path: string) => {
    if (!(path in routes)) return Promise.reject(problem('not_found', 404));
    const value = routes[path];
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  });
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
    mockRouter.back,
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

describe('creating a group (GRP-003)', () => {
  it('sends the cover, dates, interests and linked trip', async () => {
    serve({
      '/v1/destinations/suggest': page([{ type: 'destination', destination: lisbon }]),
      '/v1/trips': page([
        {
          id: 't1',
          title: 'Lisbon in May',
          start_date: '2027-05-01',
          end_date: '2027-05-08',
          status: 'planning',
          origin: 'manual',
          destinations: [lisbon],
          role: 'owner',
        },
      ]),
    });
    mockPickPhotos.mockResolvedValue([
      { uri: 'file:///cover.jpg', width: 1200, height: 800, mimeType: 'image/jpeg' },
    ]);
    mockUploadPhoto.mockResolvedValue('media-1');
    mockApi.post.mockResolvedValue(group());
    await renderUi(<NewGroup />);
    await fireEvent.changeText(screen.getByTestId('group-name'), 'Alfama supper club');
    await pickDestination('group-destination', 'lis', 'lisbon-pt');
    await fireEvent.press(screen.getByTestId('group-cover'));
    expect(await screen.findByTestId('group-cover-preview')).toBeTruthy();
    expect(mockUploadPhoto.mock.calls[0]?.[2]).toBe('group_cover');
    await fireEvent.changeText(screen.getByTestId('group-start'), '2027-05-08');
    await fireEvent.changeText(screen.getByTestId('group-end'), '2027-05-01');
    expect(screen.getByTestId('group-dates-invalid')).toBeTruthy();
    expect(screen.getByTestId('group-create')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('group-start'), '2027-05-01');
    await fireEvent.changeText(screen.getByTestId('group-end'), '2027-05-08');
    await fireEvent.press(screen.getByTestId('group-interest-food'));
    await fireEvent.press(screen.getByTestId('group-interest-history'));
    await fireEvent.press(await screen.findByTestId('group-trip-t1'));
    await fireEvent.changeText(screen.getByTestId('group-capacity'), '8');
    await fireEvent.press(screen.getByTestId('group-create'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups', {
        idempotencyKey: 'key-1',
        body: {
          name: 'Alfama supper club',
          primary_destination_id: 'd-lisbon',
          member_capacity: 8,
          cover_media_id: 'media-1',
          start_date: '2027-05-01',
          end_date: '2027-05-08',
          interests: ['food', 'history'],
          trip_id: 't1',
        },
      }),
    );
  });
});

describe('editing a group (GRP-003)', () => {
  it('sends only what changed, with the version read', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1': group({}, ['group.edit']), '/v1/trips': page([]) });
    mockApi.patch.mockResolvedValue(group({ name: 'Alfama fado club', version: 5 }));
    await renderUi(<EditGroup />);
    expect(await screen.findByTestId('group-name')).toHaveProp('value', 'Alfama supper club');
    expect(screen.getByTestId('group-interest-food')).toBeSelected();
    await fireEvent.changeText(screen.getByTestId('group-name'), 'Alfama fado club');
    await fireEvent.changeText(screen.getByTestId('group-start'), '');
    await fireEvent.press(screen.getByTestId('group-interest-art'));
    await fireEvent.changeText(screen.getByTestId('group-capacity'), '12');
    await fireEvent.press(screen.getByTestId('group-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/groups/g1', {
        body: {
          name: 'Alfama fado club',
          member_capacity: 12,
          start_date: null,
          interests: ['food', 'art'],
        },
        ifMatchVersion: 4,
      }),
    );
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  });

  it('explains a conflicting edit', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1': group({}, ['group.edit']), '/v1/trips': page([]) });
    mockApi.patch.mockRejectedValue(problem('precondition_failed', 412));
    await renderUi(<EditGroup />);
    await fireEvent.changeText(await screen.findByTestId('group-name'), 'Alfama fado club');
    await fireEvent.press(screen.getByTestId('group-save'));
    expect(await screen.findByText(/Someone else changed this group/)).toBeTruthy();
  });

  it('tells members without the permission', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1': group({}, []), '/v1/trips': page([]) });
    await renderUi(<EditGroup />);
    expect(await screen.findByTestId('group-edit-forbidden')).toBeTruthy();
    expect(screen.queryByTestId('group-save')).toBeNull();
  });
});

describe('inviting a connection (GRP-005)', () => {
  it('invites a connection by name and marks members', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/connections': page([
        { user: ana, connected_at: 'x' },
        { user: bo, connected_at: 'x' },
      ]),
      '/v1/groups/g1/members': page([
        {
          group_id: 'g1',
          user: bo,
          role: 'member',
          status: 'active',
          joined_at: 'x',
          restricted_until: null,
        },
      ]),
      '/v1/groups/g1/invitations': page([]),
    });
    mockApi.post.mockResolvedValue({ invitation: { id: 'i1' }, token: null, url: null });
    await renderUi(<InviteToGroup />);
    expect(await screen.findByTestId('group-invite-state-u2')).toHaveTextContent('Member');
    await fireEvent.press(screen.getByTestId('group-invite-send-u1'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/invitations', {
        body: { kind: 'direct', invitee_user_id: 'u1' },
      }),
    );
    expect(await screen.findByTestId('group-invite-state-u1')).toHaveTextContent('Invited');
    await fireEvent.changeText(screen.getByTestId('group-invite-search'), 'bo');
    expect(screen.queryByTestId('group-invite-u1')).toBeNull();
    expect(screen.getByTestId('group-invite-u2')).toBeTruthy();
  });

  it('explains when invitations are paused', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/connections': page([{ user: ana, connected_at: 'x' }]),
      '/v1/groups/g1/members': page([]),
      '/v1/groups/g1/invitations': page([]),
    });
    mockApi.post.mockRejectedValue(problem('entitlement_required', 402));
    await renderUi(<InviteToGroup />);
    await fireEvent.press(await screen.findByTestId('group-invite-send-u1'));
    expect(await screen.findByTestId('group-invite-error')).toHaveTextContent(
      "Invitations are paused while the owner's Premium is inactive.",
    );
  });

  it('is offered on the group page to people who may invite', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1': group({}, ['members.invite']),
      '/v1/groups/g1/members': page([]),
    });
    await renderUi(<GroupScreen />);
    await fireEvent.press(await screen.findByTestId('group-invite-person'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/groups/invite',
      params: { id: 'g1' },
    });
  });
});

describe('join requests (GRP-006)', () => {
  const joinRequest = {
    id: 'jr1',
    group_id: 'g1',
    user: ana,
    message: 'We arrive on the 2nd!',
    status: 'pending',
    created_at: '2027-04-01T10:00:00Z',
    reviewed_at: null,
  };

  it('lets admins approve and decline', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1/join-requests': page([joinRequest, { ...joinRequest, id: 'jr2', user: bo }]),
    });
    mockApi.post.mockResolvedValue({});
    await renderUi(<JoinRequests />);
    expect(await screen.findByTestId('join-request-jr1')).toHaveTextContent(
      /Ana.*We arrive on the 2nd!/,
    );
    await fireEvent.press(screen.getByTestId('join-request-approve-jr1'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/join-requests/jr1/approve'),
    );
    await fireEvent.press(screen.getByTestId('join-request-decline-jr2'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/join-requests/jr2/reject'),
    );
  });

  it('says so while the feature is off', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1/join-requests': problem('feature_disabled', 403) });
    await renderUi(<JoinRequests />);
    expect(await screen.findByTestId('group-requests-unavailable')).toBeTruthy();
  });

  function card(overrides: Record<string, unknown> = {}) {
    return {
      id: 'g1',
      name: 'Alfama supper club',
      description: 'Tascas and fado',
      cover: null,
      primary_destination: lisbon,
      start_date: '2027-05-01',
      end_date: '2027-05-08',
      visibility: 'public',
      join_policy: 'request_to_join',
      member_count: 3,
      member_capacity: 8,
      interests: ['food'],
      status: 'active',
      is_member: false,
      my_join_request: null,
      ...overrides,
    };
  }

  it('shows outsiders the public card and lets them ask with a note, then withdraw', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1/card': card() }); // the full group is 404 for non-members
    mockApi.post.mockResolvedValue(joinRequest);
    await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-card')).toBeTruthy();
    expect(screen.getByTestId('group-summary')).toHaveTextContent('Lisbon · 3 members');
    expect(screen.getByTestId('group-card-access')).toHaveTextContent('Public group');
    expect(screen.queryByTestId('group-open-chat')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('group-join-message'), ' We arrive on the 2nd! ');
    await fireEvent.press(screen.getByTestId('group-ask-to-join'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/join-requests', {
        idempotencyKey: 'key-1',
        body: { message: 'We arrive on the 2nd!' },
      }),
    );
    expect(await screen.findByTestId('group-join-requested')).toBeTruthy();
    mockApi.post.mockResolvedValue(undefined);
    await fireEvent.press(screen.getByTestId('group-join-withdraw'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/join-requests/jr1/cancel'),
    );
    expect(await screen.findByTestId('group-ask-to-join')).toBeTruthy();
  });

  it('asks without a body when there is no note, and explains a filtered note', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1/card': card({ visibility: 'unlisted' }) });
    mockApi.post.mockRejectedValueOnce(
      new ApiProblem(
        {
          type: 'x',
          title: 'Invalid',
          status: 422,
          code: 'validation_failed',
          errors: [{ field: '/message', code: 'message_filtered', message: 'x' }],
        },
        'r',
      ),
    );
    await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-card-access')).toHaveTextContent('Unlisted group');
    await fireEvent.press(screen.getByTestId('group-ask-to-join'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/groups/g1/join-requests', {
        idempotencyKey: 'key-1',
      }),
    );
    expect(await screen.findByTestId('group-join-error')).toHaveTextContent(
      "Your message includes words we don't allow. Please rephrase it.",
    );
  });

  it('shows a pending request, a full group and an invitation-only group', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1/card': card({
        my_join_request: { id: 'jr1', status: 'pending', created_at: '2027-04-01T10:00:00Z' },
      }),
    });
    const first = await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-join-requested')).toBeTruthy();
    expect(screen.queryByTestId('group-ask-to-join')).toBeNull();
    await first.unmount();

    serve({ '/v1/groups/g1/card': card({ member_count: 8 }) });
    const second = await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-card-full')).toBeTruthy();
    await second.unmount();

    serve({ '/v1/groups/g1/card': card({ join_policy: 'invite_only' }) });
    await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-card-invite-only')).toBeTruthy();
    expect(screen.queryByTestId('group-ask-to-join')).toBeNull();
  });

  it('asks guests to sign in first', async () => {
    mockParams = { id: 'g1' };
    useSessionStore.setState({ status: 'signed_out' });
    serve({ '/v1/groups/g1/card': card() });
    await renderUi(<GroupScreen />);
    await fireEvent.press(await screen.findByTestId('group-card-sign-in-button'));
    expect(mockRouter.push).toHaveBeenCalledWith('/sign-in');
    expect(screen.queryByTestId('group-ask-to-join')).toBeNull();
  });

  it('says a private group is not found', async () => {
    mockParams = { id: 'g1' };
    serve({});
    await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-not-found')).toBeTruthy();
  });

  it('hides the request button while the flag is off', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/client-config': { feature_flags: { group_join_requests: false } },
      '/v1/groups/g1/card': card(),
    });
    await renderUi(<GroupScreen />);
    await screen.findByTestId('group-card');
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/client-config', expect.anything()),
    );
    await waitFor(() => expect(screen.queryByTestId('group-ask-to-join')).toBeNull());
  });

  it('explains a full group when approving and opens the requester profile', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1/join-requests': page([joinRequest]) });
    mockApi.post.mockRejectedValue(problem('group_capacity_reached', 409));
    await renderUi(<JoinRequests />);
    await fireEvent.press(await screen.findByTestId('join-request-approve-jr1'));
    expect(
      await screen.findByText(
        'The group is full. Make room or raise the capacity before approving.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('join-request-profile-jr1'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/user/[id]', params: { id: 'u1' } });
  });
});

describe('group access settings (GRP-004)', () => {
  it('lets owners make a group public and take requests', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1': group({}, ['group.edit']), '/v1/trips': page([]) });
    mockApi.patch.mockResolvedValue(group({ visibility: 'public', version: 5 }));
    await renderUi(<EditGroup />);
    expect(await screen.findByTestId('group-visibility-private')).toBeSelected();
    expect(screen.queryByTestId('group-join-policy')).toBeNull(); // private: invitations only
    await fireEvent.press(screen.getByTestId('group-visibility-public'));
    expect(screen.getByTestId('group-visibility-help')).toHaveTextContent(/destination page/);
    await fireEvent.press(screen.getByTestId('group-join-policy-request_to_join'));
    await fireEvent.press(screen.getByTestId('group-save'));
    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith('/v1/groups/g1', {
        body: { visibility: 'public', join_policy: 'request_to_join' },
        ifMatchVersion: 4,
      }),
    );
  });

  it('hides the choice while public groups are off', async () => {
    serve({ '/v1/client-config': { feature_flags: { group_public_visibility: false } } });
    await renderUi(<NewGroup />);
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/v1/client-config', expect.anything()),
    );
    await waitFor(() => expect(screen.queryByTestId('group-visibility')).toBeNull());
  });

  it('explains when the server turned the feature off', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1': group({}, ['group.edit']), '/v1/trips': page([]) });
    mockApi.patch.mockRejectedValue(problem('feature_disabled', 403));
    await renderUi(<EditGroup />);
    await fireEvent.press(await screen.findByTestId('group-visibility-unlisted'));
    await fireEvent.press(screen.getByTestId('group-save'));
    expect(
      await screen.findByText(
        "Public groups and join requests aren't available right now. Keep the group private and try again later.",
      ),
    ).toBeTruthy();
  });
});

describe('group menu (SAFE-002)', () => {
  it('offers admins edit and join requests, and everyone a report', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1': group({}, ['group.edit', 'members.approve']),
      '/v1/groups/g1/members': page([]),
    });
    await renderUi(<GroupScreen />);
    await fireEvent.press(await screen.findByTestId('group-more'));
    expect(labels()).toEqual(['Edit group', 'Join requests', 'Report group', 'Cancel']);
    await press('Report group');
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/report',
      params: { type: 'group', target: 'g1', name: 'Alfama supper club' },
    });
    await fireEvent.press(screen.getByTestId('group-more'));
    await press('Edit group');
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/groups/edit',
      params: { id: 'g1' },
    });
  });

  it('shows the group dates and interests', async () => {
    mockParams = { id: 'g1' };
    serve({ '/v1/groups/g1': group(), '/v1/groups/g1/members': page([]) });
    await renderUi(<GroupScreen />);
    expect(await screen.findByTestId('group-dates')).toHaveTextContent(/May 1, 2027.*May 8, 2027/);
    expect(screen.getByTestId('group-interests')).toHaveTextContent('Food');
  });

  it('offers the owner no report', async () => {
    mockParams = { id: 'g1' };
    serve({
      '/v1/groups/g1': group({
        my_membership: { role: 'owner', status: 'active', permissions: [], restricted_until: null },
      }),
      '/v1/groups/g1/members': page([]),
    });
    await renderUi(<GroupScreen />);
    await screen.findByTestId('group-summary');
    expect(screen.queryByTestId('group-more')).toBeNull();
  });
});

describe('reporting groups and challenges (SAFE-002)', () => {
  it.each([
    ['group', "What's wrong with this group?"],
    ['challenge', "What's wrong with this challenge?"],
  ])('reports a %s without offering to block anyone', async (type, question) => {
    mockParams = { type, target: 'x1', name: 'Alfama supper club' };
    mockApi.post.mockResolvedValue({ id: 'rep1' });
    await renderUi(<Report />);
    expect(await screen.findByText(question)).toBeTruthy();
    expect(screen.queryByTestId('report-also-block')).toBeNull();
    await fireEvent.press(screen.getByTestId('report-reason-scam'));
    await fireEvent.press(screen.getByTestId('report-submit'));
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith('/v1/reports', {
        body: { target_type: type, target_id: 'x1', reason: 'scam', also_block: false },
      }),
    );
  });
});
