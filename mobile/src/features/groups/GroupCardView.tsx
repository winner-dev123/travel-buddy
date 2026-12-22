import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { isFeatureDisabled, useServerFlags } from '@/features/flags/serverFlags';
import {
  cancelJoinRequest,
  getGroupCard,
  groupDay,
  groupKeys,
  isGroupInterest,
  requestToJoin,
  type GroupCard,
} from '@/features/groups/api';
import { useAppTheme } from '@/theme/useAppTheme';

const MESSAGE_MAX = 300;

/** Why a join request was refused, in words (GRP-006). */
function joinProblem(error: unknown, t: TFunction): string | null {
  if (!error || isFeatureDisabled(error)) return null;
  if (!(error instanceof ApiProblem)) return t('user.actionFailed');
  const field = error.errors[0]?.code;
  if (field === 'message_filtered') return t('groups.joinRequest.filtered');
  switch (error.code) {
    case 'forbidden':
      return t('groups.joinRequest.inviteOnly');
    case 'conflict':
      return t('groups.joinRequest.already');
    case 'group_capacity_reached':
      return t('groups.full');
    case 'link_limit_exceeded':
      return t('groups.joinRequest.links');
    case 'account_restricted':
      return t('groups.joinRequest.restricted');
    case 'rate_limited':
      return t('groups.joinRequest.tooMany');
    default:
      return t('user.actionFailed');
  }
}

/** SCR-091 for people outside a group (GRP-004): the public card of a public or unlisted group —
 * never its members or chat — and, for `request_to_join` groups, a request with an optional note
 * that can be withdrawn while it waits (GRP-006). */
