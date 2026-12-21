import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/features/feed/PostCard';
import type { UserSummary } from '@/features/feed/types';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

export const SEAT_AVATAR = 56;
const RING = SEAT_AVATAR + 10;

/** A gold ring that keeps rippling out while someone talks (VOICE-009); a still ring when the
 * phone asks for reduced motion. */
function SpeakingRing() {
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) return undefined;
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1100,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(0);
    };
  }, [pulse, reduceMotion]);
  const ring = { borderColor: theme.colors.primary };
  return (
    <>
      <View pointerEvents="none" style={[styles.ring, ring]} testID="voice-speaking-ring" />
      {reduceMotion ? null : (
        <Animated.View
          pointerEvents="none"
          testID="voice-speaking-pulse"
          style={[
            styles.ring,
            ring,
            {
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
              transform: [
                { scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] }) },
              ],
            },
          ]}
        />
      )}
    </>
  );
}

/** One of the room's seats: the person on it, or its number while it's free. */
export function Seat({
  user,
  number,
  isMe,
  speaking,
  muted,
  onOpen,
}: {
  user: UserSummary | null;
  number: number;
  isMe: boolean;
  speaking: boolean;
  muted: boolean;
  /** Tapping the person opens their profile. */
  onOpen?: (userId: string) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  if (!user) {
    return (
      <View
        style={styles.seat}
        testID={`voice-seat-${number}`}
        accessibilityLabel={t('voice.freeSeatA11y', { number })}
      >
        <View
          style={[
            styles.free,
            { borderColor: theme.colors.borderAccent, backgroundColor: theme.colors.surface },
          ]}
        >
          <Ionicons name="mic-outline" size={20} color={theme.colors.textSecondary} />
        </View>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {number}
        </Text>
      </View>
    );
  }
  const name = isMe ? t('voice.you') : user.display_name;
  return (
    <Pressable
      onPress={onOpen ? () => onOpen(user.id) : undefined}
      disabled={!onOpen}
      accessibilityRole={onOpen ? 'button' : undefined}
      accessibilityHint={onOpen ? t('voice.profileHint') : undefined}
      style={({ pressed }) => [styles.seat, pressed ? styles.pressed : null]}
      testID={`voice-person-${user.id}`}
      accessibilityLabel={speaking ? t('voice.speakingA11y', { name }) : name}
    >
      <View style={styles.face}>
        {speaking ? <SpeakingRing /> : null}
        <Avatar user={user} size={SEAT_AVATAR} />
        {muted ? (
          <View
            style={[
              styles.badge,
              { backgroundColor: theme.colors.surfaceRaised, borderColor: theme.colors.background },
            ]}
            testID={isMe ? 'voice-me-muted' : `voice-muted-${user.id}`}
            accessibilityLabel={isMe ? t('voice.mutedA11y') : t('voice.micOffA11y', { name })}
          >
            <Ionicons name="mic-off" size={12} color={theme.colors.textSecondary} />
          </View>
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        style={[
          theme.typography.caption,
          { color: speaking ? theme.colors.primary : theme.colors.textPrimary },
        ]}
      >
        {name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  seat: { width: '25%', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  pressed: { opacity: 0.7 },
  face: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  ring: {
    position: 'absolute',
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: 2,
  },
  free: {
    width: SEAT_AVATAR,
    height: SEAT_AVATAR,
    borderRadius: SEAT_AVATAR / 2,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    margin: 5,
  },
  badge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
