import type { ApiClient } from '@/api';
import type { PlaceSummary } from '@/features/explore/api';
import type { DestinationSummary, MediaRef } from '@/features/feed/types';

type Tier = 'free' | 'premium' | 'purchasable';

/** Contract `AudioTourSummary`. */
export interface AudioTourSummary {
  id: string;
  destination_id: string;
  locale: string;
  title: string;
  description: string;
  tier: Tier;
  entitled: boolean;
  total_duration_s: number;
  stop_count: number;
  version: number;
}

/** Contract `AudioTourStop`. In a downloaded pack `audio.url` is empty and `audio_file` names the
 * stop's narration file in the pack; the app adds `local_uri`, where that file is on the device. */
export interface AudioTourStop {
  id: string;
  sort_order: number;
  place: PlaceSummary;
  title: string;
  audio: MediaRef;
  transcript: string | null;
  /** Geofence radius, evaluated on the device only (GUIDE-005). */
  trigger_radius_m: number;
  duration_s: number;
  audio_file?: string;
  local_uri?: string | null;
}

/** Contract `AudioTour`. */
export interface AudioTour {
  id: string;
  destination: DestinationSummary;
  locale: string;
  title: string;
  description: string;
  tier: Tier;
  version: number;
  total_duration_s: number;
  stops: AudioTourStop[];
  content_license: string;
}

export const tourKeys = {
  list: (destinationId: string) => ['tours', 'destination', destinationId] as const,
  detail: (id: string) => ['tours', 'detail', id] as const,
};

export async function listAudioTours(
  client: ApiClient,
  destinationId: string,
): Promise<AudioTourSummary[]> {
  const result = await client.get<{ data: AudioTourSummary[] }>(
    `/v1/destinations/${destinationId}/audio-tours`,
  );
  return result.data;
}

export function getAudioTour(client: ApiClient, id: string): Promise<AudioTour> {
  return client.get<AudioTour>(`/v1/audio-tours/${id}`);
}

/** "1 h 05 min", "12 min", "45 s": a tour's or a stop's length. */
export function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}
