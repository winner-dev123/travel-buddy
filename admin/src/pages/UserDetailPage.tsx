import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';

import { usePaged } from '../api/hooks';
import {
  PLATFORM_ROLES,
  REPORT_REASONS,
  type AdminUser,
  type AdminWallet,
  type CoinEntry,
  type PlatformRole,
} from '../api/types';
import { useSession } from '../auth/session';
import {
  AccountStatusBadge,
  Badge,
  Button,
  Card,
  Dialog,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  LoadMore,
  TransactionStatusBadge,
} from '../components/ui';
import { useI18n } from '../i18n/I18n';

const SUSPEND_DAYS = [1, 3, 7, 30, 0];
const NOTE_MAX = 140;
const ADJUST_MAX = 1_000_000;

export function UserDetailPage() {
  const { id = '' } = useParams();
  const { t, date, dateTime, money } = useI18n();
  const { api, can } = useSession();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'suspend' | 'reinstate' | 'grant' | 'coins' | 'delete' | null>(null);

  const user = useQuery({ queryKey: ['user', id], queryFn: () => api.user(id) });
  const grants = useQuery({
    queryKey: ['grants', id],
    queryFn: () => api.grants(id),
    enabled: can('entitlements.grant'),
  });
  const payments = usePaged(
    ['transactions', { user_id: id }],
    (cursor) => api.transactions({ user_id: id }, cursor),
    can('entitlements.grant'),
  );
  const wallet = useQuery({
    queryKey: ['wallet', id],
    queryFn: () => api.wallet(id),
    enabled: can('entitlements.grant'),
  });
  const history = usePaged(
    ['actions', 'user', id],
    (cursor) => api.actions('user', id, cursor),
    can('moderation.actions.read'),
  );
  const privacy = usePaged(
    ['data-requests', { user_id: id, state: 'all' }],
    (cursor) => api.dataRequests({ user_id: id, state: 'all' }, cursor),
    can('privacy.requests.manage'),
  );

  const setUser = (updated: AdminUser) => {
    queryClient.setQueryData(['user', id], updated);
    void queryClient.invalidateQueries({ queryKey: ['users'] });
    void queryClient.invalidateQueries({ queryKey: ['actions', 'user', id] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
  };
  const revoke = useMutation({
    mutationFn: (grantId: string) => api.revokeGrant(grantId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['grants', id] }),
  });
  const role = useMutation({
    mutationFn: ({ name, give }: { name: PlatformRole; give: boolean }) =>
      give ? api.assignRole(id, name) : api.removeRole(id, name),
    onSuccess: setUser,
  });

  if (user.isPending) return <Loading />;
  if (user.isError) return <ErrorNotice error={user.error} onRetry={() => void user.refetch()} />;
  const u = user.data;
  const restricted = u.status === 'suspended' || u.status === 'deactivated';

  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/users">← {t('users.title')}</Link>
          <h1>{u.display_name}</h1>
          <div className="row">
            <span className="muted">@{u.handle}</span>
            <AccountStatusBadge status={u.status} />
            {u.roles.map((r) => (
              <Badge key={r} tone="accent">
                {t(`role.${r}`)}
              </Badge>
            ))}
          </div>
        </div>
        {can('users.suspend') && (
          <div className="row">
            {u.status === 'active' && (
              <Button variant="danger" onClick={() => setDialog('suspend')}>
                {t('user.suspend')}
              </Button>
            )}
            {restricted && <Button onClick={() => setDialog('reinstate')}>{t('user.reinstate')}</Button>}
          </div>
        )}
      </div>

      <div className="two-col">
        <div className="stack">
          {can('entitlements.grant') && (
            <Card
              title={t('user.premium')}
              actions={
                u.status === 'active' && (
                  <Button small variant="primary" onClick={() => setDialog('grant')}>
                    {t('user.givePremium')}
                  </Button>
                )
              }
            >
              {grants.isPending && <Loading />}
              {grants.isError && <ErrorNotice error={grants.error} />}
              {grants.data && grants.data.data.length === 0 && <Empty>{t('user.noGrants')}</Empty>}
              {grants.data?.data.map((grant) => (
                <div key={grant.id} className="row spread">
                  <span>
                    <strong>Premium</strong>{' '}
                    {grant.ends_at ? t('user.until', { date: date(grant.ends_at) }) : ''}
                  </span>
                  {grant.revoked_at ? (
                    <Badge>{t('user.revoked')}</Badge>
                  ) : (
                    <Button small onClick={() => revoke.mutate(grant.id)} disabled={revoke.isPending}>
                      {t('user.revoke')}
                    </Button>
                  )}
                </div>
              ))}
              {revoke.isError && <ErrorNotice error={revoke.error} />}
            </Card>
          )}

          {can('entitlements.grant') && (
            <Card
              title={t('user.coins')}
              actions={
                <Button small onClick={() => setDialog('coins')} disabled={!wallet.data}>
                  {t('user.adjustCoins')}
                </Button>
              }
            >
              {wallet.isPending && <Loading />}
              {wallet.isError && <ErrorNotice error={wallet.error} onRetry={() => void wallet.refetch()} />}
              {wallet.data && <WalletSummary wallet={wallet.data} />}
            </Card>
          )}

          {can('entitlements.grant') && (
            <Card title={t('user.payments')}>
              {payments.isPending && <Loading />}
              {payments.isError && <ErrorNotice error={payments.error} />}
              {payments.isSuccess && payments.items.length === 0 && <Empty>{t('user.noPayments')}</Empty>}
              {payments.items.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('billing.col.when')}</th>
                        <th>{t('billing.col.product')}</th>
                        <th className="num">{t('billing.col.amount')}</th>
                        <th>{t('billing.col.provider')}</th>
                        <th>{t('billing.col.status')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.items.map((tx) => (
                        <tr key={tx.id}>
                          <td>{dateTime(tx.occurred_at)}</td>
                          <td>
                            {t(`txKind.${tx.kind}`)}
                            {tx.product?.title ? ` · ${tx.product.title}` : ''}
                          </td>
                          <td className="num">
                            {tx.amount_minor !== null && tx.currency ? money(tx.amount_minor, tx.currency) : '—'}
                          </td>
                          <td>
                            {t(`provider.${tx.provider}`)}
                            {tx.environment === 'sandbox' && <> <Badge tone="warning">{t('billing.test')}</Badge></>}
                          </td>
                          <td>
                            <TransactionStatusBadge status={tx.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <LoadMore
                hasMore={Boolean(payments.hasNextPage)}
                loading={payments.isFetchingNextPage}
                onClick={() => void payments.fetchNextPage()}
              />
            </Card>
          )}

          {can('moderation.actions.read') && (
            <Card title={t('user.history')}>
              {history.isPending && <Loading />}
              {history.isError && <ErrorNotice error={history.error} />}
              {history.isSuccess && history.items.length === 0 && <Empty>{t('user.noHistory')}</Empty>}
              {history.items.map((action) => (
                <div key={action.id} className="row spread">
                  <span>
                    <strong>{t(`action.${action.action}`)}</strong> · {action.reason_code}
                    {action.notes ? ` · ${action.notes}` : ''}
                  </span>
                  <span className="muted">{dateTime(action.created_at)}</span>
                </div>
              ))}
            </Card>
          )}

          {can('privacy.requests.manage') && (
            <Card
              title={t('user.privacy')}
              actions={
                // Staff accounts lose their role first, and a locked account is reinstated first.
                u.status === 'active' &&
                u.roles.length === 0 && (
                  <Button small variant="danger" onClick={() => setDialog('delete')}>
                    {t('user.deleteAccount')}
                  </Button>
                )
              }
            >
              {privacy.isPending && <Loading />}
              {privacy.isError && <ErrorNotice error={privacy.error} />}
              {privacy.isSuccess && privacy.items.length === 0 && <Empty>{t('user.noPrivacy')}</Empty>}
              {privacy.items.map((request) => (
                <div key={request.id} className="row spread">
                  <span>
                    <strong>{t(`dataKind.${request.kind}`)}</strong> · {t(`dataStatus.${request.status}`)}
                    {request.overdue && <> <Badge tone="danger">{t('privacy.overdue')}</Badge></>}
                  </span>
                  <span className="muted">{dateTime(request.requested_at)}</span>
                </div>
              ))}
            </Card>
          )}
        </div>

        <div className="stack">
          <Card>
            <dl className="facts">
              <dt>{t('user.email')}</dt>
              <dd className="mono">{u.email ?? '—'}</dd>
              <dt>{t('user.joined')}</dt>
              <dd>{date(u.created_at)}</dd>
              <dt>{t('user.lastActive')}</dt>
              <dd>{u.last_active_on ? date(u.last_active_on) : t('common.never')}</dd>
              <dt>{t('user.openReports')}</dt>
              <dd>{u.open_report_count}</dd>
              <dt>{t('user.actions')}</dt>
              <dd>{u.moderation_action_count}</dd>
              {u.suspended_until && (
                <>
                  <dt>{t('user.suspendedUntil')}</dt>
                  <dd>{dateTime(u.suspended_until)}</dd>
                </>
              )}
              <dt>ID</dt>
              <dd className="mono">{u.id}</dd>
            </dl>
          </Card>

          {can('roles.assign') && (
            <Card title={t('user.roles')}>
              <p className="muted">{t('user.rolesHelp')}</p>
              {PLATFORM_ROLES.map((name) => {
                const has = u.roles.includes(name);
                return (
                  <label key={name} className="choice">
                    <input
                      type="checkbox"
                      checked={has}
                      disabled={role.isPending || (!has && u.status !== 'active')}
                      onChange={() => role.mutate({ name, give: !has })}
                    />
                    {t(`role.${name}`)}
                  </label>
                );
              })}
              {role.isError && <ErrorNotice error={role.error} />}
            </Card>
          )}
        </div>
      </div>

      <SuspendDialog user={u} open={dialog === 'suspend'} onClose={() => setDialog(null)} onDone={setUser} />
      <ReinstateDialog user={u} open={dialog === 'reinstate'} onClose={() => setDialog(null)} onDone={setUser} />
      {wallet.data && (
        <AdjustCoinsDialog
          wallet={wallet.data}
          open={dialog === 'coins'}
          onClose={() => setDialog(null)}
          onDone={(updated) => queryClient.setQueryData(['wallet', id], updated)}
        />
      )}
      <DeleteDialog
        userId={u.id}
        open={dialog === 'delete'}
        onClose={() => setDialog(null)}
        onDone={() => {
          void queryClient.invalidateQueries({ queryKey: ['user', id] });
          void queryClient.invalidateQueries({ queryKey: ['users'] });
          void queryClient.invalidateQueries({ queryKey: ['data-requests'] });
          void queryClient.invalidateQueries({ queryKey: ['overview'] });
        }}
      />
      <GrantDialog
        userId={u.id}
        open={dialog === 'grant'}
        onClose={() => setDialog(null)}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['grants', id] })}
      />
    </>
  );
}

function SuspendDialog({
  user,
  open,
  onClose,
  onDone,
}: {
  user: AdminUser;
  open: boolean;
  onClose: () => void;
  onDone: (user: AdminUser) => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const [reason, setReason] = useState<string>('harassment');
  const [notes, setNotes] = useState('');
  const [days, setDays] = useState(7);
  const suspend = useMutation({
    mutationFn: () =>
      api.suspend(user.id, {
        reason_code: reason,
        notes: notes.trim(),
        until: days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : null,
      }),
    onSuccess: (updated) => {
      onDone(updated);
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    suspend.mutate();
  };
  return (
    <Dialog open={open} title={t('suspend.title')} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="notice warning">{t('suspend.warning')}</div>
        <Field label={t('suspend.reason')}>
          {(props) => (
            <select {...props} value={reason} onChange={(e) => setReason(e.target.value)}>
              {REPORT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`reportReason.${r}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('suspend.for')}>
          {(props) => (
            <select {...props} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {SUSPEND_DAYS.map((d) => (
                <option key={d} value={d}>
                  {d === 0 ? t('resolve.untilLifted') : t('resolve.days', { count: d })}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('suspend.notes')}>
          {(props) => (
            <textarea
              {...props}
              required
              minLength={3}
              maxLength={2000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
        </Field>
        {suspend.isError && <ErrorNotice error={suspend.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="danger" disabled={suspend.isPending || notes.trim().length < 3}>
            {t('suspend.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ReinstateDialog({
  user,
  open,
  onClose,
  onDone,
}: {
  user: AdminUser;
  open: boolean;
  onClose: () => void;
  onDone: (user: AdminUser) => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const [notes, setNotes] = useState('');
  const reinstate = useMutation({
    mutationFn: () => api.reinstate(user.id, notes.trim()),
    onSuccess: (updated) => {
      onDone(updated);
      onClose();
    },
  });
  return (
    <Dialog open={open} title={t('reinstate.title')} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          reinstate.mutate();
        }}
      >
        <Field label={t('reinstate.notes')}>
          {(props) => (
            <textarea
              {...props}
              required
              minLength={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
        </Field>
        {reinstate.isError && <ErrorNotice error={reinstate.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={reinstate.isPending || notes.trim().length < 3}>
            {t('reinstate.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteDialog({
  userId,
  open,
  onClose,
  onDone,
}: {
  userId: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const [channel, setChannel] = useState<'email' | 'other'>('email');
  const [details, setDetails] = useState('');
  const schedule = useMutation({
    mutationFn: () => api.recordDeletionRequest(userId, { channel, details: details.trim() }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  return (
    <Dialog open={open} title={t('deleteAccount.title')} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          schedule.mutate();
        }}
      >
        <div className="notice warning">{t('deleteAccount.warning')}</div>
        <Field label={t('deleteAccount.channel')}>
          {(props) => (
            <select {...props} value={channel} onChange={(e) => setChannel(e.target.value as 'email' | 'other')}>
              <option value="email">{t('channel.email')}</option>
              <option value="other">{t('channel.other')}</option>
            </select>
          )}
        </Field>
        <Field label={t('deleteAccount.details')}>
          {(props) => (
            <textarea
              {...props}
              required
              minLength={3}
              maxLength={2000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          )}
        </Field>
        {schedule.isError && <ErrorNotice error={schedule.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="danger" disabled={schedule.isPending || details.trim().length < 3}>
            {t('deleteAccount.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function GrantDialog({
  userId,
  open,
  onClose,
  onDone,
}: {
  userId: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState('');
  const grant = useMutation({
    mutationFn: () =>
      api.grant(userId, {
        entitlement_key: 'premium',
        ends_at: new Date(Date.now() + days * 86_400_000).toISOString(),
        reason: reason.trim(),
      }),
    onSuccess: () => {
      onDone();
      onClose();
    },
  });
  return (
    <Dialog open={open} title={t('grant.title')} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          grant.mutate();
        }}
      >
        <Field label={t('grant.days')}>
          {(props) => (
            <input
              {...props}
              type="number"
              min={1}
              max={366}
              required
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(366, Number(e.target.value) || 1)))}
            />
          )}
        </Field>
        <Field label={t('grant.reason')} hint={t('reason.hint')}>
          {(props) => (
            <textarea
              {...props}
              required
              minLength={10}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        {grant.isError && <ErrorNotice error={grant.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={grant.isPending || reason.trim().length < 10}>
            {t('grant.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function entryLine(entry: CoinEntry, t: ReturnType<typeof useI18n>['t']): string {
  const parts: string[] = [t(`coinEntry.${entry.kind}`)];
  if (entry.counterparty) parts.push(`@${entry.counterparty.handle}`);
  if (entry.group) parts.push(entry.group.name);
  if (entry.note) parts.push(`“${entry.note}”`);
  return parts.join(' · ');
}

function WalletSummary({ wallet }: { wallet: AdminWallet }) {
  const { t, dateTime } = useI18n();
  return (
    <div className="stack">
      <div className="row spread">
        <span>{t('user.coinBalance')}</span>
        <strong style={wallet.balance < 0 ? { color: 'var(--danger)' } : undefined}>
          {t('user.coinCount', { coins: wallet.balance.toLocaleString() })}
        </strong>
      </div>
      {wallet.entries.length === 0 && <Empty>{t('user.noCoins')}</Empty>}
      {wallet.entries.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('billing.col.when')}</th>
                <th>{t('user.coinWhat')}</th>
                <th className="num">{t('user.coinChange')}</th>
                <th className="num">{t('user.coinAfter')}</th>
              </tr>
            </thead>
            <tbody>
              {wallet.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{dateTime(entry.created_at)}</td>
                  <td>{entryLine(entry, t)}</td>
                  <td className="num">{entry.coins > 0 ? `+${entry.coins}` : entry.coins}</td>
                  <td className="num">{entry.balance_after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AdjustCoinsDialog({
  wallet,
  open,
  onClose,
  onDone,
}: {
  wallet: AdminWallet;
  open: boolean;
  onClose: () => void;
  onDone: (wallet: AdminWallet) => void;
}) {
  const { t } = useI18n();
  const { api } = useSession();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const coins = /^-?\d+$/.test(amount.trim()) ? Number(amount) : null;
  const valid =
    coins !== null &&
    coins !== 0 &&
    Math.abs(coins) <= ADJUST_MAX &&
    (coins > 0 || wallet.balance + coins >= 0) &&
    note.trim().length >= 3;
  const adjust = useMutation({
    mutationFn: () => api.adjustWallet(wallet.user_id, { coins: coins!, note: note.trim() }),
    onSuccess: (updated) => {
      onDone(updated);
      setAmount('');
      setNote('');
      onClose();
    },
  });
  return (
    <Dialog open={open} title={t('adjust.title')} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) adjust.mutate();
        }}
      >
        <p className="muted">{t('adjust.help', { coins: wallet.balance.toLocaleString() })}</p>
        <Field label={t('adjust.amount')} hint={t('adjust.amountHint')}>
          {(props) => (
            <input {...props} inputMode="numeric" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          )}
        </Field>
        <Field label={t('adjust.note')} hint={t('adjust.noteHint', { max: NOTE_MAX })}>
          {(props) => (
            <textarea
              {...props}
              required
              minLength={3}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        {adjust.isError && <ErrorNotice error={adjust.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={!valid || adjust.isPending}>
            {t('adjust.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
