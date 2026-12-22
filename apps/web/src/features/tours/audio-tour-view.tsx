'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Headphones, Lock, MapPin } from 'lucide-react';
import { isApiError } from '@travelbuddy/api-client';
import { Button, Card, EmptyState, Skeleton } from '@travelbuddy/ui';
import { Link } from '@/i18n/navigation';
import { browserApi } from '@/lib/api-browser';
import { destinationHref } from '@/lib/paths';

const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

/**
 * An audio tour (GUIDE-005): every stop with a player and its transcript. Location triggers run on
 * the phone only (geofences are evaluated on device), so the web plays stops on request.
 */
export function AudioTourView({ tourId }: { tourId: string }) {
  const t = useTranslations('tourPage');
  const tour = useQuery({ queryKey: ['audio-tour', tourId], queryFn: () => browserApi().audioTours.get(tourId), retry: false });

  if (tour.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (tour.isError) {
    const e = tour.error;
    if (isApiError(e) && e.code === 'entitlement_required') {
      return (
        <EmptyState
          icon={<Lock />}
          title={t('premiumTitle')}
          description={t('premiumBody')}
          action={
            <Button asChild>
              <Link href="/membership">{t('premiumCta')}</Link>
            </Button>
          }
        />
      );
    }
    const missing = isApiError(e) && e.status === 404;
    return <EmptyState icon={<Headphones />} title={missing ? t('notFoundTitle') : t('unavailableTitle')} description={missing ? t('notFoundBody') : t('unavailableBody')} />;
  }

  const data = tour.data;
  return (
    <article aria-labelledby="tour-title" className="flex flex-col gap-6" lang={data.locale}>
      <header className="flex flex-col gap-2">
        <Link href={destinationHref(data.destination.path)} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-primary">
          <MapPin className="size-4" aria-hidden="true" />
          {data.destination.name}
        </Link>
        <h1 id="tour-title" className="font-display text-3xl font-semibold">
          {data.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t('meta', { stops: data.stops.length, minutes: minutes(data.total_duration_s) })}</p>
      </header>
      <p className="leading-relaxed">{data.description}</p>
      <p className="text-sm text-muted-foreground">{t('onDeviceHint')}</p>

      <ol className="flex flex-col gap-4">
        {[...data.stops]
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((stop, i) => (
            <li key={stop.id}>
              <Card className="flex flex-col gap-3 p-5">
                <div className="flex items-start gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-strong" aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className="flex flex-col">
                    <h2 className="font-semibold">{stop.title}</h2>
                    <p className="text-xs text-muted-foreground">
                      {stop.place.name} · {t('stopMinutes', { minutes: minutes(stop.duration_s) })}
                    </p>
                  </div>
                </div>
                {stop.audio.status === 'ready' && stop.audio.url ? (
                  <audio controls preload="none" src={stop.audio.url} className="w-full" aria-label={t('play', { title: stop.title })} />
                ) : (
                  <p className="text-sm text-muted-foreground">{t('audioUnavailable')}</p>
                )}
                {stop.transcript ? (
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold text-primary">{t('transcript')}</summary>
                    <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{stop.transcript}</p>
                  </details>
                ) : null}
              </Card>
            </li>
          ))}
      </ol>
      <p className="text-xs text-muted-foreground">{t('license', { license: data.content_license })}</p>
    </article>
  );
}
