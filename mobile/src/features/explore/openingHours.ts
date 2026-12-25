import type { OpeningDay } from './api';

const DAY = 24 * 60;
const WEEK = 7 * DAY;
const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The place's local week day (0 = Monday) and minute of the day, or null without time zone data. */
export function placeClock(
  timeZone: string,
  now: Date = new Date(),
): { day: number; minutes: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const day = SHORT_DAYS.indexOf(part('weekday'));
    const hour = Number(part('hour'));
    const minute = Number(part('minute'));
    if (day < 0 || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    return { day, minutes: (hour % 24) * 60 + minute };
  } catch {
    return null;
  }
}

export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

/** Each interval as [start, end) minutes from Monday 00:00, past-midnight ends on the next day. */
function spans(week: OpeningDay[]): [number, number][] {
  const result: [number, number][] = [];
  week.forEach((day, index) => {
    for (const { opens, closes } of day.intervals) {
      const start = index * DAY + toMinutes(opens);
      let end = index * DAY + toMinutes(closes);
      if (end <= start) end += DAY;
      result.push([start, end]);
    }
  });
  return result.sort((a, b) => a[0] - b[0]);
}

export type HoursStatus =
  | { kind: 'open'; closes: string | null } // null: open around the clock
  | { kind: 'closed'; next: { inDays: number; day: number; opens: string } | null };

const clockTime = (minutes: number) => {
  const m = ((minutes % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Whether the place is open at `clock`, when it closes, or when it opens next. */
export function hoursStatus(
  week: OpeningDay[],
  clock: { day: number; minutes: number },
): HoursStatus {
  const now = clock.day * DAY + clock.minutes;
  // Last week's and next week's copies cover Sunday nights and openings after Sunday.
  const all = spans(week).flatMap(([s, e]) => [
    [s - WEEK, e - WEEK] as [number, number],
    [s, e] as [number, number],
    [s + WEEK, e + WEEK] as [number, number],
  ]);
  all.sort((a, b) => a[0] - b[0]);
  const current = all.find(([s, e]) => s <= now && now < e);
  if (current) {
    let end = current[1];
    for (;;) {
      const next = all.find(([s, e]) => s <= end && e > end);
      if (!next) break;
      end = next[1];
      if (end - now >= WEEK) return { kind: 'open', closes: null };
    }
    return { kind: 'open', closes: clockTime(end) };
  }
  const upcoming = all.find(([s]) => s > now);
  if (!upcoming) return { kind: 'closed', next: null };
  const startDay = Math.floor(upcoming[0] / DAY);
  return {
    kind: 'closed',
    next: {
      inDays: startDay - clock.day,
      day: ((startDay % 7) + 7) % 7,
      opens: clockTime(upcoming[0]),
    },
  };
}

/** "10:00" in the reader's clock style ("10:00 AM" in English, "10:00" elsewhere). */
export function formatTime(time: string, locale: string): string {
  const minutes = toMinutes(time) % DAY;
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2024, 0, 1, Math.floor(minutes / 60), minutes % 60)));
  } catch {
    return time;
  }
}

/** The week day's name in the reader's language (0 = Monday). */
export function weekdayName(day: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2024, 0, 1 + day)), // 1 January 2024 was a Monday
    );
  } catch {
    return SHORT_DAYS[day] ?? '';
  }
}
