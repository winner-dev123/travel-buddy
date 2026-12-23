import * as Router from 'expo-router';

/**
 * Whether this screen is the one on top. Tabs and screens under a pushed screen stay mounted, so
 * polling must check this or it keeps going for screens nobody is looking at.
 */
const useIsFocused: () => boolean =
  typeof Router.useIsFocused === 'function' ? Router.useIsFocused : () => true;

export function useScreenFocused(): boolean {
  return useIsFocused();
}

/** A conversation is "active" for this long after its last new message or keystroke. */
export const ACTIVE_FOR_MS = 45_000;
/** After this long without activity, polling settles at its slowest. */
export const IDLE_AFTER_MS = 3 * 60_000;

/**
 * How often to poll a chat without a live connection: every `baseMs` while people are writing,
 * twice as slowly after a quiet spell, and four times as slowly once the chat has gone idle. A new
 * message or the traveller typing brings it straight back to `baseMs`.
 */
export function chatPollInterval(baseMs: number, quietForMs: number): number {
  if (quietForMs < ACTIVE_FOR_MS) return baseMs;
  if (quietForMs < IDLE_AFTER_MS) return baseMs * 2;
  return baseMs * 4;
}
