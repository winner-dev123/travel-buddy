import { setRequestLocale } from 'next-intl/server';
import type { LocaleCode } from '@travelbuddy/i18n';
import { AudioTourView } from '@/features/tours/audio-tour-view';

export default async function TourPage({ params }: { params: Promise<{ locale: LocaleCode; tourId: string }> }) {
  const { locale, tourId } = await params;
  setRequestLocale(locale);
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8">
      <AudioTourView tourId={tourId} />
    </div>
  );
}
