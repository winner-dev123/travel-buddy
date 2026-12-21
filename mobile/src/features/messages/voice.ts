import { requireOptionalNativeModule } from 'expo';

/**
 * Voice messages (DM-017, ADR-0040). `expo-audio` is native: builds made before it was added
 * don't have it, and loading the package there throws while it initialises. It is checked first
 * and loaded lazily, so an older build shows voice messages it can't play instead of crashing.
 */

export type AudioEngine = typeof import('expo-audio');

let engine: AudioEngine | null | undefined;

/* eslint-disable @typescript-eslint/no-require-imports -- lazy on purpose (see above) */
export function loadAudio(): AudioEngine | null {
  if (engine !== undefined) return engine;
  if (!requireOptionalNativeModule('ExpoAudio')) {
    engine = null;
    return engine;
  }
  try {
    engine = require('expo-audio') as AudioEngine;
  } catch {
    engine = null;
  }
  return engine;
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** For tests: forget the loaded engine. */
export function resetAudio(): void {
  engine = undefined;
}

/** The longest voice message (the server refuses longer clips). */
export const VOICE_MAX_MS = 180_000;

/** "0:07", "2:45": the length of a voice message. */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
