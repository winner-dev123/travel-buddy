import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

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

/** A voice message in a chat (DM-017): play or pause, seek, speed, how far it got, its length. */
export function VoiceBubble({ media, mine, testID }: Props) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const audio = loadAudio();
  const length = media.duration_ms ?? 0;
  const color = mine ? theme.colors.onPrimary : theme.colors.textPrimary;
  const quiet = mine ? theme.colors.onPrimary : theme.colors.textSecondary;
  // The icon inside the filled play button takes the bubble's own colour.
  const bubble = mine ? theme.colors.primary : theme.colors.surfaceRaised;

  const state: 'update' | 'processing' | 'unavailable' | null = !audio
    ? 'update'
    : media.status === 'processing'
      ? 'processing'
      : media.status !== 'ready' || !media.url
        ? 'unavailable'
        : null;
  if (!audio || state) {
    const note =
      state === 'processing'
        ? t('messages.voiceProcessing')
        : state === 'unavailable'
          ? t('messages.voiceUnavailable')
          : t('messages.voiceNeedsUpdate');
    return (
      <View style={styles.row} testID={testID}>
        <View style={[styles.button, styles.outline, { borderColor: quiet }]}>
          {state === 'processing' ? (
            <ActivityIndicator size="small" color={quiet} />
          ) : (
            <Ionicons
              name={state === 'unavailable' ? 'alert-circle-outline' : 'mic-outline'}
              size={20}
              color={quiet}
            />
          )}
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
      bubble={bubble}
      testID={testID}
    />
  );
}

const SPEEDS = [1, 1.5, 2] as const;

function speedLabel(rate: number): string {
  return `${rate}×`;
}

function VoicePlayer({
  audio,
  media,
  length,
  color,
  quiet,
  bubble,
  testID,
}: {
  audio: AudioEngine;
  media: MediaRef;
  length: number;
  color: string;
  quiet: string;
  bubble: string;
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
  const [rate, setRate] = useState<number>(1);
  const [width, setWidth] = useState(0);

  useEffect(
    () => () => {
      if (playing === player) playing = null;
    },
    [player],
  );

  const total = length || Math.round((status.duration || 0) * 1000);
  const position = Math.round((status.currentTime || 0) * 1000);
  const finished = status.didJustFinish || (total > 0 && position >= total - 50);
  // Started and not at the end: paused clips keep their place on the bar.
  const started = !finished && (status.playing || position > 0);

  const fresh = () => {
    const expires = source.expires ? Date.parse(source.expires) : Number.POSITIVE_INFINITY;
    if (media.url && media.url !== source.url && expires - Date.now() < EXPIRY_MARGIN_MS) {
      player.replace(media.url);
      setSource({ url: media.url, expires: media.url_expires_at });
      player.setPlaybackRate(rate);
      return true;
    }
    return false;
  };

  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    if (playing && playing !== player) playing.pause();
    playing = player;
    if (!fresh() && finished) void player.seekTo(0);
    // Voice messages play in the foreground only (an audio tour may have turned background on).
    void audio
      .setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false })
      .catch(() => undefined);
    player.play();
  };

  // Tap anywhere on the bar to jump there.
  const seek = (x: number) => {
    if (width <= 0 || total <= 0) return;
    const fraction = Math.min(1, Math.max(0, x / width));
    void player.seekTo((fraction * total) / 1000);
  };

  const changeSpeed = () => {
    const next = SPEEDS[(SPEEDS.findIndex((speed) => speed === rate) + 1) % SPEEDS.length] ?? 1;
    setRate(next);
    player.setPlaybackRate(next);
  };

  const progress = total > 0 && started ? Math.min(1, position / total) : 0;
  const time = clock(started ? position : total);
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
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: color, opacity: pressed ? 0.7 : 1 },
        ]}
        testID={testID ? `${testID}-play` : undefined}
      >
        <Ionicons
          name={status.playing ? 'pause' : 'play'}
          size={18}
          color={bubble}
          style={status.playing ? undefined : styles.playIcon}
        />
      </Pressable>
      <View style={styles.fill}>
        <Pressable
          onPress={(event) => seek(event.nativeEvent.locationX)}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          accessibilityRole="adjustable"
          accessibilityLabel={t('messages.voiceSeek')}
          accessibilityValue={{ text: `${clock(started ? position : 0)} / ${clock(total)}` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => {
            const step = event.nativeEvent.actionName === 'increment' ? 5000 : -5000;
            const target = Math.min(total, Math.max(0, (started ? position : 0) + step));
            void player.seekTo(target / 1000);
          }}
          style={styles.bar}
          testID={testID ? `${testID}-seek` : undefined}
        >
          <View style={[styles.track, { backgroundColor: quiet, opacity: 0.3 }]} />
          <View
            style={[
              styles.track,
              styles.progress,
              { backgroundColor: color, width: `${progress * 100}%` },
            ]}
          />
          <View style={[styles.thumb, { backgroundColor: color, left: `${progress * 100}%` }]} />
        </Pressable>
        <View style={styles.meta}>
          <Text
            style={[theme.typography.caption, { color: quiet }]}
            testID={testID ? `${testID}-time` : undefined}
          >
            {time}
          </Text>
          {started ? (
            <Pressable
              onPress={changeSpeed}
              accessibilityRole="button"
              accessibilityLabel={t('messages.voiceSpeed', { speed: speedLabel(rate) })}
              hitSlop={8}
              style={({ pressed }) => [
                styles.speed,
                { borderColor: quiet, opacity: pressed ? 0.6 : 1 },
              ]}
              testID={testID ? `${testID}-speed` : undefined}
            >
              <Text style={[theme.typography.caption, styles.speedText, { color }]}>
                {speedLabel(rate)}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const BUTTON = 40;
const THUMB = 10;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 220 },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outline: { borderWidth: 1.5 },
  // The play triangle looks off-centre without a nudge to the right.
  playIcon: { marginLeft: 2 },
  fill: { flex: 1, justifyContent: 'center' },
  // A tall touch area around a thin track.
  bar: { height: 24, justifyContent: 'center' },
  track: { height: 3, borderRadius: 2 },
  progress: { position: 'absolute', left: 0 },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    marginLeft: -THUMB / 2,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 20,
  },
  speed: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1 },
  speedText: { fontWeight: '600' },
});
