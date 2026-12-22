import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import type { ContentStatus } from '../../api/content';
import { ApiError } from '../../api/http';
import { Button, Dialog, ErrorNotice } from '../../components/ui';
import { useI18n } from '../../i18n/I18n';
import { ProblemList } from './shared';

type Action = 'publish' | 'unpublish' | 'version' | 'discard';

/**
 * Publish, unpublish, start a new version or discard a draft. Each runs with the console's work
 * reason as the audit justification. `onChanged` receives the updated item (none after a discard).
 */
export function Lifecycle<T extends { id: string }>({
  status,
  listPath,
  detailPath,
  publish,
  unpublish,
  newVersion,
  discard,
  onChanged,
}: {
  status: ContentStatus;
  listPath: string;
  detailPath: (id: string) => string;
  publish: () => Promise<T>;
  unpublish: () => Promise<T>;
  newVersion: () => Promise<T>;
  discard: () => Promise<void>;
  onChanged: (item: T | null) => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState<Action | null>(null);
  const run = useMutation({
    mutationFn: async (action: Action): Promise<T | null> => {
      if (action === 'publish') return publish();
      if (action === 'unpublish') return unpublish();
      if (action === 'version') return newVersion();
      await discard();
      return null;
    },
    onSuccess: (item, action) => {
      setConfirming(null);
      onChanged(item);
      if (action === 'discard') navigate(listPath);
      else if (action === 'version' && item) navigate(detailPath(item.id));
    },
    onError: () => setConfirming(null),
  });
  const ask = (action: Action) => {
    run.reset();
    setConfirming(action);
  };
  const confirmText: Record<Action, string> = {
    publish: t('content.confirmPublish'),
    unpublish: t('content.confirmUnpublish'),
    version: t('content.confirmVersion'),
    discard: t('content.confirmDiscard'),
  };
  const listed = run.error instanceof ApiError && run.error.problemErrors.length > 0;
  return (
    <div className="stack">
      <div className="row">
        {status === 'draft' && (
          <>
            <Button variant="primary" onClick={() => ask('publish')} disabled={run.isPending}>
              {t('content.publish')}
            </Button>
            <Button variant="danger" onClick={() => ask('discard')} disabled={run.isPending}>
              {t('content.discard')}
            </Button>
          </>
        )}
        {status === 'published' && (
          <Button variant="danger" onClick={() => ask('unpublish')} disabled={run.isPending}>
            {t('content.unpublish')}
          </Button>
        )}
        {status !== 'draft' && (
          <Button onClick={() => ask('version')} disabled={run.isPending}>
            {t('content.newVersion')}
          </Button>
        )}
      </div>
      {run.isError && (listed ? <ProblemList error={run.error} /> : <ErrorNotice error={run.error} />)}
      <Dialog open={confirming !== null} title={t('content.confirmTitle')} onClose={() => setConfirming(null)}>
        {confirming && (
          <div className="stack">
            <p>{confirmText[confirming]}</p>
            <div className="dialog-actions">
              <Button onClick={() => setConfirming(null)}>{t('common.cancel')}</Button>
              <Button
                variant={confirming === 'discard' || confirming === 'unpublish' ? 'danger' : 'primary'}
                disabled={run.isPending}
                onClick={() => run.mutate(confirming)}
              >
                {t('content.confirm')}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
