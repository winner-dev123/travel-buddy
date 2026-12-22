import { cn } from '@travelbuddy/ui';

/**
 * Wordmark: the owner's brand mark (two travellers over mountains, in gold) + "Travel Buddy" in the
 * display face. The mark has a light-theme variant (gold + bronze) and a dark-theme one (gold + ivory),
 * swapped by the theme attribute so neither flashes. Sources: mobile/assets/brand/logo*.png.
 */
export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- 64px static mark; next/image adds nothing here */}
      <img src="/brand/logo-light-64.png" alt="" width={32} height={32} className="size-8 shrink-0 dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element -- see above */}
      <img src="/brand/logo-dark-64.png" alt="" width={32} height={32} className="hidden size-8 shrink-0 dark:block" />
      {compact ? null : (
        <span className="font-display text-xl font-semibold tracking-tight text-foreground">
          Travel<span className="text-primary">Buddy</span>
        </span>
      )}
    </span>
  );
}
