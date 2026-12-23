import { cn } from '@travelbuddy/ui';

/**
 * Wordmark: the owner's brand mark (a map pin with a heart and a paper plane, rust → camel) and
 * their hand-lettered "Travel buddy" script, recoloured to the palette (the same artwork as the
 * app and the staff console). Sources: mobile/assets/brand/logo.png, script-light.png and
 * script-dark.png (614 × 150, transparent).
 *
 * `tone="auto"` follows the theme; `tone="on-dark"` always uses the light-coloured script, for
 * surfaces that stay dark in both themes (the admin sidebar).
 */
export function Logo({ className, tone = 'auto' }: { className?: string; tone?: 'auto' | 'on-dark' }) {
  const script = 'h-8 w-auto shrink-0';
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {/* eslint-disable @next/next/no-img-element -- small static artwork; next/image adds nothing here */}
      <img src="/brand/logo-64.png" alt="" width={32} height={32} className="size-8 shrink-0" />
      {tone === 'on-dark' ? (
        <img src="/brand/script-dark.png" alt="Travel Buddy" width={131} height={32} className={script} />
      ) : (
        <>
          <img src="/brand/script-light.png" alt="Travel Buddy" width={131} height={32} className={cn(script, 'dark:hidden')} />
          <img src="/brand/script-dark.png" alt="Travel Buddy" width={131} height={32} className={cn(script, 'hidden dark:block')} />
        </>
      )}
      {/* eslint-enable @next/next/no-img-element */}
    </span>
  );
}
