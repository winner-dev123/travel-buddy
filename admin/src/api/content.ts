/**
 * Guides and audio tours authoring (contract `/v1/admin/guides`, `/v1/admin/audio-tours`) and the
 * editorial audio upload (`purpose = editorial_audio`). Kept apart from `admin.ts` so content tooling
 * can grow without touching the moderation calls.
 */
import { newIdempotencyKey, type RequestOptions } from './http';
import type { DestinationSummary, MediaRef, Page, Timestamp, Uuid } from './types';

type Requester = <T>(path: string, options?: RequestOptions) => Promise<T>;

export type ContentStatus = 'draft' | 'published' | 'retired';
export const CONTENT_STATUSES: ContentStatus[] = ['draft', 'published', 'retired'];
export type ContentTier = 'free' | 'premium' | 'purchasable';
export const CONTENT_TIERS: ContentTier[] = ['free', 'premium', 'purchasable'];
export type MediaStatus = 'pending_upload' | 'scanning' | 'ready' | 'rejected' | 'deleted';

/** Contract `GuideSectionInput`. */
export interface GuideSection {
  id: string;
  kind?: 'prose' | 'faq';
  heading: string;
  body_markdown?: string;
  place_ids?: Uuid[];
  faq_items?: { question: string; answer_markdown: string }[];
}

/** Contract `AdminGuide`. */
export interface AdminGuide {
  id: Uuid;
  destination_id: Uuid;
  slug: string;
  locale: string;
  version: number;
  status: ContentStatus;
  title: string;
  summary: string;
  sections: GuideSection[];
  tier: ContentTier;
  product_id: Uuid | null;
  content_license: string;
  attribution: string | null;
  rights_expire_at: Timestamp | null;
  published_at: Timestamp | null;
  updated_at: Timestamp;
}

export interface GuideFields {
  title?: string;
  summary?: string;
  sections?: GuideSection[];
  tier?: ContentTier;
  product_id?: Uuid | null;
  content_license?: string;
  attribution?: string | null;
  rights_expire_at?: Timestamp | null;
}

export interface CreateGuideBody extends GuideFields {
  destination_id: Uuid;
  slug: string;
  locale: string;
  title: string;
  content_license: string;
}

/** Contract `MediaAttribution`. */
export interface MediaAttribution {
  text: string;
  license: string;
  url?: string | null;
}

/** Contract `PlaceSummary` (the parts the console uses). */
export interface PlaceSummary {
  id: Uuid;
  name: string;
  category: string;
  destination_id: Uuid;
  location: { lat: number; lng: number };
}

/** Contract `AdminStopAudio`. */
export interface StopAudio {
  media_id: Uuid;
  status: MediaStatus;
  mime_type: string;
  duration_ms: number | null;
  attribution: MediaAttribution | null;
  rights_verified_at: Timestamp | null;
  ref: MediaRef | null;
}

/** Contract `AdminAudioTourStop`. */
export interface AdminTourStop {
  id: Uuid;
  sort_order: number;
  place_id: Uuid;
  place: PlaceSummary | null;
  title: string;
  transcript: string | null;
  trigger_radius_m: number;
  duration_s: number;
  audio: StopAudio | null;
}

/** Contract `AdminAudioTour`. */
export interface AdminAudioTour {
  id: Uuid;
  destination_id: Uuid;
  guide_id: Uuid | null;
  slug: string;
  locale: string;
  version: number;
  status: ContentStatus;
  title: string;
  description: string;
  tier: ContentTier;
  product_id: Uuid | null;
  content_license: string;
  rights_expire_at: Timestamp | null;
  published_at: Timestamp | null;
  updated_at: Timestamp;
  total_duration_s: number;
  stops: AdminTourStop[];
}

export interface TourFields {
  title?: string;
  description?: string;
  tier?: ContentTier;
  product_id?: Uuid | null;
  guide_id?: Uuid | null;
  content_license?: string;
  rights_expire_at?: Timestamp | null;
}

export interface CreateTourBody extends TourFields {
  destination_id: Uuid;
  slug: string;
  locale: string;
  title: string;
  content_license: string;
}

/** One stop as sent in `PUT /v1/admin/audio-tours/{id}/stops` (array order is the tour order). */
export interface StopInput {
  place_id: Uuid;
  title: string;
  transcript: string | null;
  audio_media_id: Uuid | null;
  trigger_radius_m: number;
}

export const RADIUS_MIN = 20;
export const RADIUS_MAX = 500;
export const AUDIO_TYPES = ['audio/mpeg', 'audio/mp4'] as const;
export type AudioType = (typeof AUDIO_TYPES)[number];
export const AUDIO_MAX_BYTES = 60 * 1024 * 1024;

interface MediaUpload {
  media_id: Uuid;
  upload: { method: 'PUT'; url: string; headers: Record<string, string>; expires_at: Timestamp };
  max_bytes: number;
}

/** The contract type of an audio file, from its MIME type or its extension. */
export function audioType(file: File): AudioType | null {
  const type = file.type.toLowerCase();
  if (type === 'audio/mpeg' || type === 'audio/mp3') return 'audio/mpeg';
  if (type === 'audio/mp4' || type === 'audio/x-m4a' || type === 'audio/m4a' || type === 'audio/aac') {
    return 'audio/mp4';
  }
  const name = file.name.toLowerCase();
  if (name.endsWith('.mp3')) return 'audio/mpeg';
  if (name.endsWith('.m4a') || name.endsWith('.mp4') || name.endsWith('.aac')) return 'audio/mp4';
  return null;
}

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class UploadError extends Error {}

