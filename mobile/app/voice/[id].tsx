import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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
import { RoomChat } from '@/features/voice/RoomChat';
import { Seat } from '@/features/voice/Seat';
import { useAppTheme } from '@/theme/useAppTheme';

/** A group voice room (ADR-0039): eight seats in two rows, the waiting queue below them, who is
 * talking, mute, leave and end, and the group's chat (VOICE-007..009). */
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
  const micOn = new Set(connection.micOn);
  const seated = data.participants.filter((p) => p.seated);
  const waiting = data.participants.filter((p) => !p.seated);
  // Two rows of four: the seated in the order they came in, then the free seats.
  const seats = Array.from({ length: data.seats }, (_, i) => seated[i]?.user ?? null);
  const myPlace = waiting.findIndex((p) => p.user.id === meId);
  // In the queue while seats are free: restricted, so listening only.
  const listenOnly = inRoom && !connection.canSpeak && seated.length < data.seats;
  const leave = () => {
    setTicket(null);
    router.back();
  };
  // Anyone in the room (seated, waiting or writing) opens their profile; the call keeps going.
  const openProfile = (userId: string) =>
    router.push({ pathname: '/user/[id]', params: { id: userId } });

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('voice.title') }} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 96 : 0}
        style={styles.fill}
      >
        <View style={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
          <View style={styles.header}>
            <View style={styles.fill}>
              <View style={styles.titleRow}>
                <Text
                  style={[
                    theme.typography.overline,
                    styles.chip,
                    {
                      color: live ? theme.colors.primary : theme.colors.textSecondary,
                      borderColor: theme.colors.borderAccent,
                    },
                  ]}
                  testID="voice-room-status"
                >
                  {live ? t('voice.live') : t('voice.endedLabel')}
                </Text>
                <Text
                  style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                  testID="voice-seats-taken"
                >
                  {t('voice.seatsTaken', { taken: seated.length, seats: data.seats })}
                  {waiting.length ? ` · ${t('voice.waiting', { count: waiting.length })}` : ''}
                </Text>
              </View>
              <Text
                numberOfLines={2}
                style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
                testID="voice-room-title"
              >
                {data.title}
              </Text>
              {data.created_by ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {t('voice.hostedBy', { name: data.created_by.display_name })}
                </Text>
              ) : null}
            </View>
            {inRoom ? (
              <Pressable
                onPress={leave}
                accessibilityRole="button"
                accessibilityLabel={t('voice.leave')}
                hitSlop={8}
                style={[
                  styles.small,
                  { borderColor: theme.colors.borderAccent, backgroundColor: theme.colors.surface },
                ]}
                testID="voice-leave"
              >
                <Ionicons name="power" size={20} color={theme.colors.primary} />
              </Pressable>
            ) : null}
          </View>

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
          {listenOnly ? (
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

          {live ? (
            <View style={styles.seats} testID="voice-seats">
              {seats.map((user, i) => (
                <Seat
                  key={user?.id ?? `free-${i}`}
                  user={user}
                  number={i + 1}
                  isMe={user?.id === meId}
                  onOpen={openProfile}
                  speaking={user ? speaking.has(user.id) : false}
                  muted={
                    inRoom &&
                    connection.state === 'connected' &&
                    user !== null &&
                    (user.id === meId ? connection.muted : !micOn.has(user.id))
                  }
                />
              ))}
            </View>
          ) : null}

          {live && waiting.length > 0 ? (
            <View
              style={[
                styles.queue,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderAccent },
              ]}
              testID="voice-queue"
              accessibilityLabel={t('voice.waiting', { count: waiting.length })}
            >
              <View style={styles.queueFaces}>
                {waiting.slice(0, 6).map(({ user }) => (
                  <Pressable
                    key={user.id}
                    onPress={() => openProfile(user.id)}
                    accessibilityRole="button"
                    accessibilityLabel={user.id === meId ? t('voice.you') : user.display_name}
                    accessibilityHint={t('voice.profileHint')}
                    hitSlop={4}
                    testID={`voice-waiting-${user.id}`}
                  >
                    <Avatar user={user} size={26} />
                  </Pressable>
                ))}
              </View>
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('voice.waiting', { count: waiting.length })}
              </Text>
            </View>
          ) : null}
          {inRoom && myPlace >= 0 && !listenOnly ? (
            <Text
              style={[theme.typography.caption, { color: theme.colors.primary }]}
              testID="voice-my-place"
            >
              {t('voice.queuePlace', { place: myPlace + 1 })}
            </Text>
          ) : null}

          <View style={styles.controls}>
            {live && supported && !inRoom ? (
              <View style={styles.fill}>
                <Button
                  label={t('voice.join')}
                  onPress={() => join.mutate()}
                  busy={join.isPending}
                  testID="voice-join"
                />
              </View>
            ) : null}
            {inRoom && connection.canSpeak && !connection.micDenied ? (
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
                  size={24}
                  color={theme.colors.primary}
                />
              </Pressable>
            ) : null}
            {live && data.can_end ? (
              <View style={styles.fill}>
                <Button
                  label={t('voice.end')}
                  variant="secondary"
                  onPress={() =>
                    // Everyone is cut off at once: ask first, like blocking someone.
                    Alert.alert(t('voice.endTitle'), t('voice.endBody'), [
                      { text: t('common.cancel'), style: 'cancel' },
                      {
                        text: t('voice.endConfirm'),
                        style: 'destructive',
                        onPress: () => end.mutate(),
                      },
                    ])
                  }
                  busy={end.isPending}
                  testID="voice-end"
                />
              </View>
            ) : null}
          </View>
          {end.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
        </View>

        {live ? <RoomChat groupId={data.group_id} onOpenProfile={openProfile} /> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { marginTop: 32 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  seats: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 },
  queue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  queueFaces: { flexDirection: 'row', gap: 4 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  small: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  round: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
