import type { TFunction } from 'i18next';

/** A calendar date ('2026-05-12') as a local date: `new Date(iso)` would be UTC midnight. */
export function localDate(iso: string): Date {
  const [year = 1970, month = 1, day = 1] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** A calendar day in the reader's words: "Saturday, May 24" with the weekday, else "May 24, 2026". */
export function formatDay(iso: string, locale: string, weekday: boolean): string {
  return localDate(iso).toLocaleDateString(
    locale,
    weekday
      ? { weekday: 'long', day: 'numeric', month: 'long' }
      : { day: 'numeric', month: 'short', year: 'numeric' },
  );
}

/** Days from the first to the last day, both included. */
export function dayCount(start: string, end: string): number {
  return Math.round((localDate(end).getTime() - localDate(start).getTime()) / 86_400_000) + 1;
}

/** "1 h 30 min", "2 h" or "45 min". */
export function formatDuration(minutes: number, t: TFunction): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return t('trips.durationHM', { h: hours, m: rest });
  return hours ? t('trips.durationH', { h: hours }) : t('trips.durationM', { m: rest });
}
