import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';

import { usePaged } from '../api/hooks';
import type { EditorialMedia, EditorialRights } from '../api/types';
import { useSession } from '../auth/session';
import { Badge, Button, Dialog, Empty, ErrorNotice, Field, Loading, LoadMore } from '../components/ui';
import { useI18n } from '../i18n/I18n';

const RIGHTS: EditorialRights[] = ['pending', 'verified', 'all'];

/** Editorial images (destination covers): check the licence, then verify or take down (DEST-007). */
export function EditorialMediaPage() {
  const { t, dateTime } = useI18n();
  const { api } = useSession();
  const [params, setParams] = useSearchParams();
  const rights = (RIGHTS as string[]).includes(params.get('rights') ?? '')
    ? (params.get('rights') as EditorialRights)
    : 'pending';
  const [verifying, setVerifying] = useState<EditorialMedia | null>(null);
  const [revoking, setRevoking] = useState<EditorialMedia | null>(null);
  const list = usePaged(['editorial-media', rights], (cursor) => api.editorialMedia(rights, cursor));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('media.title')}</h1>
          <p className="muted">{t('media.help')}</p>
        </div>
        <div className="row" role="group" aria-label={t('media.rights')}>
          {RIGHTS.map((r) => (
            <Button
              key={r}
              small
              variant={r === rights ? 'primary' : 'default'}
              aria-pressed={r === rights}
              onClick={() => setParams({ rights: r }, { replace: true })}
            >
              {t(`media.rights.${r}`)}
            </Button>
          ))}
        </div>
      </div>

      {list.isPending && <Loading />}
      {list.isError && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}
      {list.isSuccess && list.items.length === 0 && <Empty>{t('media.empty')}</Empty>}
      {list.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('media.col.image')}</th>
                <th>{t('media.col.credit')}</th>
                <th>{t('media.col.status')}</th>
                <th>{t('media.col.uploaded')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.items.map((item) => {
                const live = item.status !== 'deleted' && item.status !== 'rejected';
                return (
                  <tr key={item.id}>
                    <td>
                      {item.ref?.url ? (
                        <img className="thumb" src={item.ref.url} alt={item.ref.alt_text || item.attribution.text} />
                      ) : (
                        <span className="muted">{t('media.noPreview')}</span>
                      )}
                      <div className="mono muted">{item.id.slice(0, 8)}</div>
                    </td>
                    <td>
                      <strong>{item.attribution.text}</strong>
                      <div className="muted">{item.attribution.license}</div>
                      {item.attribution.url && (
                        <a href={item.attribution.url} target="_blank" rel="noopener noreferrer">
                          {t('media.source')}
                        </a>
                      )}
                    </td>
                    <td>
                      <RightsBadge item={item} />
                    </td>
                    <td>{dateTime(item.created_at)}</td>
                    <td>
                      {live && (
                        <div className="row">
                          <Button small disabled={item.status !== 'ready'} onClick={() => setVerifying(item)}>
                            {item.rights_verified_at ? t('media.editCredit') : t('media.verify')}
                          </Button>
                          <Button small variant="danger" onClick={() => setRevoking(item)}>
                            {t('media.revoke')}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <LoadMore
        hasMore={Boolean(list.hasNextPage)}
        loading={list.isFetchingNextPage}
        onClick={() => void list.fetchNextPage()}
      />
      {verifying && <VerifyDialog item={verifying} onClose={() => setVerifying(null)} />}
      {revoking && <RevokeDialog item={revoking} onClose={() => setRevoking(null)} />}
    </>
  );
}

function RightsBadge({ item }: { item: EditorialMedia }) {
  const { t, dateTime } = useI18n();
  if (item.status === 'deleted') return <Badge>{t('media.status.takenDown')}</Badge>;
  if (item.status === 'rejected') return <Badge tone="danger">{t('media.status.rejected')}</Badge>;
  if (item.rights_verified_at) {
    return (
      <span className="stack">
        <Badge tone="success">{t('media.status.verified')}</Badge>
        <span className="muted">{dateTime(item.rights_verified_at)}</span>
      </span>
    );
  }
  if (item.status !== 'ready') return <Badge tone="info">{t('media.status.processing')}</Badge>;
  return <Badge tone="warning">{t('media.status.pending')}</Badge>;
}

function useSetRights(id: string, onDone: () => void) {
  const { api } = useSession();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.setEditorialRights>[1]) => api.setEditorialRights(id, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['editorial-media'] });
      void queryClient.invalidateQueries({ queryKey: ['destinations'] });
      onDone();
    },
  });
}

/** Check the credit (author, licence, source) and verify the rights. */
function VerifyDialog({ item, onClose }: { item: EditorialMedia; onClose: () => void }) {
  const { t } = useI18n();
  const verify = useSetRights(item.id, onClose);
  const [credit, setCredit] = useState(item.attribution.text);
  const [license, setLicense] = useState(item.attribution.license);
  const [source, setSource] = useState(item.attribution.url ?? '');
  const sourceValid = source.trim() === '' || /^https?:\/\/\S+$/.test(source.trim());
  const valid = credit.trim().length > 0 && license.trim().length > 0 && sourceValid;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    verify.mutate({
      verified: true,
      attribution: { text: credit.trim(), license: license.trim(), url: source.trim() || null },
    });
  };
  return (
    <Dialog open title={t('media.verifyTitle')} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="muted">{t('media.verifyHelp')}</p>
        <Field label={t('media.credit')} hint={t('media.creditHint')}>
          {(props) => (
            <input {...props} required maxLength={300} value={credit} onChange={(e) => setCredit(e.target.value)} />
          )}
        </Field>
        <Field label={t('media.license')}>
          {(props) => (
            <input {...props} required maxLength={100} value={license} onChange={(e) => setLicense(e.target.value)} />
          )}
        </Field>
        <Field label={t('media.sourceUrl')} error={sourceValid ? undefined : t('media.sourceInvalid')}>
          {(props) => (
            <input {...props} type="url" maxLength={2000} value={source} onChange={(e) => setSource(e.target.value)} />
          )}
        </Field>
        {verify.isError && <ErrorNotice error={verify.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={!valid || verify.isPending}>
            {t('media.verify')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A takedown: the stored image is deleted and every cover using it disappears. */
function RevokeDialog({ item, onClose }: { item: EditorialMedia; onClose: () => void }) {
  const { t } = useI18n();
  const revoke = useSetRights(item.id, onClose);
  return (
    <Dialog open title={t('media.revokeTitle')} onClose={onClose}>
      <div className="stack">
        <p>{t('media.revokeHelp')}</p>
        <p className="muted">{item.attribution.text}</p>
        {revoke.isError && <ErrorNotice error={revoke.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" disabled={revoke.isPending} onClick={() => revoke.mutate({ verified: false })}>
            {t('media.revoke')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
