import type { TFunction } from 'i18next';

import type { PlacePin } from '@/features/map/placesMapPage';
import type { GeoPoint } from '@/features/map/webMap';
import { formatDay } from '@/features/trips/format';

import type { ItinerarySummary, ItineraryVisit } from './api';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar date typed as YYYY-MM-DD, or nothing. */
export function isDateOrEmpty(value: string): boolean {
  const text = value.trim();
  return text === '' || DATE.test(text);
}

/** Both typed dates are valid, and the second isn't before the first. */
export function datesInOrder(first: string, last: string): boolean {
  if (!isDateOrEmpty(first) || !isDateOrEmpty(last)) return false;
  return !first.trim() || !last.trim() || first.trim() <= last.trim();
}

/** "May 2, 2026 – May 6, 2026", one day, or null without dates. */
export function dateRange(
  start: string | null,
  end: string | null,
  locale: string,
  t: TFunction,
): string | null {
  if (start && end && start !== end) {
    return t('itinerary.dateRange', {
      start: formatDay(start, locale, false),
      end: formatDay(end, locale, false),
    });
  }
  const day = start ?? end;
  return day ? formatDay(day, locale, false) : null;
}

/** How long the stay was: "3 nights", "A day visit", or null without both days. */
export function stayLength(visit: Pick<ItineraryVisit, 'nights'>, t: TFunction): string | null {
  if (visit.nights === null) return null;
  return visit.nights === 0
    ? t('itinerary.dayVisit')
    : t('itinerary.nights', { count: visit.nights });
}

/** A visit's name, or "Pinned place" for a pin the traveller didn't name. */
export function visitName(visit: { name: string | null }, t: TFunction): string {
  return visit.name ?? t('itinerary.unnamedPlace');
}

/** The overview map (ITIN-002): every place visited as a plain pin, no lines; a pin's id names
 * its itinerary and visit. */
export function overviewPins(itineraries: readonly ItinerarySummary[], t: TFunction): PlacePin[] {
  return itineraries.flatMap((itinerary) =>
    itinerary.stops.map((stop) => {
      const name = visitName(stop, t);
      return {
        id: pinId(itinerary.id, stop.id),
        lat: stop.location.lat,
        lng: stop.location.lng,
        title: name,
        badge: null,
        label: t('itinerary.pinA11y', { name, trip: itinerary.title }),
      };
    }),
  );
}

/** One itinerary on the map: its stops numbered in visit order, joined by one line. */
export function routePins(
  itinerary: ItinerarySummary,
  t: TFunction,
): { pins: PlacePin[]; lines: GeoPoint[][] } {
  const pins = itinerary.stops.map((stop, index) => {
    const name = visitName(stop, t);
    return {
      id: pinId(itinerary.id, stop.id),
      lat: stop.location.lat,
      lng: stop.location.lng,
      title: name,
      badge: String(index + 1),
      label: t('itinerary.stopA11y', { number: index + 1, name }),
    };
  });
  return { pins, lines: [itinerary.stops.map((stop) => stop.location)] };
}

/** Map pin ids are at most 64 characters: two UUIDs and a separator fit. */
export function pinId(itineraryId: string, visitId: string): string {
  return `${itineraryId}:${visitId}`;
}

export function fromPinId(id: string): { itineraryId: string; visitId: string } | null {
  const [itineraryId, visitId, ...rest] = id.split(':');
  return itineraryId && visitId && rest.length === 0 ? { itineraryId, visitId } : null;
}
