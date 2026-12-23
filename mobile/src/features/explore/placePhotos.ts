import { useQuery } from '@tanstack/react-query';

import { getApiClient } from '@/api';
import { getApiBaseUrl } from '@/config/env';
import {
  exploreKeys,
  getDestinationPhotos,
  getPlacePhotos,
  type PlacePhoto,
} from '@/features/explore/api';
import type { MediaRef } from '@/features/feed/types';

/** A place's photos from Wikimedia Commons (empty when it has none); `null` id: nothing asked. */
export function usePlacePhotos(id: string | null) {
  return useQuery({
    queryKey: exploreKeys.placePhotos(id ?? ''),
    queryFn: () => getPlacePhotos(getApiClient(), id as string),
    enabled: id !== null,
    staleTime: 60 * 60 * 1000,
  });
}

/** A destination's photos from Wikimedia Commons; `null` id: nothing asked. */
export function useDestinationPhotos(id: string | null) {
  return useQuery({
    queryKey: exploreKeys.destinationPhotos(id ?? ''),
    queryFn: () => getDestinationPhotos(getApiClient(), id as string),
    enabled: id !== null,
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * Where the app loads a place photo: through the API, which fetches it from Commons. Wikimedia
 * refuses Android's image loader (it asks clients to name themselves, and the loader can't), and
 * this way the traveller's address never reaches Wikimedia.
 */
/** `small` ~330 px (thumbnails), `medium` ≤960 px (cards and headers), `large` the photo viewer.
 * The API sends WebP when that is smaller. */
export type PhotoSize = 'small' | 'medium' | 'large';

export function placePhotoUrl(placeId: string, index: number, size: PhotoSize): string {
  return `${getApiBaseUrl()}/v1/places/${encodeURIComponent(placeId)}/photos/${index}?size=${size}`;
}

/** Where the app loads a destination photo: through the API, like place photos. */
export function destinationPhotoUrl(destinationId: string, index: number, size: PhotoSize): string {
  const id = encodeURIComponent(destinationId);
  return `${getApiBaseUrl()}/v1/destinations/${id}/photos/${index}?size=${size}`;
}

/** The photos as media the photo viewer shows, credit included. */
export function placePhotoMedia(placeId: string, photos: PlacePhoto[]): MediaRef[] {
  return photos.map((photo, index) => ({
    id: photo.url,
    kind: 'image',
    status: 'ready',
    url: placePhotoUrl(placeId, index, 'large'),
    width: photo.width,
    height: photo.height,
    alt_text: photo.description,
    attribution: photo.attribution,
  }));
}
