import { cn } from '@travelbuddy/ui';

/**
 * Wordmark: the owner's brand mark (a map pin with a heart and a paper plane, magenta → orange) +
 * "Travel Buddy" in the display face. The mark is transparent and reads on light and dark themes.
 * Source: mobile/assets/brand/logo.png.
 */
export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- 64px static mark; next/image adds nothing here */}
      <img src="/brand/logo-64.png" alt="" width={32} height={32} className="size-8 shrink-0" />
      {compact ? null : (
        <span className="font-display text-xl font-semibold tracking-tight text-foreground">
          Travel<span className="text-primary">Buddy</span>
        </span>
      )}
    </span>
  );
}
