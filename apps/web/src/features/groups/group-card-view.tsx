'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { CalendarDays, MapPin, Users } from 'lucide-react';
import { isApiError } from '@travelbuddy/api-client';
import type { GroupCard } from '@travelbuddy/domain-types';
import { Alert, Badge, Button, Card, EmptyState, FormField, Skeleton, Textarea } from '@travelbuddy/ui';
import { Link } from '@/i18n/navigation';
import { browserApi } from '@/lib/api-browser';
import { destinationHref } from '@/lib/paths';
import { useIdempotencyKey } from '@/lib/use-idempotency-key';

const MESSAGE_MAX = 300;
const groupKey = (id: string) => ['group-card', id] as const;

/** A public or unlisted group's card with "Ask to join" (GRP-004, GRP-006). Members, chat and settings stay private. */
export function GroupCardView({ groupId }: { groupId: string }) {
  const t = useTranslations('groupPage');
  const format = useFormatter();
  const card = useQuery({ queryKey: groupKey(groupId), queryFn: () => browserApi().groups.card(groupId), retry: false });

  if (card.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (card.isError) {
    const missing = isApiError(card.error) && card.error.status === 404;
    return <EmptyState icon={<Users />} title={missing ? t('notFoundTitle') : t('unavailableTitle')} description={missing ? t('notFoundBody') : t('unavailableBody')} />;
  }
  const g = card.data;
  const full = g.member_count >= g.member_capacity;

  return (
    <article aria-labelledby="group-name" className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 id="group-name" className="font-display text-3xl font-semibold">
          {g.name}
        </h1>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <Link href={destinationHref(g.primary_destination.path)} className="flex items-center gap-1 hover:text-primary">
            <MapPin className="size-4" aria-hidden="true" />
            {g.primary_destination.name}
          </Link>
          {g.start_date ? (
            <span className="flex items-center gap-1">
              <CalendarDays className="size-4" aria-hidden="true" />
              {g.end_date
                ? format.dateTimeRange(new Date(g.start_date), new Date(g.end_date), { dateStyle: 'medium', timeZone: 'UTC' })
                : format.dateTime(new Date(g.start_date), { dateStyle: 'medium', timeZone: 'UTC' })}
            </span>
          ) : null}
          <span className="flex items-center gap-1">
            <Users className="size-4" aria-hidden="true" />
            {t('members', { count: g.member_count, capacity: g.member_capacity })}
          </span>
        </p>
      </header>
      {g.description ? <p className="whitespace-pre-line leading-relaxed">{g.description}</p> : null}
      {g.interests.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('interests')}>
          {g.interests.map((i) => (
            <li key={i}>
              <Badge tone="secondary">{i}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <JoinPanel group={g} full={full} />
    </article>
  );
}

function JoinPanel({ group, full }: { group: GroupCard; full: boolean }) {
  const t = useTranslations('groupPage');
  const queryClient = useQueryClient();
  const idempotency = useIdempotencyKey();
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const ask = useMutation({
    mutationFn: () => {
      const text = message.trim() || null;
      return browserApi().groups.requestToJoin(group.id, text, idempotency.keyFor({ group: group.id, text }));
    },
    onSuccess: () => {
      idempotency.done();
      setMessage('');
      void queryClient.invalidateQueries({ queryKey: groupKey(group.id) });
    },
    onError: (e) => {
      if (!isApiError(e)) return setError(t('error'));
      if (e.code === 'group_capacity_reached') return setError(t('full'));
      if (e.code === 'link_limit_exceeded') return setError(t('linkLimit'));
      if (e.problem.errors?.some((f) => f.code === 'message_filtered')) return setError(t('messageFiltered'));
      if (e.code === 'conflict') return void queryClient.invalidateQueries({ queryKey: groupKey(group.id) });
      setError(t('error'));
    },
  });

  const cancel = useMutation({
    mutationFn: (requestId: string) => browserApi().groups.cancelJoinRequest(group.id, requestId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: groupKey(group.id) }),
  });

  if (group.is_member) {
    return (
      <Card className="flex flex-col gap-2 p-5">
        <p className="font-semibold">{t('member')}</p>
        <p className="text-sm text-muted-foreground">{t('memberHint')}</p>
        <Link href="/download" className="text-sm font-semibold text-primary hover:underline">
          {t('getApp')}
        </Link>
      </Card>
    );
  }
  const pending = group.my_join_request?.status === 'pending' ? group.my_join_request : null;
  if (pending) {
    return (
      <Card className="flex flex-col gap-3 p-5" role="status">
        <p className="font-semibold">{t('pending')}</p>
        <p className="text-sm text-muted-foreground">{t('pendingHint')}</p>
        <Button variant="secondary" className="self-start" loading={cancel.isPending} onClick={() => cancel.mutate(pending.id)}>
          {t('cancel')}
        </Button>
        {cancel.isError ? <Alert tone="danger">{t('error')}</Alert> : null}
      </Card>
    );
  }
  if (group.join_policy === 'invite_only') return <Alert tone="info">{t('inviteOnly')}</Alert>;
  if (full) return <Alert tone="info">{t('full')}</Alert>;

  return (
    <Card className="flex flex-col gap-3 p-5">
      <FormField id="join-message" label={t('messageLabel')} hint={t('messageHint')}>
        <Textarea value={message} maxLength={MESSAGE_MAX} rows={3} onChange={(e) => setMessage(e.target.value)} />
      </FormField>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button
        className="self-start"
        loading={ask.isPending}
        onClick={() => {
          setError(null);
          ask.mutate();
        }}
      >
        {t('ask')}
      </Button>
    </Card>
  );
}
