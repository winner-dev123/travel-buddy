import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice, TextField } from '@/components/Form';
import {
  challengeKeys,
  type ChallengeDispute,
  listDisputes,
  resolveDispute,
} from '@/features/challenges/api';
import { useAppTheme } from '@/theme/useAppTheme';

const MIN_NOTE = 3;

/** CHAL-016 Disputes: judges (group admins and moderators) read what participants raised and
 * uphold or reject each one with a note the participant sees. Nobody resolves their own. Open
 * disputes hold back the results until they are decided. */
export default function DisputesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const me = useSessionStore((state) => state.me?.account.id);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const list = useQuery({
    queryKey: challengeKeys.disputes(id),
    queryFn: () => listDisputes(getApiClient(), id),
  });
  const resolve = useMutation({
    mutationFn: ({ dispute, status }: { dispute: string; status: 'upheld' | 'rejected' }) =>
      resolveDispute(getApiClient(), id, dispute, status, (notes[dispute] ?? '').trim()),
    onSuccess: (resolved) => {
      setNotes((current) => ({ ...current, [resolved.id]: '' }));
      queryClient.setQueryData<{ data: ChallengeDispute[] }>(challengeKeys.disputes(id), (old) =>
        old ? { ...old, data: old.data.map((d) => (d.id === resolved.id ? resolved : d)) } : old,
      );
      void queryClient.invalidateQueries({ queryKey: challengeKeys.results(id) });
    },
  });
  const code = resolve.error instanceof ApiProblem ? resolve.error.code : null;
  const error =
    code === 'conflict'
      ? t('challenges.disputes.already')
      : code === 'forbidden'
        ? t('challenges.disputes.notYours')
        : resolve.isError
          ? t('user.actionFailed')
          : null;
  const disputes = list.data?.data ?? [];
  const open = disputes.filter((d) => d.status === 'open');
  const closed = disputes.filter((d) => d.status !== 'open');
  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  const card = (dispute: ChallengeDispute) => {
    const mine = dispute.raised_by?.id === me;
    const note = notes[dispute.id] ?? '';
    const busy = resolve.isPending && resolve.variables?.dispute === dispute.id;
    return (
      <View
        key={dispute.id}
        style={[styles.card, { borderColor: theme.colors.divider, gap: theme.spacing[2] }]}
        testID={`dispute-${dispute.id}`}
      >
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {dispute.raised_by?.display_name ?? t('messages.deletedUser')}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {`${t(`challenges.disputes.status.${dispute.status}`)} · ${when(dispute.created_at)}`}
        </Text>
        <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
          {dispute.reason}
        </Text>
        {dispute.resolution_note ? (
          <Text
            style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
            testID={`dispute-note-${dispute.id}`}
          >
            {t('challenges.disputes.note', { note: dispute.resolution_note })}
          </Text>
        ) : null}
        {dispute.status !== 'open' ? null : mine ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('challenges.disputes.notYours')}
          </Text>
        ) : (
          <>
            <TextField
              label={t('challenges.disputes.noteLabel')}
              value={note}
              onChangeText={(text) => setNotes((current) => ({ ...current, [dispute.id]: text }))}
              maxLength={1000}
              multiline
              testID={`dispute-note-input-${dispute.id}`}
            />
            <View style={styles.row}>
              <View style={styles.fill}>
                <Button
                  label={t('challenges.disputes.uphold')}
                  onPress={() => resolve.mutate({ dispute: dispute.id, status: 'upheld' })}
                  disabled={note.trim().length < MIN_NOTE}
                  busy={busy && resolve.variables?.status === 'upheld'}
                  testID={`dispute-uphold-${dispute.id}`}
                />
              </View>
              <View style={styles.fill}>
                <Button
                  label={t('challenges.disputes.reject')}
                  variant="secondary"
                  onPress={() => resolve.mutate({ dispute: dispute.id, status: 'rejected' })}
                  disabled={note.trim().length < MIN_NOTE}
                  busy={busy && resolve.variables?.status === 'rejected'}
                  testID={`dispute-reject-${dispute.id}`}
                />
              </View>
            </View>
          </>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('challenges.disputes.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('challenges.disputes.intro')}
        </Text>
        {list.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {list.isError ? <Notice tone="error">{t('challenges.disputes.loadFailed')}</Notice> : null}
        {error ? (
          <Notice tone="error" testID="disputes-error">
            {error}
          </Notice>
        ) : null}
        {list.isSuccess && disputes.length === 0 ? (
          <Text
            style={[theme.typography.body, { color: theme.colors.textSecondary }]}
            testID="disputes-empty"
          >
            {t('challenges.disputes.empty')}
          </Text>
        ) : null}
        {open.map(card)}
        {closed.length > 0 ? (
          <Text
            accessibilityRole="header"
            style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
          >
            {t('challenges.disputes.resolved')}
          </Text>
        ) : null}
        {closed.map(card)}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14 },
});