export function createContentApi(request: Requester) {
  return {
    destinations: (q: string) =>
      request<Page<DestinationSummary>>('/v1/destinations/search', { query: { q, limit: 10 } }),
    places: (q: string, destinationId: Uuid) =>
      request<Page<PlaceSummary>>('/v1/places/search', {
        query: { q, destination_id: destinationId, limit: 10 },
      }),
    /** One catalog place (the public place endpoint): names the places a guide section links. */
    place: (id: Uuid) => request<PlaceSummary>(`/v1/places/${id}`),

    guides: (filters: { destination_id?: Uuid; status?: ContentStatus }) =>
      request<{ data: AdminGuide[] }>('/v1/admin/guides', { query: { ...filters, limit: 100 } }),
    guide: (id: Uuid) => request<AdminGuide>(`/v1/admin/guides/${id}`),
    createGuide: (body: CreateGuideBody) =>
      request<AdminGuide>('/v1/admin/guides', { method: 'POST', body }),
    updateGuide: (id: Uuid, body: GuideFields) =>
      request<AdminGuide>(`/v1/admin/guides/${id}`, { method: 'PATCH', body }),
    deleteGuide: (id: Uuid) => request<void>(`/v1/admin/guides/${id}`, { method: 'DELETE' }),
    newGuideVersion: (id: Uuid) =>
      request<AdminGuide>(`/v1/admin/guides/${id}/versions`, { method: 'POST' }),
    publishGuide: (id: Uuid) =>
      request<AdminGuide>(`/v1/admin/guides/${id}/publish`, { method: 'POST' }),
    unpublishGuide: (id: Uuid) =>
      request<AdminGuide>(`/v1/admin/guides/${id}/unpublish`, { method: 'POST' }),

    tours: (filters: { destination_id?: Uuid; status?: ContentStatus }) =>
      request<{ data: AdminAudioTour[] }>('/v1/admin/audio-tours', { query: { ...filters, limit: 100 } }),
    tour: (id: Uuid) => request<AdminAudioTour>(`/v1/admin/audio-tours/${id}`),
    createTour: (body: CreateTourBody) =>
      request<AdminAudioTour>('/v1/admin/audio-tours', { method: 'POST', body }),
    updateTour: (id: Uuid, body: TourFields) =>
      request<AdminAudioTour>(`/v1/admin/audio-tours/${id}`, { method: 'PATCH', body }),
    deleteTour: (id: Uuid) => request<void>(`/v1/admin/audio-tours/${id}`, { method: 'DELETE' }),
    setStops: (id: Uuid, stops: StopInput[]) =>
      request<AdminAudioTour>(`/v1/admin/audio-tours/${id}/stops`, { method: 'PUT', body: { stops } }),
    newTourVersion: (id: Uuid) =>
      request<AdminAudioTour>(`/v1/admin/audio-tours/${id}/versions`, { method: 'POST' }),
    publishTour: (id: Uuid) =>
      request<AdminAudioTour>(`/v1/admin/audio-tours/${id}/publish`, { method: 'POST' }),
    unpublishTour: (id: Uuid) =>
      request<AdminAudioTour>(`/v1/admin/audio-tours/${id}/unpublish`, { method: 'POST' }),

    /** Verify (or take down) the rights of editorial media, audio included (audited). */
    setRights: (mediaId: Uuid, body: { verified: boolean; attribution?: MediaAttribution }) =>
      request<unknown>(`/v1/admin/media/${mediaId}/rights`, { method: 'POST', body }),

    /**
     * Upload narration: create the upload, PUT the file to storage, then finalize. The file is
     * checked and processed afterwards (`scanning` until `ready` or `rejected`). Returns its id.
     */
    uploadAudio: async (file: File, attribution: MediaAttribution): Promise<Uuid> => {
      const mime = audioType(file);
      if (!mime) throw new UploadError('unsupported_type');
      if (file.size > AUDIO_MAX_BYTES) throw new UploadError('too_large');
      const data = await file.arrayBuffer();
      const created = await request<MediaUpload>('/v1/media/uploads', {
        method: 'POST',
        headers: { 'Idempotency-Key': newIdempotencyKey() },
        body: {
          purpose: 'editorial_audio',
          mime_type: mime,
          bytes: file.size,
          sha256: await sha256Hex(data),
          attribution: { text: attribution.text, license: attribution.license, url: attribution.url || null },
        },
      });
      let put: Response;
      try {
        put = await fetch(created.upload.url, {
          method: 'PUT',
          headers: created.upload.headers,
          body: data,
          credentials: 'omit',
        });
      } catch {
        throw new UploadError('upload_failed');
      }
      if (!put.ok) throw new UploadError('upload_failed');
      await request<unknown>(`/v1/media/${created.media_id}/finalize`, { method: 'POST' });
      return created.media_id;
    },
  };
}

export type ContentApi = ReturnType<typeof createContentApi>;