export function GroupCardView({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isOn = useServerFlags();
  const signedIn = useSessionStore((state) => state.status === 'signed_in');
  const joinKey = useRef(getApiClient().newIdempotencyKey());
  const [message, setMessage] = useState('');
  const card = useQuery({
    queryKey: groupKeys.card(id),
    queryFn: () => getGroupCard(getApiClient(), id),
  });
  const update = (next: Partial<GroupCard>) =>
    queryClient.setQueryData<GroupCard>(groupKeys.card(id), (old) =>
      old ? { ...old, ...next } : old,
    );
  const ask = useMutation({
    mutationFn: () =>
      requestToJoin(getApiClient(), id, joinKey.current, message.trim() || undefined),
    onSuccess: (request) => {
      update({
        my_join_request: { id: request.id, status: request.status, created_at: request.created_at },
      });
      joinKey.current = getApiClient().newIdempotencyKey();
      setMessage('');
    },
  });
  const withdraw = useMutation({
    mutationFn: (requestId: string) => cancelJoinRequest(getApiClient(), id, requestId),
    onSuccess: () => {
      ask.reset();
      update({ my_join_request: null });
    },
  });

  if (card.isPending) {
    return <ActivityIndicator color={theme.colors.primary} style={styles.loading} />;
  }
  if (!card.data) {
    return (
      <Notice tone="error" testID="group-not-found">
        {t('groups.notFound')}
      </Notice>
    );
  }
  const data = card.data;
  const pending = data.my_join_request?.status === 'pending' ? data.my_join_request : null;
  const full = data.member_count >= data.member_capacity;
  const takesRequests =
    data.join_policy === 'request_to_join' &&
    data.status === 'active' &&
    isOn('group_join_requests') &&
    !isFeatureDisabled(ask.error);
  const problem = joinProblem(ask.error, t);
  const caption = [theme.typography.caption, { color: theme.colors.textSecondary }];

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: data.name }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
        testID="group-card"
      >
        {data.cover?.status === 'ready' && data.cover.url ? (
          <Image
            source={{ uri: data.cover.url }}
            style={[styles.cover, { borderRadius: theme.radii.md }]}
            accessibilityIgnoresInvertColors
            testID="group-cover-image"
          />
        ) : null}
        <Text
          accessibilityRole="header"
          style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
        >
          {data.name}
        </Text>
        <Text
          style={[theme.typography.body, { color: theme.colors.textSecondary }]}
          testID="group-summary"
        >
          {t('groups.summary', { place: data.primary_destination.name, count: data.member_count })}
        </Text>
        {data.start_date || data.end_date ? (
          <Text style={caption} testID="group-dates">
            {data.start_date && data.end_date
              ? t('groups.dates', {
                  start: groupDay(data.start_date, i18n.language),
                  end: groupDay(data.end_date, i18n.language),
                })
              : data.start_date
                ? t('groups.from', { date: groupDay(data.start_date, i18n.language) })
                : t('groups.until', { date: groupDay(data.end_date as string, i18n.language) })}
          </Text>
        ) : null}
        <Text style={caption} testID="group-card-access">
          {t(`groups.card.${data.visibility === 'public' ? 'public' : 'unlisted'}`)}
        </Text>
        {data.description ? (
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
            {data.description}
          </Text>
        ) : null}
        {data.interests.length > 0 ? (
          <View style={styles.chips} testID="group-interests">
            {data.interests.map((interest) => (
              <Chip
                key={interest}
                tone="quiet"
                label={isGroupInterest(interest) ? t(`onboarding.interests.${interest}`) : interest}
                accessibilityRole="text"
                onPress={() => undefined}
              />
            ))}
          </View>
        ) : null}

        {data.is_member ? (
          <Button
            label={t('groups.open')}
            onPress={() => void queryClient.invalidateQueries({ queryKey: groupKeys.detail(id) })}
            testID="group-card-open"
          />
        ) : data.status !== 'active' ? (
          <Notice tone="info" testID="group-card-closed">
            {t('groups.card.closed')}
          </Notice>
        ) : data.join_policy === 'invite_only' ? (
          <Notice tone="info" testID="group-card-invite-only">
            {t('groups.joinRequest.inviteOnly')}
          </Notice>
        ) : !takesRequests ? null : !signedIn ? (
          <View style={{ gap: theme.spacing[2] }}>
            <Notice tone="info" testID="group-card-sign-in">
              {t('groups.card.signIn')}
            </Notice>
            <Button
              label={t('account.goToSignIn')}
              onPress={() => router.push('/sign-in')}
              testID="group-card-sign-in-button"
            />
          </View>
        ) : pending ? (
          <View style={{ gap: theme.spacing[2] }}>
            <Notice tone="success" testID="group-join-requested">
              {t('groups.joinRequest.sent')}
            </Notice>
            <Text style={caption}>
              {t('groups.joinRequest.sentOn', {
                date: new Date(pending.created_at).toLocaleDateString(i18n.language, {
                  dateStyle: 'medium',
                }),
              })}
            </Text>
            <Button
              label={t('groups.joinRequest.withdraw')}
              variant="secondary"
              onPress={() => withdraw.mutate(pending.id)}
              busy={withdraw.isPending}
              testID="group-join-withdraw"
            />
            {withdraw.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
          </View>
        ) : full ? (
          <Notice tone="info" testID="group-card-full">
            {t('groups.full')}
          </Notice>
        ) : (
          <View style={{ gap: theme.spacing[2] }}>
            <TextField
              label={t('groups.joinRequest.message')}
              hint={t('groups.joinRequest.messageHint')}
              value={message}
              onChangeText={setMessage}
              maxLength={MESSAGE_MAX}
              multiline
              testID="group-join-message"
            />
            <Button
              label={t('groups.joinRequest.ask')}
              onPress={() => ask.mutate()}
              busy={ask.isPending}
              testID="group-ask-to-join"
            />
          </View>
        )}
        {problem ? (
          <Notice tone="error" testID="group-join-error">
            {problem}
          </Notice>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cover: { width: '100%', aspectRatio: 16 / 9 },
});
