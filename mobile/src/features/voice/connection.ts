import { useCallback, useEffect, useRef, useState } from 'react';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

import type { VoiceRoomJoin } from './api';

/**
 * The LiveKit side of a voice room (ADR-0039). `@livekit/react-native` and its WebRTC module are
 * native: Expo Go and builds made before they were added don't have them, so they load lazily and
 * a missing module only means "voice needs the full app" instead of a crash.
 */

type LiveKitClient = typeof import('livekit-client');
type LiveKitNative = typeof import('@livekit/react-native');
type Room = InstanceType<LiveKitClient['Room']>;

export interface VoiceEngine {
  client: LiveKitClient;
  native: LiveKitNative;
}

let engine: VoiceEngine | null | undefined;

/** Whether this build has LiveKit's native modules (looked up the way the packages do). Loading
 * the packages without them throws while the module initialises, which Metro reports as a fatal
 * error even inside a try/catch, so they are checked first. */
export function voiceSupported(): boolean {
  return Boolean(NativeModules.LKRNWebRTCModule && NativeModules.LivekitReactNativeModule);
}

/* eslint-disable @typescript-eslint/no-require-imports -- lazy on purpose: the native modules
   are absent from Expo Go and older builds. */
export function loadVoiceEngine(): VoiceEngine | null {
  if (engine !== undefined) return engine;
  if (!voiceSupported()) {
    engine = null;
    return engine;
  }
  try {
    const native = require('@livekit/react-native') as LiveKitNative;
    const client = require('livekit-client') as LiveKitClient;
    native.registerGlobals();
    engine = { client, native };
  } catch {
    engine = null;
  }
  return engine;
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** For tests: forget the loaded engine. */
export function resetVoiceEngine(): void {
  engine = undefined;
}

export type VoiceState =
  'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed' | 'unsupported';

export interface VoiceConnection {
  state: VoiceState;
  /** Has a seat: the voice server lets this phone talk. Changes while connected, when a seat
   * frees up for someone waiting (or a seat taken at the same moment goes back to the queue). */
  canSpeak: boolean;
  /** User ids (LiveKit identities) talking right now. */
  speaking: string[];
  /** Other people whose microphone is on (seats start muted). */
  micOn: string[];
  muted: boolean;
  /** The phone refused the microphone: listening only. */
  micDenied: boolean;
  toggleMute: () => void;
}

async function microphoneAllowed(): Promise<boolean> {
  if (Platform.OS !== 'android') return true; // iOS asks when the microphone is first used
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

interface Status {
  /** The ticket this status belongs to: a new ticket starts over at "connecting". */
  join: VoiceRoomJoin;
  state: VoiceState;
  canSpeak: boolean;
  speaking: string[];
  micOn: string[];
  muted: boolean;
  micDenied: boolean;
}

/** Connected while `join` is set; leaving (or unmounting) disconnects. `onPeopleChanged` runs
 * when this phone connects and when someone else comes or goes, so the room's list can catch up
 * without waiting for the server to hear from LiveKit. */
export function useVoiceConnection(
  join: VoiceRoomJoin | null,
  onPeopleChanged?: () => void,
): VoiceConnection {
  const [status, setStatus] = useState<Status | null>(null);
  const roomRef = useRef<Room | null>(null);
  const peopleChanged = useRef(onPeopleChanged);
  useEffect(() => {
    peopleChanged.current = onPeopleChanged;
  }, [onPeopleChanged]);
  const supported = join ? loadVoiceEngine() !== null : true;

  useEffect(() => {
    const voice = join ? loadVoiceEngine() : null;
    if (!join || !voice) return undefined;
    const update = (patch: Partial<Status>) =>
      setStatus((previous) => ({
        ...(previous?.join === join
          ? previous
          : {
              join,
              state: 'connecting',
              canSpeak: join.can_speak,
              speaking: [],
              micOn: [],
              muted: true,
              micDenied: false,
            }),
        ...patch,
      }));
    const { Room: RoomClass, RoomEvent } = voice.client;
    // A seat starts muted: the microphone goes live only when the member taps it, so nobody
    // talks (or sends the noise around them) by just walking in or being moved up from the queue.
    const takeSeat = async (seat: boolean) => {
      if (!seat) {
        if (active) update({ canSpeak: false, muted: true });
        return;
      }
      const micDenied = !(await microphoneAllowed());
      if (active) update({ canSpeak: true, muted: true, micDenied });
    };
    const { AudioSession } = voice.native;
    const room = new RoomClass({ adaptiveStream: false, dynacast: false });
    roomRef.current = room;
    let active = true;
    // Whose microphone is on: seats start muted, so a mic-off badge is the usual state.
    const mics = () => {
      if (!active) return;
      const on = [...(room.remoteParticipants?.values() ?? [])]
        .filter((participant) => participant.isMicrophoneEnabled)
        .map((participant) => participant.identity);
      update({ micOn: on });
    };
    const changed = () => {
      mics();
      if (active) peopleChanged.current?.();
    };
    room
      .on(RoomEvent.ParticipantConnected, changed)
      .on(RoomEvent.ParticipantDisconnected, changed)
      .on(RoomEvent.TrackPublished, mics)
      .on(RoomEvent.TrackUnpublished, mics)
      .on(RoomEvent.TrackMuted, mics)
      .on(RoomEvent.TrackUnmuted, mics)
      .on(RoomEvent.ParticipantPermissionsChanged, (previous, participant) => {
        // The server gave us a seat from the queue, or took back a seat taken at the same time.
        if (participant !== room.localParticipant) return;
        const seat = participant.permissions?.canPublish === true;
        if (previous?.canPublish === seat) return; // nothing changed for us: no reload
        void takeSeat(seat).catch(() => undefined);
        changed();
      })
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        if (active) update({ speaking: speakers.map((participant) => participant.identity) });
      })
      .on(RoomEvent.Reconnecting, () => {
        if (active) update({ state: 'reconnecting' });
      })
      .on(RoomEvent.Reconnected, () => {
        if (active) update({ state: 'connected' });
      })
      .on(RoomEvent.Disconnected, () => {
        if (active) update({ state: 'disconnected' });
      });
    void (async () => {
      try {
        await AudioSession.startAudioSession();
        await room.connect(join.server_url, join.token);
        if (active) update({ state: 'connected', muted: true });
        await takeSeat(join.can_speak);
        changed();
      } catch {
        if (active) update({ state: 'failed' });
      }
    })();
    return () => {
      active = false;
      roomRef.current = null;
      void room.disconnect().finally(() => AudioSession.stopAudioSession());
    };
  }, [join]);

  const current = join && status?.join === join ? status : null;
  const state: VoiceState = !join
    ? 'idle'
    : !supported
      ? 'unsupported'
      : (current?.state ?? 'connecting');
  const canSpeak = current?.canSpeak ?? join?.can_speak ?? false;
  const muted = current?.muted ?? true;
  const micDenied = current?.micDenied ?? false;

  const toggleMute = useCallback(() => {
    const room = roomRef.current;
    if (!room || !canSpeak || micDenied) return;
    const next = !muted;
    setStatus((previous) => (previous ? { ...previous, muted: next } : previous));
    room.localParticipant.setMicrophoneEnabled(!next).catch(() => {
      setStatus((previous) => (previous ? { ...previous, muted: !next } : previous));
    });
  }, [canSpeak, micDenied, muted]);

  return {
    state,
    canSpeak,
    speaking: current?.speaking ?? [],
    micOn: current?.micOn ?? [],
    muted,
    micDenied,
    toggleMute,
  };
}
