import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { showActions } from '@/components/ActionSheet';
import { Button, Notice, TextField } from '@/components/Form';
import {
  type Challenge,
  type ChallengeTeam,
  challengeKeys,
  createTeam,
  getChallenge,
  getManagerView,
  getResults,
  joinTeam,
  listTeams,
  publishChallenge,
  cancelChallenge,
  publishResults,
  raiseDispute,
  submitAnswer,
  type SubmissionResult,
} from '@/features/challenges/api';
import { getGroup, groupKeys } from '@/features/groups/api';
import { useAppTheme } from '@/theme/useAppTheme';

function when(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Submission problems people can act on (CHAL-004, CHAL-005); the rest is a generic failure. */
const SUBMIT_ERRORS = {
  attempts_exhausted: 'challenges.errors.exhausted',
  attempt_cooldown: 'challenges.errors.cooldown',
  challenge_not_active: 'challenges.errors.notActive',
  not_team_captain: 'challenges.errors.notCaptain',
  rate_limited: 'challenges.errors.tooFast',
  forbidden: 'challenges.errors.organizer',
  conflict: 'challenges.errors.solved',
} as const;

function submitErrorKey(error: unknown) {
  if (error instanceof ApiProblem && error.code in SUBMIT_ERRORS) {
    return SUBMIT_ERRORS[error.code as keyof typeof SUBMIT_ERRORS];
  }
  return 'user.actionFailed' as const;
}

/** SCR-086 Challenge detail and submit, with SCR-088 results inline (BL-5.08): the riddle, released hints, answering (captains in team mode),
 * teams and their thread, and results once published. Answers are never shown (CHAL-008). */
export default function ChallengeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const key = useRef(getApiClient().newIdempotencyKey());
  const [answer, setAnswer] = useState('');
  const [teamName, setTeamName] = useState('');
  const [reason, setReason] = useState('');
  const [cancelReason, setCancelReason] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SubmissionResult | null>(null);

  const challenge = useQuery({
    queryKey: challengeKeys.detail(id),
    queryFn: () => getChallenge(getApiClient(), id),
  });
  const groupId = challenge.data?.group_id ?? '';
  const group = useQuery({
    queryKey: groupKeys.detail(groupId),
    queryFn: () => getGroup(getApiClient(), groupId),
    enabled: groupId !== '',
  });
  const permissions = group.data?.my_membership?.permissions ?? [];
  const canManage = permissions.includes('challenges.manage');
  const canJudge = permissions.includes('challenges.judge');
  const published = Boolean(challenge.data?.results_published_at);
  const results = useQuery({
    queryKey: challengeKeys.results(id),
    queryFn: () => getResults(getApiClient(), id),
    enabled: challenge.data !== undefined && (published || canJudge),
  });
  const teamMode = challenge.data?.solving_mode === 'team';
  const teams = useQuery({
    queryKey: challengeKeys.teams(id),
    queryFn: () => listTeams(getApiClient(), id),
    enabled: teamMode,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: challengeKeys.detail(id) });
    void queryClient.invalidateQueries({ queryKey: challengeKeys.teams(id) });
    void queryClient.invalidateQueries({ queryKey: challengeKeys.results(id) });
  };
  const submit = useMutation({
    mutationFn: () => submitAnswer(getApiClient(), id, key.current, answer.trim()),
    onSuccess: (result) => {
      setOutcome(result);
      setAnswer('');
      key.current = getApiClient().newIdempotencyKey();
      refresh();
    },
  });
  const create = useMutation({
    mutationFn: () => createTeam(getApiClient(), id, teamName.trim()),
    onSuccess: () => {
      setTeamName('');
      refresh();
    },
  });
  const join = useMutation({
    mutationFn: (teamId: string) => joinTeam(getApiClient(), id, teamId),
    onSuccess: refresh,
  });
  const publish = useMutation({
    mutationFn: async () => {
      const view = await getManagerView(getApiClient(), id);
      return publishChallenge(getApiClient(), id, view.version);
    },
    onSuccess: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: challengeKeys.group(groupId) });
    },
  });
  const finish = useMutation({
    mutationFn: () => publishResults(getApiClient(), id),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: () => cancelChallenge(getApiClient(), id, (cancelReason ?? '').trim()),
    onSuccess: () => {
      setCancelReason(null);
      refresh();
      void queryClient.invalidateQueries({ queryKey: challengeKeys.group(groupId) });
    },
  });
  const dispute = useMutation({
    mutationFn: () => raiseDispute(getApiClient(), id, reason.trim()),
    onSuccess: () => setReason(''),
  });

  if (challenge.isPending) {
    return <ActivityIndicator color={theme.colors.primary} style={styles.loading} />;
  }
  if (challenge.isError || !challenge.data) {
    return <Notice tone="error">{t('challenges.notFound')}</Notice>;
  }
  const data: Challenge = challenge.data;
  const mine = data.my_participation;
  const myTeam: ChallengeTeam | undefined = (teams.data?.data ?? []).find(
    (team) => team.id === mine?.team_id,
  );
  const solved = outcome?.evaluation_status === 'correct';
  const canAnswer =
    data.status === 'active' &&
    !solved &&
    !canJudge &&
    (!teamMode || (Boolean(mine?.team_id) && mine?.is_captain === true));
  const submitError = submit.isError ? t(submitErrorKey(submit.error)) : null;
  const teamProblem = create.error ?? join.error;
  const teamError = teamProblem
    ? t(
        teamProblem instanceof ApiProblem && teamProblem.code === 'conflict'
          ? 'challenges.errors.team'
          : 'user.actionFailed',
      )
    : null;
  const textStyle = [theme.typography.body, { color: theme.colors.textPrimary }];
  const mutedStyle = [theme.typography.caption, { color: theme.colors.textSecondary }];
  const headerStyle = [theme.typography.title3, { color: theme.colors.textPrimary }];
  // SAFE-002: members report a challenge (its organizers manage it instead).
  const openMenu = () =>
    showActions(data.title, undefined, [
      {
        text: t('challenges.report'),
        onPress: () =>
          router.push({
            pathname: '/report',
            params: { type: 'challenge', target: data.id, name: data.title },
          }),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: t('challenges.title'),
          headerRight: () =>
            canManage ? null : (
              <Pressable
                onPress={openMenu}
                accessibilityRole="button"
                accessibilityLabel={t('challenges.more')}
                hitSlop={10}
                testID="challenge-more"
              >
                <Ionicons name="ellipsis-horizontal" size={22} color={theme.colors.textPrimary} />
              </Pressable>
            ),
        }}
      />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {data.media?.status === 'ready' && data.media.url ? (
          <Image
            source={{ uri: data.media.url }}
            style={[styles.picture, { borderRadius: theme.radii.md }]}
            accessibilityIgnoresInvertColors
            testID="challenge-picture"
          />
        ) : null}
        <Text style={[theme.typography.title2, { color: theme.colors.textPrimary }]}>
          {data.title}
        </Text>
        <Text style={mutedStyle} testID="challenge-status">
          {t(`challenges.status.${data.status}`)} ·{' '}
          {t('challenges.window', {
            start: when(data.starts_at, i18n.language),
            end: when(data.ends_at, i18n.language),
          })}
        </Text>
        <Text style={textStyle}>{data.description}</Text>
        {data.prize_description ? (
          <Text style={textStyle}>{t('challenges.prize', { prize: data.prize_description })}</Text>
        ) : null}
        {data.rewards.map((reward) => (
          <Text key={reward.id} style={mutedStyle} testID={`challenge-reward-${reward.id}`}>
            {t(`challenges.rewardTypes.${reward.reward_type}`)}: {reward.title}
            {reward.sponsor_name ? ` (${reward.sponsor_name})` : ''}
            {reward.description ? `. ${reward.description}` : ''}
          </Text>
        ))}
        {data.participation_rules ? (
          <Text style={mutedStyle}>{data.participation_rules}</Text>
        ) : null}

        {data.hints.length > 0 ? (
          <>
            <Text accessibilityRole="header" style={headerStyle}>
              {t('challenges.hints')}
            </Text>
            {data.hints.map((hint) => (
              <Text key={hint.id} style={textStyle} testID={`challenge-hint-${hint.id}`}>
                • {hint.body}
              </Text>
            ))}
          </>
        ) : null}

        {canManage && ['draft', 'scheduled', 'active'].includes(data.status) ? (
          cancelReason === null ? (
            <Button
              label={t('challenges.cancel')}
              variant="secondary"
              onPress={() => setCancelReason('')}
              testID="challenge-cancel"
            />
          ) : (
            <View style={{ gap: theme.spacing[2] }} testID="challenge-cancel-form">
              <TextField
                label={t('challenges.cancelReason')}
                value={cancelReason}
                onChangeText={setCancelReason}
                maxLength={500}
                multiline
                testID="challenge-cancel-reason"
              />
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('challenges.cancelHint')}
              </Text>
              {cancel.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
              <Button
                label={t('challenges.cancelConfirm')}
                onPress={() => cancel.mutate()}
                disabled={cancelReason.trim().length < 3}
                busy={cancel.isPending}
                testID="challenge-cancel-confirm"
              />
              <Button
                label={t('common.cancel')}
                variant="secondary"
                onPress={() => setCancelReason(null)}
                testID="challenge-cancel-back"
              />
            </View>
          )
        ) : null}
        {data.status === 'draft' && canManage ? (
          <>
            <Notice tone="info">{t('challenges.draftNote')}</Notice>
            <Button
              label={t('challenges.form.edit')}
              variant="secondary"
              onPress={() =>
                router.push({
                  pathname: '/challenges/new',
                  params: { groupId: data.group_id, edit: data.id },
                })
              }
              testID="challenge-edit"
            />
            <Button
              label={t('challenges.publish')}
              onPress={() => publish.mutate()}
              busy={publish.isPending}
              testID="challenge-publish"
            />
            {publish.isError ? (
              <Notice tone="error">
                {publish.error instanceof ApiProblem && publish.error.code === 'conflict'
                  ? t('challenges.reviewPending')
                  : t('user.actionFailed')}
              </Notice>
            ) : null}
          </>
        ) : null}
        {data.status === 'scheduled' ? (
          <Notice tone="info">
            {t('challenges.startsAt', { time: when(data.starts_at, i18n.language) })}
          </Notice>
        ) : null}

        {mine ? (
          <Text style={mutedStyle} testID="challenge-attempts">
            {t('challenges.attempts', { count: mine.attempts_remaining })}
            {mine.next_attempt_at
              ? ` · ${t('challenges.nextAttempt', { time: when(mine.next_attempt_at, i18n.language) })}`
              : ''}
          </Text>
        ) : null}

        {teamMode && (data.status === 'active' || data.status === 'scheduled') && !canJudge ? (
          <>
            <Text accessibilityRole="header" style={headerStyle}>
              {t('challenges.teams')}
            </Text>
            {myTeam ? (
              <>
                <Text style={textStyle} testID="challenge-my-team">
                  {t('challenges.myTeam', {
                    name: myTeam.name,
                    captain: myTeam.captain?.display_name ?? '—',
                  })}
                </Text>
                {!mine?.is_captain ? (
                  <Notice tone="info" testID="challenge-captain-only">
                    {t('challenges.captainOnly')}
                  </Notice>
                ) : null}
                {myTeam.conversation_id ? (
                  <Button
                    label={t('challenges.teamChat')}
                    variant="secondary"
                    onPress={() =>
                      router.push({
                        pathname: '/chat/[id]',
                        params: { id: myTeam.conversation_id! },
                      })
                    }
                    testID="challenge-team-chat"
                  />
                ) : null}
              </>
            ) : (
              <>
                {(teams.data?.data ?? []).map((team) => (
                  <View key={team.id} style={styles.row}>
                    <Text style={[styles.fill, ...textStyle]}>
                      {t('challenges.teamLine', { name: team.name, count: team.members.length })}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => join.mutate(team.id)}
                      style={[styles.chip, { borderColor: theme.colors.primary }]}
                      testID={`challenge-join-${team.id}`}
                    >
                      <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
                        {t('challenges.join')}
                      </Text>
                    </Pressable>
                  </View>
                ))}
                <TextField
                  label={t('challenges.teamName')}
                  value={teamName}
                  onChangeText={setTeamName}
                  maxLength={40}
                  testID="challenge-team-name"
                />
                <Button
                  label={t('challenges.createTeam')}
                  variant="secondary"
                  onPress={() => create.mutate()}
                  disabled={teamName.trim().length < 2}
                  busy={create.isPending}
                  testID="challenge-create-team"
                />
                {teamError ? <Notice tone="error">{teamError}</Notice> : null}
              </>
            )}
          </>
        ) : null}

        {canAnswer ? (
          <>
            <TextField
              label={t('challenges.answer')}
              value={answer}
              onChangeText={setAnswer}
              maxLength={500}
              autoCorrect={false}
              testID="challenge-answer"
            />
            <Button
              label={t('challenges.submit')}
              onPress={() => submit.mutate()}
              disabled={answer.trim().length === 0}
              busy={submit.isPending}
              testID="challenge-submit"
            />
          </>
        ) : null}
        {outcome ? (
          <Notice
            tone={outcome.evaluation_status === 'correct' ? 'success' : 'info'}
            testID="challenge-outcome"
          >
            {outcome.evaluation_status === 'correct'
              ? outcome.is_provisional_winner
                ? t('challenges.correctWinner')
                : t('challenges.correct')
              : outcome.evaluation_status === 'incorrect'
                ? t('challenges.incorrect', { count: outcome.attempts_remaining })
                : t('challenges.pending')}
          </Notice>
        ) : null}
        {submitError ? (
          <Notice tone="error" testID="challenge-error">
            {submitError}
          </Notice>
        ) : null}

        {published || data.status === 'judging' || data.status === 'completed' ? (
          <>
            <Text accessibilityRole="header" style={headerStyle}>
              {t('challenges.results')}
            </Text>
            {published ? null : <Text style={mutedStyle}>{t('challenges.resultsPending')}</Text>}
            {(results.data?.winners ?? [])
              .filter((winner) => winner.status !== 'revoked')
              .map((winner) => (
                <Text key={winner.id} style={textStyle} testID={`challenge-winner-${winner.id}`}>
                  {t('challenges.winnerLine', {
                    rank: winner.rank,
                    name: winner.team?.name ?? winner.user?.display_name ?? '—',
                  })}
                  {winner.status === 'provisional' ? ` (${t('challenges.provisional')})` : ''}
                </Text>
              ))}
            {published && (results.data?.winners ?? []).length === 0 ? (
              <Text style={mutedStyle}>{t('challenges.noWinners')}</Text>
            ) : null}
            {!published && canJudge && (data.status === 'judging' || data.status === 'active') ? (
              <Button
                label={t('challenges.publishResults')}
                onPress={() => finish.mutate()}
                busy={finish.isPending}
                testID="challenge-publish-results"
              />
            ) : null}
            {finish.isError ? (
              <Notice tone="error">
                {finish.error instanceof ApiProblem && finish.error.code === 'conflict'
                  ? t('challenges.resultsBlocked')
                  : t('user.actionFailed')}
              </Notice>
            ) : null}
          </>
        ) : null}

        {canJudge && data.status !== 'draft' && data.status !== 'cancelled' && !published ? (
          <Button
            label={t('challenges.review.open')}
            variant="secondary"
            onPress={() => router.push({ pathname: '/challenges/review', params: { id: data.id } })}
            testID="challenge-review"
          />
        ) : null}

        {canJudge && data.status !== 'draft' ? (
          <Button
            label={t('challenges.disputes.open')}
            variant="secondary"
            onPress={() =>
              router.push({ pathname: '/challenges/disputes', params: { id: data.id } })
            }
            testID="challenge-disputes"
          />
        ) : null}

        {canManage && published ? (
          <Button
            label={t('challenges.fulfill.open')}
            variant="secondary"
            onPress={() =>
              router.push({ pathname: '/challenges/fulfillments', params: { id: data.id } })
            }
            testID="challenge-fulfillments"
          />
        ) : null}

        {mine && !canJudge && (data.status === 'judging' || data.status === 'completed') ? (
          <>
            <Text accessibilityRole="header" style={headerStyle}>
              {t('challenges.dispute.title')}
            </Text>
            {dispute.isSuccess ? (
              <Notice tone="success" testID="challenge-dispute-sent">
                {t('challenges.dispute.sent')}
              </Notice>
            ) : (
              <>
                <TextField
                  label={t('challenges.dispute.reason')}
                  value={reason}
                  onChangeText={setReason}
                  maxLength={1000}
                  multiline
                  testID="challenge-dispute-reason"
                />
                <Button
                  label={t('challenges.dispute.send')}
                  variant="secondary"
                  onPress={() => dispute.mutate()}
                  disabled={reason.trim().length < 10}
                  busy={dispute.isPending}
                  testID="challenge-dispute-send"
                />
              </>
            )}
            {dispute.isError ? (
              <Notice tone="error">
                {dispute.error instanceof ApiProblem && dispute.error.code === 'conflict'
                  ? t('challenges.dispute.limit')
                  : t('user.actionFailed')}
              </Notice>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chip: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  picture: { width: '100%', aspectRatio: 16 / 9 },
});
