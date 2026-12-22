import { setRequestLocale } from 'next-intl/server';
import type { LocaleCode } from '@travelbuddy/i18n';
import { GroupCardView } from '@/features/groups/group-card-view';

export default async function GroupPage({ params }: { params: Promise<{ locale: LocaleCode; groupId: string }> }) {
  const { locale, groupId } = await params;
  setRequestLocale(locale);
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8">
      <GroupCardView groupId={groupId} />
    </div>
  );
}
