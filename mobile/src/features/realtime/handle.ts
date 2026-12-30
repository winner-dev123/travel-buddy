import { getApiClient } from '@/api';
import { setTyping } from '@/features/messages/api';

import type { RealtimeClient } from './client';

/** The app's realtime connection while one exists (set by `RealtimeProvider`). */
export const realtimeHandle: { current: RealtimeClient | null } = { current: null };

/** How typing goes out without a live connection (replaced in tests). */
export const typingOverHttp = {
  send: (conversationId: string, typing: boolean): Promise<unknown> =>
    setTyping(getApiClient(), conversationId, typing),
};

/** Over the socket a start is repeated every 3 s; over HTTP every 4 s (each lasts 8 s). */
const SOCKET_REPEAT_MS = 3000;
const HTTP_REPEAT_MS = 4000;

const lastStart: Record<string, number> = {};
const lastHttpStart: Record<string, number> = {};

/**
 * Tell the other members whether I'm typing (docs/06 §4.1): `typing.start` at most every 3 s
 * while the draft has text, `typing.stop` once when it doesn't (sent, cleared, left the chat).
 * Without a live connection (the serverless API has no realtime gateway) the same goes to
 * `PUT /v1/conversations/{id}/typing`, a little less often. Typing is a courtesy: never queued,
 * failures are ignored.
 */
export function reportTyping(
  conversationId: string,
  typing: boolean,
  now: number = Date.now(),
): void {
  const client = realtimeHandle.current;
  if (!client?.isOnline) {
    delete lastStart[conversationId];
    reportOverHttp(conversationId, typing, now);
    return;
  }
  if (lastHttpStart[conversationId] !== undefined && !typing) {
    // Started over HTTP before the socket came back: stop it the same way.
    reportOverHttp(conversationId, false, now);
  }
  delete lastHttpStart[conversationId];
  if (typing) {
    const last = lastStart[conversationId];
    if (last === undefined || now - last >= SOCKET_REPEAT_MS) {
      if (client.send('typing.start', { conversation_id: conversationId })) {
        lastStart[conversationId] = now;
      }
    }
    return;
  }
  if (lastStart[conversationId] !== undefined) {
    client.send('typing.stop', { conversation_id: conversationId });
    delete lastStart[conversationId];
  }
}

function reportOverHttp(conversationId: string, typing: boolean, now: number): void {
  if (typing) {
    const last = lastHttpStart[conversationId];
    if (last === undefined || now - last >= HTTP_REPEAT_MS) {
      lastHttpStart[conversationId] = now;
      void typingOverHttp.send(conversationId, true).catch(() => undefined);
    }
    return;
  }
  if (lastHttpStart[conversationId] !== undefined) {
    delete lastHttpStart[conversationId];
    void typingOverHttp.send(conversationId, false).catch(() => undefined);
  }
}
