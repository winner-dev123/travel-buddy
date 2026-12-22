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
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { showActions } from '@/components/ActionSheet';
import { Chip } from '@/components/Chip';
import { Button, Notice, SwitchRow, TextField } from '@/components/Form';
import { Avatar } from '@/features/feed/PostCard';
import { isFeatureDisabled, useServerFlags } from '@/features/flags/serverFlags';
import {
  answerTransfer,
  createInviteLink,
  getGroup,
  groupKeys,
  isGroupInterest,
  leaveGroup,
  listMembers,
  postAnnouncement,
  requestToJoin,
} from '@/features/groups/api';
import { VoiceRoomsSection } from '@/features/voice/VoiceRoomsSection';
import { useAppTheme } from '@/theme/useAppTheme';

function day(iso: string, locale: string): string {
  // Dates without a time: read them as local calendar days, not UTC midnights.
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).toLocaleDateString(locale, {
    dateStyle: 'medium',
  });
}

/** SCR-091 Group: details, members, the group chat, invitations (admins), join requests,
 * report and leave. */
export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const joinKey = useRef(getApiClient().newIdempotencyKey());
  const group = useQuery({
    queryKey: groupKeys.detail(id),
    queryFn: () => getGroup(getApiClient(), id),
  });
  const members = useQuery({
    queryKey: groupKeys.members(id),
    queryFn: () => listMembers(getApiClient(), id),
  });
  const invite = useMutation({
    mutationFn: () => createInviteLink(getApiClient(), id),
    onSuccess: async (created) => {
      if (created.url) {
        await Share.share({ message: t('groups.shareMessage', { url: created.url }) });
      }
    },
  });
  const meId = useSessionStore((state) => state.me?.account.id);
  const isOn = useServerFlags();
  const answer = useMutation({
    mutationFn: ({
      transferId,
      action,
    }: {
      transferId: string;
      action: 'accept' | 'decline' | 'cancel';
    }) => answerTransfer(getApiClient(), id, transferId, action),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: groupKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: groupKeys.members(id) });
    },
  });
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [pinIt, setPinIt] = useState(true);
  const announcementKey = useRef(getApiClient().newIdempotencyKey());
  const announce = useMutation({
    mutationFn: () =>
      postAnnouncement(
        getApiClient(),
        id,
        announcementKey.current,
        (announcement ?? '').trim(),
        pinIt,
      ),
    onSuccess: () => {
      setAnnouncement(null);
      announcementKey.current = getApiClient().newIdempotencyKey();
    },
  });
  // GRP-006: people who aren't members ask to join groups that take requests.
  const askToJoin = useMutation({
    mutationFn: () => requestToJoin(getApiClient(), id, joinKey.current),
  });
  const leave = useMutation({
    mutationFn: () => leaveGroup(getApiClient(), id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] });
      router.back();
    },
  });

  if (group.isPending) {
    return <ActivityIndicator color={theme.colors.primary} style={styles.loading} />;
  }
  if (group.isError || !group.data) {
    return <Notice tone="error">{t('groups.notFound')}</Notice>;
  }
  const data = group.data;
  const permissions = data.my_membership?.permissions ?? [];
  const canInvite = permissions.includes('members.invite');
  const isOwner = data.my_membership?.role === 'owner';
  const canManage = ['group.edit', 'roles.assign', 'members.remove'].some((p) =>
    permissions.includes(p),
  );
  const pending = data.pending_transfer ?? null;
  const active = data.status === 'active';
  const canApprove = permissions.includes('members.approve') && isOn('group_join_requests');
  const canAskToJoin =
    !data.my_membership &&
    active &&
    data.join_policy === 'request_to_join' &&
    isOn('group_join_requests') &&
    !isFeatureDisabled(askToJoin.error);
  const joinError =
    askToJoin.error instanceof ApiProblem && askToJoin.error.code === 'forbidden'
      ? t('groups.joinRequest.inviteOnly')
      : askToJoin.error instanceof ApiProblem && askToJoin.error.code === 'conflict'
        ? t('groups.joinRequest.already')
        : askToJoin.isError && !isFeatureDisabled(askToJoin.error)
          ? t('user.actionFailed')
          : null;
  // The header menu: edit and join requests for admins, report for everyone else.
  const menu = [
    ...(permissions.includes('group.edit') && active
      ? [
          {
            text: t('groups.form.editTitle'),
            onPress: () => router.push({ pathname: '/groups/edit', params: { id: data.id } }),
          },
        ]
      : []),
    ...(canApprove && active
      ? [
          {
            text: t('groups.requests.title'),
            onPress: () => router.push({ pathname: '/groups/requests', params: { id: data.id } }),
          },
        ]
      : []),
    ...(isOwner
      ? []
      : [
          {
            text: t('groups.report'),
            onPress: () =>
              router.push({
                pathname: '/report',
                params: { type: 'group', target: data.id, name: data.name },
              }),
          },
        ]),
  ];
  const openMenu = () =>
    showActions(data.name, undefined, [
      ...menu,
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  const interests = data.interests ?? [];
  const inviteError =
    invite.error instanceof ApiProblem && invite.error.code === 'entitlement_required'
      ? t('groups.inviteLapsed')
      : invite.isError
        ? t('user.actionFailed')
        : null;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: data.name,
          headerRight: () =>
            menu.length > 0 ? (
              <Pressable
                onPress={openMenu}
                accessibilityRole="button"
                accessibilityLabel={t('groups.more')}
                hitSlop={10}
                testID="group-more"
              >
                <Ionicons name="ellipsis-horizontal" size={22} color={theme.colors.textPrimary} />
              </Pressable>
            ) : null,
        }}
      />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {data.cover?.status === 'ready' && data.cover.url ? (
          <Image
            source={{ uri: data.cover.url }}
            style={[styles.cover, { borderRadius: theme.radii.md }]}
            accessibilityIgnoresInvertColors
            testID="group-cover-image"
          />
        ) : null}
        <Text style={[theme.typography.title2, { color: theme.colors.textPrimary }]}>
          {data.name}
        </Text>
        <Text
          style={[theme.typography.body, { color: theme.colors.textSecondary }]}
          testID="group-summary"
        >
          {t('groups.summary', { place: data.primary_destination.name, count: data.member_count })}
        </Text>
        {data.start_date || data.end_date ? (
          <Text
            style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
            testID="group-dates"
          >
            {data.start_date && data.end_date
              ? t('groups.dates', {
                  start: day(data.start_date, i18n.language),
                  end: day(data.end_date, i18n.language),
                })
              : data.start_date
                ? t('groups.from', { date: day(data.start_date, i18n.language) })
                : t('groups.until', { date: day(data.end_date as string, i18n.language) })}
          </Text>
        ) : null}
        {data.description ? (
          <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
            {data.description}
          </Text>
        ) : null}
        {interests.length > 0 ? (
          <View style={styles.chips} testID="group-interests">
            {interests.map((interest) => (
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
        {canAskToJoin ? (
          askToJoin.isSuccess ? (
            <Notice tone="success" testID="group-join-requested">
              {t('groups.joinRequest.sent')}
            </Notice>
          ) : (
            <Button
              label={t('groups.joinRequest.ask')}
              onPress={() => askToJoin.mutate()}
              busy={askToJoin.isPending}
              testID="group-ask-to-join"
            />
          )
        ) : null}
        {joinError ? (
          <Notice tone="error" testID="group-join-error">
            {joinError}
          </Notice>
        ) : null}
        {data.status === 'archived' ? <Notice tone="info">{t('groups.archived')}</Notice> : null}
        {data.my_membership?.status === 'restricted' ? (
          <Notice tone="info" testID="group-restricted">
            {t('groups.restricted')}
          </Notice>
        ) : null}
        {data.my_membership ? (
          <Button
            label={t('groups.openChat')}
            onPress={() =>
              router.push({ pathname: '/chat/[id]', params: { id: data.conversation_id } })
            }
            testID="group-open-chat"
          />
        ) : null}
        {isOn('voice_rooms') && data.my_membership ? (
          <VoiceRoomsSection
            groupId={data.id}
            canStart={data.status === 'active' && data.my_membership.status === 'active'}
          />
        ) : null}
        {pending && pending.to_user.id === meId ? (
          <View style={{ gap: theme.spacing[2] }} testID="group-transfer-offer">
            <Notice tone="info">
              {t('manageGroup.offerReceived', { name: pending.from_user.display_name })}
            </Notice>
            <View style={styles.row}>
              <View style={styles.fill}>
                <Button
                  label={t('manageGroup.accept')}
                  onPress={() => answer.mutate({ transferId: pending.id, action: 'accept' })}
                  busy={answer.isPending}
                  testID="group-transfer-accept"
                />
              </View>
              <View style={styles.fill}>
                <Button
                  label={t('manageGroup.decline')}
                  variant="secondary"
                  onPress={() => answer.mutate({ transferId: pending.id, action: 'decline' })}
                  testID="group-transfer-decline"
                />
              </View>
            </View>
          </View>
        ) : null}
        {pending && pending.from_user.id === meId ? (
          <View style={{ gap: theme.spacing[2] }} testID="group-transfer-sent">
            <Notice tone="info">
              {t('manageGroup.offerPending', { name: pending.to_user.display_name })}
            </Notice>
            <Button
              label={t('manageGroup.cancelOffer')}
              variant="secondary"
              onPress={() => answer.mutate({ transferId: pending.id, action: 'cancel' })}
              testID="group-transfer-cancel"
            />
          </View>
        ) : null}
        {answer.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
        {permissions.includes('announcements.post') && data.status === 'active' ? (
          announcement === null ? (
            <Button
              label={t('groups.announce')}
              variant="secondary"
              onPress={() => setAnnouncement('')}
              testID="group-announce"
            />
          ) : (
            <View style={{ gap: theme.spacing[2] }} testID="group-announce-form">
              <TextField
                label={t('groups.announcement')}
                value={announcement}
                onChangeText={setAnnouncement}
                multiline
                maxLength={4000}
                testID="group-announce-body"
              />
              <SwitchRow
                label={t('groups.pinAnnouncement')}
                value={pinIt}
                onValueChange={setPinIt}
                testID="group-announce-pin"
              />
              {announce.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
              <Button
                label={t('groups.sendAnnouncement')}
                onPress={() => announce.mutate()}
                disabled={announcement.trim().length === 0}
                busy={announce.isPending}
                testID="group-announce-send"
              />
              <Button
                label={t('common.cancel')}
                variant="secondary"
                onPress={() => setAnnouncement(null)}
                testID="group-announce-cancel"
              />
            </View>
          )
        ) : null}
        {announce.isSuccess && announcement === null ? (
          <Notice tone="success" testID="group-announce-sent">
            {t('groups.announcementSent')}
          </Notice>
        ) : null}
        {canManage && data.status === 'active' ? (
          <Button
            label={t('manageGroup.title')}
            variant="secondary"
            onPress={() => router.push({ pathname: '/groups/manage', params: { id: data.id } })}
            testID="group-manage"
          />
        ) : null}
        <Button
          label={t('groups.challenges')}
          variant="secondary"
          onPress={() => router.push({ pathname: '/challenges', params: { groupId: data.id } })}
          testID="group-challenges"
        />
        {canInvite && data.status === 'active' ? (
          <Button
            label={t('groups.invite.open')}
            variant="secondary"
            icon="person-add-outline"
            onPress={() => router.push({ pathname: '/groups/invite', params: { id: data.id } })}
            testID="group-invite-person"
          />
        ) : null}
        {canInvite && data.status === 'active' ? (
          <Button
            label={t('groups.inviteLink')}
            variant="secondary"
            onPress={() => invite.mutate()}
            busy={invite.isPending}
            testID="group-invite"
          />
        ) : null}
        {inviteError ? <Notice tone="error">{inviteError}</Notice> : null}

        <Text
          accessibilityRole="header"
          style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
        >
          {t('groups.members')}
        </Text>
        {(members.data?.data ?? []).map((member) => (
          <View key={member.user.id} style={styles.row} testID={`member-${member.user.id}`}>
            <Avatar user={member.user} size={32} />
            <Text style={[styles.fill, theme.typography.body, { color: theme.colors.textPrimary }]}>
              {member.user.display_name}
            </Text>
            {member.role !== 'member' ? (
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t(`groups.roles.${member.role}`)}
              </Text>
            ) : null}
          </View>
        ))}

        {!data.my_membership ? null : isOwner ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('groups.ownerCantLeave')}
          </Text>
        ) : (
          <Button
            label={t('groups.leave')}
            variant="secondary"
            onPress={() => leave.mutate()}
            busy={leave.isPending}
            testID="group-leave"
          />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cover: { width: '100%', aspectRatio: 16 / 9 },
});
