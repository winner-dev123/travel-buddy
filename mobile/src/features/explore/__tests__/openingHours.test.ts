import type { OpeningDay } from '../api';
import { formatTime, hoursStatus, placeClock, weekdayName } from '../openingHours';

const NAMES = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'] as const;
const week = (...days: [string, string][][]): OpeningDay[] =>
  NAMES.map((day, index) => ({
    day,
    intervals: (days[index] ?? []).map(([opens, closes]) => ({ opens, closes })),
  }));
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return { day, minutes: h! * 60 + m! };
};
// FIFA Museum: Mo off; Tu-Su 10:00-18:00
const museum = week(
  [],
  ...Array.from({ length: 6 }, () => [['10:00', '18:00']] as [string, string][]),
);

describe('hoursStatus', () => {
  it('is open with the closing time, or closed with the next opening', () => {
    expect(hoursStatus(museum, at(1, '12:30'))).toEqual({ kind: 'open', closes: '18:00' });
    expect(hoursStatus(museum, at(1, '09:59'))).toEqual({
      kind: 'closed',
      next: { inDays: 0, day: 1, opens: '10:00' },
    });
    expect(hoursStatus(museum, at(1, '18:00'))).toEqual({
      kind: 'closed',
      next: { inDays: 1, day: 2, opens: '10:00' },
    });
    // Sunday evening: closed on Monday, so it opens on Tuesday.
    expect(hoursStatus(museum, at(6, '19:00'))).toEqual({
      kind: 'closed',
      next: { inDays: 2, day: 1, opens: '10:00' },
    });
  });

  it('follows hours past midnight into the next day, also from Sunday into Monday', () => {
    const bar = week(
      [],
      [],
      [],
      [],
      [['18:00', '02:00']],
      [['18:00', '02:00']],
      [['18:00', '02:00']],
    );
    expect(hoursStatus(bar, at(5, '01:30'))).toEqual({ kind: 'open', closes: '02:00' });
    expect(hoursStatus(bar, at(0, '01:00'))).toEqual({ kind: 'open', closes: '02:00' });
    expect(hoursStatus(bar, at(0, '03:00')).kind).toBe('closed');
  });

  it('joins back-to-back days and knows when a place never closes', () => {
    const always = week(
      ...Array.from({ length: 7 }, () => [['00:00', '24:00']] as [string, string][]),
    );
    expect(hoursStatus(always, at(3, '04:00'))).toEqual({ kind: 'open', closes: null });
    const weekend = week([], [], [], [], [], [['00:00', '24:00']], [['00:00', '20:00']]);
    expect(hoursStatus(weekend, at(5, '23:00'))).toEqual({ kind: 'open', closes: '20:00' });
    expect(hoursStatus(week(), at(2, '10:00'))).toEqual({ kind: 'closed', next: null });
  });
});

describe('placeClock', () => {
  it('reads the place time zone, not the phone one', () => {
    // 2026-12-29 09:30 UTC is a Tuesday, 10:30 in Zurich and 06:30 in São Paulo.
    const now = new Date(Date.UTC(2026, 11, 29, 9, 30));
    expect(placeClock('Europe/Zurich', now)).toEqual({ day: 1, minutes: 10 * 60 + 30 });
    expect(placeClock('America/Sao_Paulo', now)).toEqual({ day: 1, minutes: 6 * 60 + 30 });
    expect(placeClock('Not/AZone', now)).toBeNull();
  });
});

describe('formatting', () => {
  it('uses the reader’s clock style and week day names', () => {
    expect(formatTime('18:00', 'en')).toMatch(/^6:00\sPM$/);
    expect(formatTime('18:00', 'pt-BR')).toBe('18:00');
    expect(formatTime('24:00', 'de')).toMatch(/^0?0:00$/); // midnight
    expect(weekdayName(0, 'en')).toBe('Monday');
    expect(weekdayName(1, 'pt-BR')).toBe('terça-feira');
  });
});
