import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createContentApi,
  type AdminAudioTour,
  type AdminGuide,
  type ContentApi,
  type PlaceSummary,
} from '../api/content';
import { ApiError } from '../api/http';
import { ConsoleRoutes } from '../App';
import { Layout } from '../components/Layout';
import { fakeApi, page, renderConsole } from '../test/render';

const GUIDE: AdminGuide = {
  id: 'g-1',
  destination_id: 'd-lis',
  slug: 'lisbon-essentials',
  locale: 'en',
  version: 1,
  status: 'draft',
  title: 'Lisbon essentials',
  summary: '',
  sections: [],
  tier: 'free',
  product_id: null,
  content_license: 'Travel Buddy original',
  attribution: null,
  rights_expire_at: null,
  published_at: null,
  updated_at: '2026-12-20T10:00:00Z',
};

const PLACE: PlaceSummary = {
  id: 'p-se',
  name: 'Lisbon Cathedral',
  category: 'landmark',
  destination_id: 'd-lis',
  location: { lat: 38.7097, lng: -9.1334 },
};

const OTHER_PLACE: PlaceSummary = { ...PLACE, id: 'p-tram', name: 'Miradouro de Santa Luzia' };

const TOUR: AdminAudioTour = {
  id: 't-1',
  destination_id: 'd-lis',
  guide_id: null,
  slug: 'alfama-walk',
  locale: 'en',
  version: 1,
  status: 'draft',
  title: 'Alfama walk',
  description: 'Through the old quarter.',
  tier: 'premium',
  product_id: null,
  content_license: 'Travel Buddy original',
  rights_expire_at: null,
  published_at: null,
  updated_at: '2026-12-20T10:00:00Z',
  total_duration_s: 185,
  stops: [
    {
      id: 's-1',
      sort_order: 0,
      place_id: PLACE.id,
      place: PLACE,
      title: 'The cathedral',
      transcript: 'Built in 1147.',
      trigger_radius_m: 40,
      duration_s: 185,
      audio: {
        media_id: 'm-1',
        status: 'ready',
        mime_type: 'audio/mpeg',
        duration_ms: 185_000,
        attribution: { text: 'Narrated by Ana', license: 'Travel Buddy original' },
        rights_verified_at: null,
        ref: {
          id: 'm-1',
          kind: 'audio',
          status: 'ready',
          url: 'https://storage.test/m-1.mp3',
          url_expires_at: '2026-12-20T11:00:00Z',
        },
      },
    },
  ],
};

function contentApi(overrides: Partial<Record<keyof ContentApi, unknown>> = {}): ContentApi {
  const names: (keyof ContentApi)[] = [
    'destinations',
    'places',
    'guides',
    'guide',
    'createGuide',
    'updateGuide',
    'deleteGuide',
    'newGuideVersion',
    'publishGuide',
    'unpublishGuide',
    'tours',
    'tour',
    'createTour',
    'updateTour',
    'deleteTour',
    'setStops',
    'newTourVersion',
    'publishTour',
    'unpublishTour',
    'setRights',
    'uploadAudio',
  ];
  const api = Object.fromEntries(names.map((name) => [name, vi.fn(() => new Promise(() => undefined))]));
  return Object.assign(api, overrides) as unknown as ContentApi;
}

