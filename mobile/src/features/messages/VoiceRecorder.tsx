import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import { type AudioEngine, clock, VOICE_MAX_MS } from './voice';

const BUTTON = 44;
// Shorter than this is a slip of the thumb, not a message.
const MIN_MS = 800;

export type RecorderProblem = 'denied' | 'failed' | 'too_short';

export interface VoiceRecorderProps {
  audio: AudioEngine;
  /** The finished clip: a local file and the length the phone measured. */
  onSend: (uri: string, durationMs: number) => void;
  /** Thrown away, or a problem (no microphone permission, too short, the recorder failed). */
  onClose: (problem?: RecorderProblem) => void;
  /** The clip is being uploaded and sent. */
  busy: boolean;
}

/**
 * The message bar while recording (DM-017): a red dot and the time, a bin to throw the clip away
 * and the send button. Recording starts as soon as it appears (the mic button was the tap) and
 * stops itself at three minutes, the longest a voice message can be; the clip is then still
 * there to send. The clip is mono AAC at 64 kbit/s, about 1.4 MB for three minutes.
 */
export function VoiceRecorder({ audio, onSend, onClose, busy }: VoiceRecorderProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [options] = useState(() => ({
    ...audio.RecordingPresets.HIGH_QUALITY,
    numberOfChannels: 1,
    bitRate: 64_000,
  }));
  const recorder = audio.useAudioRecorder(options);
  const status = audio.useAudioRecorderState(recorder, 250);
  const [phase, setPhase] = useState<'starting' | 'recording' | 'stopped'>('starting');
  const [stoppedAt, setStoppedAt] = useState(0);
  // Stopped by the three-minute limit (not by a send that then failed).
  const [full, setFull] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  // Start at once; stop (and drop the clip) when the bar goes away without sending.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const permission = await audio.requestRecordingPermissionsAsync();
        if (!alive) return;
        if (!permission.granted) {
          close.current('denied');
          return;
        }
        await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (!alive) return;
        recorder.record();
        setPhase('recording');
      } catch {
        if (alive) close.current('failed');
      }
    })();
    return () => {
      alive = false;
      try {
        if (recorder.isRecording) void recorder.stop().catch(() => undefined);
      } catch {
        // already released with the screen
      }
      void audio.setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    };
  }, [audio, recorder]);

  const elapsed = phase === 'stopped' ? stoppedAt : status.durationMillis;
  // Three minutes: stop, and keep the clip for sending.
  const atMax = phase === 'recording' && status.durationMillis >= VOICE_MAX_MS;
  useEffect(() => {
    if (!atMax) return;
    const stopped = () => {
      setPhase('stopped');
      setStoppedAt(VOICE_MAX_MS);
      setFull(true);
    };
    recorder.stop().then(stopped, stopped);
  }, [atMax, recorder]);

  const send = async () => {
    if (busy || phase === 'starting') return;
    let length = elapsed;
    try {
      if (phase === 'recording') {
        await recorder.stop();
        length = Math.max(length, status.durationMillis);
        setPhase('stopped');
        setStoppedAt(length);
      }
    } catch {
      onClose('failed');
      return;
    }
    const uri = recorder.uri;
    if (!uri) {
      onClose('failed');
      return;
    }
    if (length < MIN_MS) {
      onClose('too_short');
      return;
    }
    onSend(uri, Math.min(length, VOICE_MAX_MS));
  };

  // A slow blink on the red dot while the microphone is on.
  const [blink] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (phase !== 'recording' || reduceMotion) {
      blink.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 0.25, duration: 600, useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [blink, phase, reduceMotion]);

  const time = clock(elapsed);
  return (
    <View style={styles.row} testID="voice-recorder">
      <Pressable
        onPress={() => onClose()}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={t('messages.voiceDiscard')}
        hitSlop={6}
        style={({ pressed }) => [
          styles.round,
          { borderColor: theme.colors.borderStrong, opacity: pressed ? 0.6 : 1 },
        ]}
        testID="voice-discard"
      >
        <Ionicons name="trash-outline" size={21} color={theme.colors.danger} />
      </Pressable>
      <View
        style={[
          styles.field,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.primary },
        ]}
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={
          phase === 'stopped'
            ? t('messages.voiceReady', { time })
            : t('messages.voiceRecording', { time })
        }
        testID="voice-timer"
      >
        <Animated.View
          style={[
            styles.dot,
            {
              backgroundColor:
                phase === 'stopped' ? theme.colors.textSecondary : theme.colors.danger,
              opacity: blink,
            },
          ]}
        />
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>{time}</Text>
        <Text
          numberOfLines={1}
          style={[theme.typography.caption, styles.hint, { color: theme.colors.textSecondary }]}
        >
          {phase === 'starting'
            ? t('messages.voiceStarting')
            : phase === 'stopped'
              ? t(full ? 'messages.voiceMaxReached' : 'messages.voiceStopped')
              : t('messages.voiceHint', { max: clock(VOICE_MAX_MS) })}
        </Text>
      </View>
      <Pressable
        onPress={() => void send()}
        disabled={busy || phase === 'starting'}
        accessibilityRole="button"
        accessibilityLabel={t('messages.voiceSend')}
        accessibilityState={{ disabled: busy || phase === 'starting', busy }}
        hitSlop={6}
        style={({ pressed }) => [
          styles.round,
          styles.send,
          { backgroundColor: theme.colors.primary, opacity: pressed ? 0.75 : 1 },
        ]}
        testID="voice-send"
      >
        {busy ? (
          <ActivityIndicator color={theme.colors.onPrimary} />
        ) : (
          <Ionicons name="paper-plane" size={20} color={theme.colors.onPrimary} />
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  round: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  send: { borderWidth: 0 },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: BUTTON,
    borderWidth: 1,
    borderRadius: BUTTON / 2,
    paddingHorizontal: 16,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  hint: { flex: 1 },
});
