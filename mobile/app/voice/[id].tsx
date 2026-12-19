import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Notice } from '@/components/Form';
import { Avatar } from '@/features/feed/PostCard';
import {
  endVoiceRoom,
  getVoiceRoom,
  joinVoiceRoom,
  voiceKeys,
  type VoiceRoomJoin,
} from '@/features/voice/api';
import { useVoiceConnection, voiceSupported } from '@/features/voice/connection';
import { useAppTheme } from '@/theme/useAppTheme';

/** A group voice room (ADR-0039): who is in it, who is talking, mute, leave and end. */
export default function VoiceRoomScreen() {
  const { id, join: joinNow } = useLocalSearchParams<{ id: string; join?: string }>();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const meId = useSessionStore((state) => state.me?.account.id);
  const [ticket, setTicket] = useState<VoiceRoomJoin | null>(null);
  const room = useQuery({
    queryKey: voiceKeys.room(id),
    queryFn: () => getVoiceRoom(getApiClient(), id),
    refetchInterval: ticket ? 15_000 : false, // realtime updates come first; this catches up
  });
  const join = useMutation({
    mutationFn: () => joinVoiceRoom(getApiClient(), id),
    onSuccess: (joined) => {
      queryClient.setQueryData(voiceKeys.room(id), joined.room);
      setTicket(joined);
    },
  });
  const end = useMutation({
    mutationFn: () => endVoiceRoom(getApiClient(), id),
    onSuccess: (ended) => {
      setTicket(null);
      queryClient.setQueryData(voiceKeys.room(id), ended);
      void queryClient.invalidateQueries({ queryKey: voiceKeys.group(ended.group_id) });
    },
  });

  const live = room.data?.status === 'live';
  // Someone came or went: the server checks the list against LiveKit when the room is loaded.
  const refreshPeople = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: voiceKeys.room(id) });
  }, [queryClient, id]);
  // Ended by someone else, or by LiveKit: hang up.
  const connection = useVoiceConnection(live ? ticket : null, refreshPeople);
  const supported = voiceSupported(); // Expo Go: no LiveKit, so no token is asked for
  useEffect(() => {
    if (joinNow === '1' && supported && live && !ticket && join.isIdle) join.mutate();
  }, [joinNow, supported, live, ticket, join]);

  if (room.isPending) {
    return <ActivityIndicator color={theme.colors.primary} style={styles.loading} />;
  }
  if (room.isError || !room.data) {
    return <Notice tone="error">{t('voice.notFound')}</Notice>;
  }
  const data = room.data;
  const inRoom = live && ticket !== null && connection.state !== 'unsupported';
  const joinError =
    join.error instanceof ApiProblem
      ? join.error.code === 'voice_room_limit'
        ? t('voice.full')
        : join.error.code === 'voice_room_ended'
          ? t('voice.ended')
          : join.error.code === 'voice_unavailable'
            ? t('voice.unavailable')
            : t('voice.joinFailed')
      : join.isError
        ? t('voice.joinFailed')
        : null;
  const speaking = new Set(connection.speaking);
  const people = data.participants;
  const leave = () => {
    setTicket(null);
    router.back();
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('voice.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <Text
          style={[theme.typography.overline, { color: theme.colors.primary }]}
          testID="voice-room-status"
        >
          {live ? t('voice.live') : t('voice.endedLabel')}
        </Text>
        <Text
          style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
          testID="voice-room-title"
        >
          {data.title}
        </Text>
        {data.created_by ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('voice.hostedBy', { name: data.created_by.display_name })}
          </Text>
        ) : null}

        {!live ? (
          <Notice tone="info" testID="voice-room-ended">
            {t('voice.ended')}
          </Notice>
        ) : null}
        {live && !supported ? (
          <Notice tone="info" testID="voice-needs-build">
            {t('voice.needsBuild')}
          </Notice>
        ) : null}
        {inRoom && connection.state === 'connecting' ? (
          <Notice tone="info" testID="voice-connecting">
            {t('voice.connecting')}
          </Notice>
        ) : null}
        {inRoom && connection.state === 'reconnecting' ? (
          <Notice tone="info">{t('voice.reconnecting')}</Notice>
        ) : null}
        {inRoom && (connection.state === 'failed' || connection.state === 'disconnected') ? (
          <Notice tone="error" testID="voice-connection-lost">
            {t('voice.connectionLost')}
          </Notice>
        ) : null}
        {inRoom && !ticket.can_speak ? (
          <Notice tone="info" testID="voice-listen-only">
            {t('voice.listenOnly')}
          </Notice>
        ) : null}
        {connection.micDenied ? (
          <Notice tone="info" testID="voice-mic-denied">
            {t('voice.micDenied')}
          </Notice>
        ) : null}
        {joinError ? (
          <Notice tone="error" testID="voice-join-error">
            {joinError}
          </Notice>
        ) : null}

        <Text
          accessibilityRole="header"
          style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
        >
          {t('voice.inRoom', { count: people.length })}
        </Text>
        {people.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('voice.nobodyYet')}
          </Text>
        ) : null}
        <View style={styles.grid}>
          {people.map(({ user }) => {
            const talking = speaking.has(user.id);
            const mutedMe = user.id === meId && connection.muted;
            return (
              <View
                key={user.id}
                style={styles.person}
                testID={`voice-person-${user.id}`}
                accessibilityLabel={
                  talking ? t('voice.speakingA11y', { name: user.display_name }) : user.display_name
                }
              >
                <Avatar user={user} size={64} ring={talking} />
                <Text
                  numberOfLines={1}
                  style={[theme.typography.caption, { color: theme.colors.textPrimary }]}
                >
                  {user.id === meId ? t('voice.you') : user.display_name}
                </Text>
                {mutedMe ? (
                  <View testID="voice-me-muted" accessibilityLabel={t('voice.mutedA11y')}>
                    <Ionicons name="mic-off" size={14} color={theme.colors.textSecondary} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {live && supported && !inRoom ? (
          <Button
            label={t('voice.join')}
            onPress={() => join.mutate()}
            busy={join.isPending}
            testID="voice-join"
          />
        ) : null}
        {inRoom ? (
          <View style={styles.controls}>
            {ticket.can_speak && !connection.micDenied ? (
              <Pressable
                onPress={connection.toggleMute}
                disabled={connection.state !== 'connected'}
                accessibilityRole="button"
                accessibilityLabel={connection.muted ? t('voice.unmute') : t('voice.mute')}
                style={[
                  styles.round,
                  {
                    borderColor: theme.colors.borderAccent,
                    backgroundColor: connection.muted
                      ? theme.colors.surfaceRaised
                      : theme.colors.primaryMuted,
                  },
                ]}
                testID="voice-mute"
              >
                <Ionicons
                  name={connection.muted ? 'mic-off' : 'mic'}
                  size={28}
                  color={theme.colors.primary}
                />
              </Pressable>
            ) : null}
            <View style={styles.fill}>
              <Button
                label={t('voice.leave')}
                variant="secondary"
                onPress={leave}
                testID="voice-leave"
              />
            </View>
          </View>
        ) : null}
        {live && data.can_end ? (
          <Button
            label={t('voice.end')}
            variant="secondary"
            onPress={() => end.mutate()}
            busy={end.isPending}
            testID="voice-end"
          />
        ) : null}
        {end.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  person: { width: 76, alignItems: 'center', gap: 4 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  round: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