function setup(content: ContentApi, route: string, role: 'admin' | 'moderator' = 'admin') {
  const api = fakeApi({ content });
  return renderConsole(<ConsoleRoutes />, { api, route, role });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('guides and audio tours', () => {
  it('is in the menu for content staff only', () => {
    const { unmount } = renderConsole(
      <Layout>
        <p>content</p>
      </Layout>,
      { role: 'admin' },
    );
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Guides and audio tours' })).toHaveAttribute('href', '/content');
    unmount();
    setup(contentApi(), '/content', 'moderator');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('lists guides and tours, picks a destination and starts a draft', async () => {
    const content = contentApi({
      guides: vi.fn(async () => ({ data: [{ ...GUIDE, status: 'published' as const }] })),
      tours: vi.fn(async () => ({ data: [TOUR] })),
      destinations: vi.fn(async () =>
        page([{ id: 'd-lis', kind: 'city', slug: 'lisbon-pt', path: 'portugal/lisbon', name: 'Lisbon', country_code: 'PT' }]),
      ),
      createGuide: vi.fn(async () => ({ ...GUIDE, id: 'g-new' })),
      guide: vi.fn(async () => ({ ...GUIDE, id: 'g-new' })),
    });
    setup(content, '/content');
    const user = userEvent.setup();
    expect(await screen.findByRole('link', { name: 'Lisbon essentials' })).toHaveAttribute('href', '/content/guides/g-1');
    expect(screen.getByRole('link', { name: 'Alfama walk' })).toHaveAttribute('href', '/content/tours/t-1');
    expect(screen.getByText('3:05')).toBeInTheDocument();
    // Drafts start from a destination.
    expect(screen.queryByRole('button', { name: 'New guide' })).toBeNull();

    await user.type(screen.getByLabelText('Find a destination'), 'Lisb');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('button', { name: 'Lisbon' }));
    await waitFor(() => expect(content.guides).toHaveBeenLastCalledWith({ destination_id: 'd-lis', status: undefined }));

    await user.click(screen.getByRole('button', { name: 'New guide' }));
    const dialog = screen.getByRole('dialog', { name: 'New guide' });
    await user.type(within(dialog).getByLabelText('Title'), 'Lisbon essentials');
    await user.type(within(dialog).getByLabelText('Short name (slug)'), 'Lisbon Essentials');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('lowercase letters');
    await user.clear(within(dialog).getByLabelText('Short name (slug)'));
    await user.type(within(dialog).getByLabelText('Short name (slug)'), 'lisbon-essentials');
    await user.type(within(dialog).getByLabelText('Content license'), 'Travel Buddy original');
    await user.click(within(dialog).getByRole('button', { name: 'Create draft' }));
    await waitFor(() =>
      expect(content.createGuide).toHaveBeenCalledWith({
        destination_id: 'd-lis',
        slug: 'lisbon-essentials',
        locale: 'en',
        title: 'Lisbon essentials',
        content_license: 'Travel Buddy original',
      }),
    );
    // Opens the new draft.
    await waitFor(() => expect(content.guide).toHaveBeenCalledWith('g-new'));
  });

  it('edits a draft guide with a text and a questions section', async () => {
    const content = contentApi({
      guide: vi.fn(async () => GUIDE),
      updateGuide: vi.fn(async (_id: string, body: Partial<AdminGuide>) => ({ ...GUIDE, ...body })),
    });
    setup(content, '/content/guides/g-1');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Summary'), 'The best of Lisbon.');
    await user.click(screen.getByRole('button', { name: 'Add text section' }));
    const first = screen.getByRole('group', { name: 'Section 1' });
    await user.type(within(first).getByLabelText('Heading'), 'Getting around');
    await user.type(within(first).getByLabelText('Text'), 'Take tram 28.');
    await user.click(screen.getByRole('button', { name: 'Add questions section' }));
    const second = screen.getByRole('group', { name: 'Section 2' });
    await user.type(within(second).getByLabelText('Heading'), 'Questions');
    await user.type(within(second).getByLabelText('Question 1'), 'Is it safe?');
    await user.type(within(second).getByLabelText('Answer'), 'Yes, mostly.');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(content.updateGuide).toHaveBeenCalled());
    const [id, body] = vi.mocked(content.updateGuide).mock.calls[0]!;
    expect(id).toBe('g-1');
    expect(body).toMatchObject({ summary: 'The best of Lisbon.', tier: 'free', rights_expire_at: null });
    expect(body.sections).toEqual([
      { id: expect.any(String), kind: 'prose', heading: 'Getting around', body_markdown: 'Take tram 28.', place_ids: [] },
      {
        id: expect.any(String),
        kind: 'faq',
        heading: 'Questions',
        body_markdown: '',
        place_ids: [],
        faq_items: [{ question: 'Is it safe?', answer_markdown: 'Yes, mostly.' }],
      },
    ]);
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('keeps published guides read-only and offers unpublish and a new version', async () => {
    const content = contentApi({
      guide: vi.fn(async () => ({ ...GUIDE, status: 'published' as const, summary: 'Hi' })),
      unpublishGuide: vi.fn(async () => ({ ...GUIDE, status: 'retired' as const })),
    });
    setup(content, '/content/guides/g-1');
    const user = userEvent.setup();
    expect(await screen.findByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect(screen.getByRole('button', { name: 'New version' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unpublish' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Are you sure?' })).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(content.unpublishGuide).toHaveBeenCalledWith('g-1'));
    expect(await screen.findByText('Retired')).toBeInTheDocument();
  });

  it('adds, edits, reorders and saves tour stops', async () => {
    const content = contentApi({
      tour: vi.fn(async () => TOUR),
      places: vi.fn(async () => page([OTHER_PLACE])),
      setStops: vi.fn(async () => TOUR),
    });
    setup(content, '/content/tours/t-1');
    const user = userEvent.setup();
    expect(await screen.findByRole('group', { name: 'Stop 1' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Add a stop'), 'mirad');
    await user.click(screen.getByRole('button', { name: 'Find place' }));
    await waitFor(() => expect(content.places).toHaveBeenCalledWith('mirad', 'd-lis'));
    await user.click(await screen.findByRole('button', { name: 'Add Miradouro de Santa Luzia' }));
    const added = screen.getByRole('group', { name: 'Stop 2' });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    const radius = within(added).getByLabelText('Trigger radius (m)');
    await user.clear(radius);
    await user.type(radius, '5');
    expect(within(added).getByRole('alert')).toHaveTextContent('between 20 and 500');
    expect(screen.getByRole('button', { name: 'Save stops' })).toBeDisabled();
    await user.type(radius, '0');
    await user.click(within(added).getByRole('button', { name: 'Move up' }));
    await user.click(screen.getByRole('button', { name: 'Save stops' }));
    await waitFor(() => expect(content.setStops).toHaveBeenCalled());
    const [id, stops] = vi.mocked(content.setStops).mock.calls[0]!;
    expect(id).toBe('t-1');
    expect(stops).toEqual([
      { place_id: 'p-tram', title: 'Miradouro de Santa Luzia', transcript: null, audio_media_id: null, trigger_radius_m: 50 },
      { place_id: 'p-se', title: 'The cathedral', transcript: 'Built in 1147.', audio_media_id: 'm-1', trigger_radius_m: 40 },
    ]);
  });

  it('explains what blocks publishing, stop by stop', async () => {
    const content = contentApi({
      tour: vi.fn(async () => TOUR),
      publishTour: vi.fn(async () => {
        throw new ApiError({
          status: 422,
          code: 'validation_failed',
          detail: 'The tour is not ready.',
          errors: [
            { field: 'stops/0', code: 'rights_not_verified', message: 'Verify the rights.' },
            { field: 'description', code: 'something_new', message: 'A new server rule.' },
          ],
        });
      }),
    });
    setup(content, '/content/tours/t-1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Are you sure?' })).getByRole('button', { name: 'Confirm' }));
    const problems = await screen.findByRole('alert');
    expect(problems).toHaveTextContent('This can’t be published yet:');
    expect(problems).toHaveTextContent('Stop 1: Verify the rights of this audio first.');
    expect(problems).toHaveTextContent('description: A new server rule.');
  });

  it('plays the audio, verifies its rights, and uploads new audio for a stop', async () => {
    const saved: AdminAudioTour = {
      ...TOUR,
      stops: [
        {
          ...TOUR.stops[0]!,
          audio: { ...TOUR.stops[0]!.audio!, media_id: 'm-2', status: 'scanning', ref: null, duration_ms: null },
        },
      ],
    };
    const content = contentApi({
      tour: vi.fn(async () => TOUR),
      setRights: vi.fn(async () => ({})),
      uploadAudio: vi.fn(async () => 'm-2'),
      setStops: vi.fn(async () => saved),
    });
    setup(content, '/content/tours/t-1');
    const user = userEvent.setup();
    const stop = await screen.findByRole('group', { name: 'Stop 1' });
    expect(within(stop).getByLabelText('Listen to this stop')).toHaveAttribute('src', 'https://storage.test/m-1.mp3');
    expect(within(stop).getByText('Rights not verified')).toBeInTheDocument();
    await user.click(within(stop).getByRole('button', { name: 'Verify rights' }));
    await waitFor(() => expect(content.setRights).toHaveBeenCalledWith('m-1', { verified: true }));

    await user.click(within(stop).getByRole('button', { name: 'Replace audio' }));
    const dialog = screen.getByRole('dialog', { name: 'Upload audio' });
    const file = new File(['ID3 fake mp3'], 'cathedral.mp3', { type: 'audio/mpeg' });
    await user.upload(within(dialog).getByLabelText('Audio file'), file);
    await user.type(within(dialog).getByLabelText('Credit'), 'Narrated by Ana Souza');
    await user.type(within(dialog).getByLabelText('License'), 'Travel Buddy original');
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    await waitFor(() =>
      expect(content.uploadAudio).toHaveBeenCalledWith(file, {
        text: 'Narrated by Ana Souza',
        license: 'Travel Buddy original',
        url: null,
      }),
    );
    // The stop is saved with the new file at once, so its status shows.
    await waitFor(() =>
      expect(content.setStops).toHaveBeenCalledWith('t-1', [expect.objectContaining({ audio_media_id: 'm-2' })]),
    );
    expect(await screen.findByText('Being checked')).toBeInTheDocument();
  });
});

describe('editorial audio upload', () => {
  it('creates the upload, sends the file to storage and finalizes it', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/v1/media/uploads') {
        return {
          media_id: 'm-9',
          upload: {
            method: 'PUT',
            url: 'https://storage.test/upload/abc',
            headers: { 'Content-Type': 'audio/mpeg' },
            expires_at: '2026-12-20T10:05:00Z',
          },
          max_bytes: 62_914_560,
        };
      }
      return {};
    });
    const put = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const api = createContentApi(request as never);
    const file = new File(['abc'], 'stop.mp3', { type: '' });
    const id = await api.uploadAudio(file, { text: 'Narrated by Ana', license: 'CC BY 4.0', url: '' });
    expect(id).toBe('m-9');
    const [path, options] = request.mock.calls[0] as unknown as [string, { body: Record<string, unknown>; headers: Record<string, string> }];
    expect(path).toBe('/v1/media/uploads');
    expect(options.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(options.body).toEqual({
      purpose: 'editorial_audio',
      mime_type: 'audio/mpeg',
      bytes: 3,
      // SHA-256 of "abc".
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      attribution: { text: 'Narrated by Ana', license: 'CC BY 4.0', url: null },
    });
    expect(put).toHaveBeenCalledWith(
      'https://storage.test/upload/abc',
      expect.objectContaining({ method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' } }),
    );
    expect(request).toHaveBeenLastCalledWith('/v1/media/m-9/finalize', { method: 'POST' });
  });

  it('refuses files that are not MP3 or M4A before uploading', async () => {
    const request = vi.fn();
    const api = createContentApi(request as never);
    await expect(api.uploadAudio(new File(['x'], 'notes.wav', { type: 'audio/wav' }), { text: 'a', license: 'b' })).rejects.toThrow(
      'unsupported_type',
    );
    expect(request).not.toHaveBeenCalled();
  });
});
