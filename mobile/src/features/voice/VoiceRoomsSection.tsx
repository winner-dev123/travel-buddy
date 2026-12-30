import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { ApiProblem, getApiClient } from '@/api';
import { Button, Notice, TextField } from '@/components/Form';
import { Avatar } from '@/features/feed/PostCard';
import { useRealtimeStore } from '@/features/realtime/store';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import { listVoiceRooms, startVoiceRoom, TITLE_MAX, voiceKeys, type VoiceRoom } from './api';

/** How often the room list is re-read while realtime is down (new rooms, who is in them). */
export const ROOMS_POLL_MS = 15_000;

/** The group screen's live voice rooms (ADR-0039): a card per room with who is in it, to join
 * one, or start one. */
export function VoiceRoomsSection({
  groupId,
  canStart,
}: {
  groupId: string;
  /** Active, unrestricted members of an active group. */
  canStart: boolean;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState<string | null>(null);
  const realtimeOnline = useRealtimeStore((state) => state.status === 'online');
  const rooms = useQuery({
    queryKey: voiceKeys.group(groupId),
    queryFn: () => listVoiceRooms(getApiClient(), groupId),
    refetchInterval: realtimeOnline ? false : ROOMS_POLL_MS,
  });
  const open = (room: VoiceRoom) =>
    router.push({ pathname: '/voice/[id]', params: { id: room.id, join: '1' } });
  const start = useMutation({
    mutationFn: () => startVoiceRoom(getApiClient(), groupId, (title ?? '').trim()),
    onSuccess: (room) => {
      setTitle(null);
      void queryClient.invalidateQueries({ queryKey: voiceKeys.group(groupId) });
      open(room);
    },
  });
  const startError =
    start.error instanceof ApiProblem
      ? start.error.code === 'voice_room_limit'
        ? t('voice.limit')
        : start.error.code === 'voice_unavailable'
          ? t('voice.unavailable')
          : start.error.code === 'member_restricted'
            ? t('voice.restricted')
            : t('user.actionFailed')
      : start.isError
        ? t('user.actionFailed')
        : null;
  const live = rooms.data ?? [];

  return (
    <View style={{ gap: theme.spacing[2] }} testID="voice-rooms">
      <Text
        accessibilityRole="header"
        style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
      >
        {t('voice.sectionTitle')}
      </Text>
      {/* A failed background refresh keeps the rooms already shown; only a list that never
          loaded is an error. */}
      {rooms.isError && rooms.data === undefined ? (
        <Notice tone="error" testID="voice-rooms-error">
          {t('voice.loadFailed')}
        </Notice>
      ) : live.length === 0 && rooms.isSuccess ? (
        <Text
          style={[theme.typography.body, { color: theme.colors.textSecondary }]}
          testID="voice-rooms-empty"
        >
          {t('voice.noneLive')}
        </Text>
      ) : null}
      {live.map((room) => {
        const faces = room.participants.slice(0, 5);
        const more = room.participants.length - faces.length;
        return (
          <Pressable
            key={room.id}
            onPress={() => open(room)}
            accessibilityRole="button"
            accessibilityLabel={t('voice.joinA11y', { title: room.title })}
            style={({ pressed }) => [
              styles.card,
              {
                borderColor: theme.colors.borderAccent,
                backgroundColor: pressed ? theme.colors.surfaceRaised : theme.colors.surface,
              },
            ]}
            testID={`voice-room-${room.id}`}
          >
            <View style={styles.top}>
              <Waveform color={theme.colors.primary} />
              <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
                {t('voice.live')}
              </Text>
              <View style={[styles.count, { backgroundColor: theme.colors.surfaceRaised }]}>
                <Ionicons name="people" size={12} color={theme.colors.textSecondary} />
                <Text
                  style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                  testID={`voice-room-count-${room.id}`}
                >
                  {room.participants.length}
                </Text>
              </View>
              <View style={styles.fill} />
              <Text style={[theme.typography.bodyStrong, { color: theme.colors.primary }]}>
                {t('voice.join')}
              </Text>
            </View>
            {faces.length ? (
              <View style={styles.faces}>
                {faces.map(({ user }) => (
                  <Avatar key={user.id} user={user} size={36} />
                ))}
                {more > 0 ? (
                  <View style={[styles.more, { backgroundColor: theme.colors.surfaceRaised }]}>
                    <Text style={[theme.typography.caption, { color: theme.colors.textPrimary }]}>
                      +{more}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : (
              <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {t('voice.nobodyYet')}
              </Text>
            )}
            <View style={styles.titleRow}>
              <Ionicons name="chatbubble-ellipses-outline" size={16} color={theme.colors.primary} />
              <Text
                numberOfLines={1}
                style={[
                  theme.typography.bodyStrong,
                  styles.fill,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {room.title}
              </Text>
            </View>
          </Pressable>
        );
      })}
      {canStart ? (
        title === null ? (
          <Button
            label={t('voice.start')}
            variant="secondary"
            onPress={() => setTitle('')}
            testID="voice-start"
          />
        ) : (
          <View style={{ gap: theme.spacing[2] }} testID="voice-start-form">
            <TextField
              label={t('voice.roomTitle')}
              value={title}
              onChangeText={setTitle}
              maxLength={TITLE_MAX}
              placeholder={t('voice.roomTitlePlaceholder')}
              testID="voice-start-title"
            />
            {startError ? (
              <Notice tone="error" testID="voice-start-error">
                {startError}
              </Notice>
            ) : null}
            <Button
              label={t('voice.startNow')}
              onPress={() => start.mutate()}
              disabled={title.trim().length === 0}
              busy={start.isPending}
              testID="voice-start-go"
            />
            <Button
              label={t('common.cancel')}
              variant="secondary"
              onPress={() => setTitle(null)}
              testID="voice-start-cancel"
            />
          </View>
        )
      ) : null}
    </View>
  );
}

/** Heights the four bars move between while a room is live: each starts at its rest height. */
const BAR_RANGES: readonly (readonly [number, number])[] = [
  [8, 15],
  [14, 6],
  [10, 16],
  [16, 9],
];
const BAR_MS = [420, 520, 360, 470];

/** Four bars of a sound wave: the mark of a live voice room. They rise and fall like a level
 * meter while the room is live, and stand still when the system asks for reduced motion. */
export function Waveform({ color }: { color: string }) {
  const reduceMotion = useReduceMotion();
  const levels = useRef(BAR_RANGES.map(() => new Animated.Value(0))).current;
  useEffect(() => {
    if (reduceMotion) {
      levels.forEach((level) => level.setValue(0));
      return;
    }
    const loops = levels.map((level, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(level, {
            toValue: 1,
            duration: BAR_MS[i] ?? 450,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: false,
          }),
          Animated.timing(level, {
            toValue: 0,
            duration: BAR_MS[i] ?? 450,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: false,
          }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [levels, reduceMotion]);
  return (
    <View
      style={styles.wave}
      accessibilityElementsHidden
      importantForAccessibility="no"
      testID="voice-waveform"
    >
      {levels.map((level, i) => {
        const [rest, peak] = BAR_RANGES[i] ?? [8, 8];
        return (
          <Animated.View
            key={i}
            style={[
              styles.bar,
              {
                height: level.interpolate({ inputRange: [0, 1], outputRange: [rest, peak] }),
                backgroundColor: color,
              },
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: {
    gap: 10,
    padding: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 16 },
  bar: { width: 3, borderRadius: 2 },
  count: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  faces: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  more: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
