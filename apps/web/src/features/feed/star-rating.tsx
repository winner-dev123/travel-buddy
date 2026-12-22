'use client';

import { useTranslations } from 'next-intl';
import { Star } from 'lucide-react';
import { cn } from '@travelbuddy/ui';

const STARS = [1, 2, 3, 4, 5] as const;

/** A review's 1–5 stars, read out as "Rated 4 out of 5". */
export function StarRating({ rating, className }: { rating: number; className?: string }) {
  const t = useTranslations('post');
  return (
    <span role="img" aria-label={t('rating', { rating })} className={cn('inline-flex items-center gap-0.5 text-accent', className)}>
      {STARS.map((n) => (
        <Star key={n} className={cn('size-4', n <= rating ? 'fill-current' : 'text-muted-foreground')} aria-hidden="true" />
      ))}
    </span>
  );
}

/** Composer: pick 1–5 stars (a radio group, so arrow keys work). Required for reviews. */
export function StarRatingInput({ value, onChange }: { value: number | null; onChange: (rating: number) => void }) {
  const t = useTranslations('composer');
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-semibold">{t('ratingLabel')}</legend>
      <div className="flex gap-1">
        {STARS.map((n) => (
          <label key={n} className="cursor-pointer rounded-md p-0.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
            <input type="radio" name="composer-rating" value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" />
            <Star className={cn('size-7 transition-colors', value !== null && n <= value ? 'fill-accent text-accent' : 'text-muted-foreground')} aria-hidden="true" />
            <span className="sr-only">{t('stars', { count: n })}</span>
          </label>
        ))}
      </div>
      {value === null ? (
        <p id="composer-rating-required" className="text-xs font-medium text-warning">
          {t('ratingRequired')}
        </p>
      ) : null}
    </fieldset>
  );
}
