'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Alert, Card, Skeleton, Switch } from '@travelbuddy/ui';
import { allowTranslations } from '@/features/feed/translatable-body';
import { browserApi } from '@/lib/api-browser';
import { qk } from '@/lib/query-keys';

/** Settings: the `post_translation` consent behind "Translate" on posts (POST-010, AUTH-009). */
export function TranslationSetting() {
  const t = useTranslations('settings.translation');
  const queryClient = useQueryClient();
  const consents = useQuery({ queryKey: qk.consents(), queryFn: () => browserApi().me.consents() });
  const granted = consents.data?.data.find((c) => c.consent_type === 'post_translation')?.granted === true;

  const save = useMutation({
    mutationFn: (next: boolean) => allowTranslations('settings', next),
    onSettled: () => queryClient.invalidateQueries({ queryKey: qk.consents() }),
  });

  return (
    <Card className="flex flex-col divide-y divide-border">
      <div className="flex items-center justify-between gap-4 p-4">
        <label htmlFor="post-translation" className="flex flex-col">
          <span className="font-semibold">{t('toggle')}</span>
          <span className="text-sm text-muted-foreground">{t('hint')}</span>
        </label>
        {consents.isPending ? (
          <Skeleton className="h-6 w-11 rounded-full" />
        ) : (
          <Switch
            id="post-translation"
            checked={save.isPending ? save.variables : granted}
            disabled={consents.isError || save.isPending}
            onCheckedChange={(v) => save.mutate(v)}
          />
        )}
      </div>
      {consents.isError || save.isError ? (
        <div className="p-4">
          <Alert tone="danger">{t('error')}</Alert>
        </div>
      ) : null}
    </Card>
  );
}
