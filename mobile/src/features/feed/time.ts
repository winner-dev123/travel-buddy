import type { TFunction } from 'i18next';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago something was published, compact ("2 h ago"): up to a week, then the date.
 * Hand-written units rather than `Intl.RelativeTimeFormat`, which Hermes does not ship.
 */
export function timeAgo(iso: string, t: TFunction, locale: string, now: number = Date.now()) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE) return t('post.ago.now');
  if (elapsed < HOUR) return t('post.ago.minutes', { count: Math.floor(elapsed / MINUTE) });
  if (elapsed < DAY) return t('post.ago.hours', { count: Math.floor(elapsed / HOUR) });
  if (elapsed < 7 * DAY) return t('post.ago.days', { count: Math.floor(elapsed / DAY) });
  const date = new Date(then);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}
