import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { MediaRef } from '@/features/feed/types';
import { useAppTheme } from '@/theme/useAppTheme';

import { type AudioEngine, clock, loadAudio } from './voice';

type Player = ReturnType<AudioEngine['createAudioPlayer']>;

// One voice message plays at a time: starting one pauses the one before.
let playing: Player | null = null;

// A signed URL this close to expiring is fetched again before playing.
const EXPIRY_MARGIN_MS = 15_000;

interface Props {
  media: MediaRef;
  /** On the sender's own (gold) bubble. */
  mine: boolean;
  testID?: string;
}

/** A voice message in a chat (DM-017): play or pause, how far it got, and its length. */
export function VoiceBubble({ media, mine, testID }: Props) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const audio = loadAudio();
  const length = media.duration_ms ?? 0;
  const color = mine ? theme.colors.onPrimary : theme.colors.textPrimary;
  const quiet = mine ? theme.colors.onPrimary : theme.colors.textSecondary;

  const note = !audio
    ? t('messages.voiceNeedsUpdate')
    : media.status === 'processing'
      ? t('messages.voiceProcessing')
      : media.status !== 'ready' || !media.url
        ? t('messages.voiceUnavailable')
        : null;
  if (!audio || note) {
    return (
      <View style={styles.row} testID={testID}>
        <View style={[styles.button, { borderColor: quiet }]}>
          <Ionicons name="mic-outline" size={18} color={quiet} />
        </View>
        <View style={styles.fill}>
          <Text style={[theme.typography.label, { color }]}>
            {t('messages.voicePreview')}
            {length ? ` · ${clock(length)}` : ''}
          </Text>
          <Text style={[theme.typography.caption, { color: quiet }]}>{note}</Text>
        </View>
      </View>
    );
  }
  return (
    <VoicePlayer
      audio={audio}
      media={media}
      length={length}
      color={color}
      quiet={quiet}
      testID={testID}
    />
  );
}

function VoicePlayer({
  audio,
  media,
  length,
  color,
  quiet,
  testID,
}: {
  audio: AudioEngine;
  media: MediaRef;
  length: number;
  color: string;
  quiet: string;
  testID?: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  // The list is reloaded often and every load signs a new URL: the player keeps the one it was
  // made with (a new source would restart it) and takes the latest only when that one expires.
  const [first] = useState(() => ({ url: media.url, expires: media.url_expires_at }));
  const [source, setSource] = useState(first);
  const player = audio.useAudioPlayer(first.url ?? undefined);
  const status = audio.useAudioPlayerStatus(player);

  useEffect(
    () => () => {
      if (playing === player) playing = null;
    },
    [player],
  );

  const total = length || Math.round((status.duration || 0) * 1000);
  const position = Math.round((status.currentTime || 0) * 1000);
  const finished = status.didJustFinish || (total > 0 && position >= total - 50);

  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    if (playing && playing !== player) playing.pause();
    playing = player;
    const expires = source.expires ? Date.parse(source.expires) : Number.POSITIVE_INFINITY;
    if (media.url && media.url !== source.url && expires - Date.now() < EXPIRY_MARGIN_MS) {
      player.replace(media.url);
      setSource({ url: media.url, expires: media.url_expires_at });
    } else if (finished) {
      void player.seekTo(0);
    }
    void audio.setAudioModeAsync({ playsInSilentMode: true }).catch(() => undefined);
    player.play();
  };

  const progress = total > 0 && status.playing ? Math.min(1, position / total) : 0;
  const time = clock(status.playing ? position : total);
  return (
    <View style={styles.row} testID={testID}>
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={
          status.playing
            ? t('messages.voicePause')
            : t('messages.voicePlay', { time: clock(total) })
        }
        hitSlop={6}
        style={({ pressed }) => [styles.button, { borderColor: color, opacity: pressed ? 0.6 : 1 }]}
        testID={testID ? `${testID}-play` : undefined}
      >
        <Ionicons name={status.playing ? 'pause' : 'play'} size={18} color={color} />
      </Pressable>
      <View style={styles.fill}>
        <View style={styles.bar}>
          <View style={[styles.track, { backgroundColor: quiet, opacity: 0.35 }]} />
          <View
            style={[
              styles.track,
              styles.progress,
              { backgroundColor: color, width: `${progress * 100}%` },
            ]}
          />
        </View>
        <Text
          style={[theme.typography.caption, styles.time, { color: quiet }]}
          testID={testID ? `${testID}-time` : undefined}
        >
          {time}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 200 },
  button: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: { flex: 1, justifyContent: 'center' },
  bar: { height: 3, justifyContent: 'center' },
  track: { height: 3, borderRadius: 2 },
  progress: { position: 'absolute', top: 0, left: 0 },
  time: { marginTop: 6 },
});
