import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { Button, Notice, TextField } from '@/components/Form';
import { accountKeys, listConnections } from '@/features/account/api';
import { Avatar } from '@/features/feed/PostCard';
import { groupKeys, inviteDirect, listGroupInvitations, listMembers } from '@/features/groups/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** GRP-005 Invite a person: pick one of my connections; they get the invitation in the app
 * (Groups → Invitations) and accept or decline it. Members and people already invited are
 * marked instead of offered again. */
export default function InviteToGroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [invited, setInvited] = useState<Set<string>>(() => new Set());
  const connections = useQuery({
    queryKey: accountKeys.connections,
    queryFn: () => listConnections(getApiClient()),
  });
  const members = useQuery({
    queryKey: groupKeys.members(id),
    queryFn: () => listMembers(getApiClient(), id),
  });
  const sent = useQuery({
    queryKey: groupKeys.sentInvitations(id),
    queryFn: () => listGroupInvitations(getApiClient(), id),
  });
  const invite = useMutation({
    mutationFn: (userId: string) => inviteDirect(getApiClient(), id, userId),
    onSuccess: (_created, userId) => {
      setInvited((before) => new Set(before).add(userId));
      void queryClient.invalidateQueries({ queryKey: groupKeys.sentInvitations(id) });
    },
  });

  const memberIds = new Set(
    (members.data?.data ?? [])
      .filter((member) => member.status === 'active' || member.status === 'restricted')
      .map((member) => member.user.id),
  );
  const pendingIds = new Set(
    (sent.data?.data ?? [])
      .filter((invitation) => invitation.kind === 'direct' && invitation.invitee)
      .map((invitation) => invitation.invitee!.id),
  );
  const query = search.trim().toLowerCase();
  const people = (connections.data?.data ?? []).filter(
    ({ user }) =>
      !query ||
      user.display_name.toLowerCase().includes(query) ||
      user.handle.toLowerCase().includes(query),
  );
  const code = invite.error instanceof ApiProblem ? invite.error.code : null;
  const error =
    code === 'entitlement_required'
      ? t('groups.inviteLapsed')
      : code === 'conflict'
        ? t('groups.invite.conflict')
        : invite.isError
          ? t('user.actionFailed')
          : null;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('groups.invite.title') }} />
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
          {t('groups.invite.intro')}
        </Text>
        <TextField
          label={t('groups.invite.search')}
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
          autoCorrect={false}
          testID="group-invite-search"
        />
        {error ? (
          <Notice tone="error" testID="group-invite-error">
            {error}
          </Notice>
        ) : null}
        {connections.isPending ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {connections.isError ? <Notice tone="error">{t('groups.invite.loadFailed')}</Notice> : null}
        {connections.data && (connections.data.data ?? []).length === 0 ? (
          <Text
            style={[theme.typography.body, { color: theme.colors.textSecondary }]}
            testID="group-invite-empty"
          >
            {t('groups.invite.empty')}
          </Text>
        ) : null}
        {people.map(({ user }) => {
          const state = memberIds.has(user.id)
            ? 'member'
            : invited.has(user.id) || pendingIds.has(user.id)
              ? 'invited'
              : 'open';
          return (
            <View key={user.id} style={styles.row} testID={`group-invite-${user.id}`}>
              <Avatar user={user} size={36} />
              <View style={styles.fill}>
                <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
                  {user.display_name}
                </Text>
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {`@${user.handle}`}
                </Text>
              </View>
              {state === 'open' ? (
                <Button
                  label={t('groups.invite.send')}
                  variant="secondary"
                  onPress={() => invite.mutate(user.id)}
                  busy={invite.isPending && invite.variables === user.id}
                  testID={`group-invite-send-${user.id}`}
                />
              ) : (
                <Text
                  style={[theme.typography.label, { color: theme.colors.textSecondary }]}
                  testID={`group-invite-state-${user.id}`}
                >
                  {state === 'member' ? t('groups.invite.member') : t('groups.invite.invited')}
                </Text>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
