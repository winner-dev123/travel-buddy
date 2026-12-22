import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';

import { usePaged } from '../api/hooks';
import type { AdminChallengeReward, RewardReviewStatus } from '../api/types';
import { useSession } from '../auth/session';
import {
  Badge,
  Button,
  Dialog,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  LoadMore,
  type Tone,
} from '../components/ui';
import { useI18n } from '../i18n/I18n';
import type { MessageKey } from '../i18n/en';

const FILTERS = ['pending', 'approved', 'rejected', 'all'] as const;
type Filter = (typeof FILTERS)[number];

const TONE: Record<RewardReviewStatus, Tone> = {
  not_required: 'neutral',
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
};

/** Discount and promotional challenge rewards wait for this review before publishing (CHAL-014). */
export function RewardsPage() {
  const { t, dateTime } = useI18n();
  const { api } = useSession();
  const [params, setParams] = useSearchParams();
  const filter: Filter = (FILTERS as readonly string[]).includes(params.get('status') ?? '')
    ? (params.get('status') as Filter)
    : 'pending';
  const [deciding, setDeciding] = useState<{
    reward: AdminChallengeReward;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const list = usePaged(['challenge-rewards', filter], (cursor) =>
    api.challengeRewards(filter, cursor),
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('rewards.title')}</h1>
          <p className="muted">{t('rewards.help')}</p>
        </div>
        <div className="row" role="group" aria-label={t('rewards.filter')}>
          {FILTERS.map((f) => (
            <Button
              key={f}
              small
              variant={f === filter ? 'primary' : 'default'}
              aria-pressed={f === filter}
              onClick={() => setParams({ status: f }, { replace: true })}
            >
              {t(`rewards.filter.${f}`)}
            </Button>
          ))}
        </div>
      </div>

      {list.isPending && <Loading />}
      {list.isError && <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />}
      {list.isSuccess && list.items.length === 0 && <Empty>{t('rewards.empty')}</Empty>}
      {list.items.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('rewards.col.reward')}</th>
                <th>{t('rewards.col.terms')}</th>
                <th>{t('rewards.col.challenge')}</th>
                <th>{t('rewards.col.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.items.map((reward) => (
                <tr key={reward.id}>
                  <td>
                    <strong>{reward.title}</strong>
                    <div className="muted">
                      {t(`rewardType.${reward.reward_type}`)} ·{' '}
                      {t('rewards.quantity', { count: reward.quantity })}
                    </div>
                    {reward.sponsor_name && (
                      <div className="muted">
                        {t('rewards.sponsor', { name: reward.sponsor_name })}
                      </div>
                    )}
                    {reward.description && <p className="pre-wrap">{reward.description}</p>}
                  </td>
                  <td>
                    {reward.eligibility_rules ? (
                      <p className="pre-wrap">{reward.eligibility_rules}</p>
                    ) : (
                      <span className="muted">{t('rewards.noRules')}</span>
                    )}
                    {reward.terms_url && (
                      <a href={reward.terms_url} target="_blank" rel="noopener noreferrer">
                        {t('rewards.termsLink')}
                      </a>
                    )}
                    <div className="muted">{t(`fulfillment.${reward.fulfillment_owner}`)}</div>
                  </td>
                  <td>
                    <strong>{reward.challenge_title}</strong>
                    <div className="muted">
                      {t('rewards.starts', { when: dateTime(reward.challenge_starts_at) })} ·{' '}
                      {t(`challengeStatus.${reward.challenge_status}` as MessageKey)}
                    </div>
                  </td>
                  <td>
                    <Badge tone={TONE[reward.review_status]}>
                      {t(`rewardStatus.${reward.review_status}`)}
                    </Badge>
                  </td>
                  <td>
                    {reward.challenge_status === 'draft' && (
                      <div className="row">
                        {reward.review_status !== 'approved' && (
                          <Button
                            small
                            variant="primary"
                            onClick={() => setDeciding({ reward, decision: 'approved' })}
                          >
                            {t('rewards.approve')}
                          </Button>
                        )}
                        {reward.review_status !== 'rejected' && (
                          <Button
                            small
                            variant="danger"
                            onClick={() => setDeciding({ reward, decision: 'rejected' })}
                          >
                            {t('rewards.reject')}
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <LoadMore
        hasMore={Boolean(list.hasNextPage)}
        loading={list.isFetchingNextPage}
        onClick={() => void list.fetchNextPage()}
      />
      {deciding && (
        <DecisionDialog
          reward={deciding.reward}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
        />
      )}
    </>
  );
}

function DecisionDialog({
  reward,
  decision,
  onClose,
}: {
  reward: AdminChallengeReward;
  decision: 'approved' | 'rejected';
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const review = useMutation({
    mutationFn: () =>
      api.reviewChallengeReward(reward.id, {
        decision,
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['challenge-rewards'] });
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    review.mutate();
  };
  const approving = decision === 'approved';
  return (
    <Dialog
      open
      title={
        approving
          ? t('rewards.approveTitle', { title: reward.title })
          : t('rewards.rejectTitle', { title: reward.title })
      }
      onClose={onClose}
    >
      <form className="stack" onSubmit={submit}>
        <p className="muted">{approving ? t('rewards.approveHelp') : t('rewards.rejectHelp')}</p>
        <Field label={t('rewards.note')} hint={t('rewards.noteHint')}>
          {(props) => (
            <textarea
              {...props}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        {review.isError && <ErrorNotice error={review.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            type="submit"
            variant={approving ? 'primary' : 'danger'}
            disabled={review.isPending}
          >
            {approving ? t('rewards.approve') : t('rewards.reject')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
