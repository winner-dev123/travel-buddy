import type { ApiClient } from '@/api';
import type { UserSummary } from '@/features/feed/types';

/** Group voice rooms (ADR-0039): the API keeps the rooms, LiveKit carries the audio. */

/** Contract `VoiceRoomParticipant`. */
export interface VoiceRoomParticipant {
  user: UserSummary;
  joined_at: string;
  /** On a seat (talking); otherwise listening in the waiting queue. */
  seated: boolean;
}

/** Contract `VoiceRoom`. */
export interface VoiceRoom {
  id: string;
  group_id: string;
  title: string;
  status: 'live' | 'ended';
  created_by: UserSummary | null;
  created_at: string;
  ended_at: string | null;
  /** The seated first, then the waiting queue, each in the order they came in. */
  participants: VoiceRoomParticipant[];
  /** How many can talk at a time (8). */
  seats: number;
  max_participants: number;
  can_end: boolean;
}

/** Contract `VoiceRoomJoin`: what the LiveKit client needs to connect. */
export interface VoiceRoomJoin {
  room: VoiceRoom;
  server_url: string;
  token: string;
  /** A seat now; false means the waiting queue (or restricted: listen only). */
  can_speak: boolean;
  expires_at: string;
}

export const TITLE_MAX = 60;

export const voiceKeys = {
  group: (groupId: string) => ['voice', 'group', groupId] as const,
  room: (roomId: string) => ['voice', 'room', roomId] as const,
};

export async function listVoiceRooms(client: ApiClient, groupId: string): Promise<VoiceRoom[]> {
  const list = await client.get<{ items: VoiceRoom[] }>(`/v1/groups/${groupId}/voice-rooms`);
  return list.items;
}

export function startVoiceRoom(
  client: ApiClient,
  groupId: string,
  title: string,
): Promise<VoiceRoom> {
  return client.post<VoiceRoom>(`/v1/groups/${groupId}/voice-rooms`, { body: { title } });
}

export function getVoiceRoom(client: ApiClient, roomId: string): Promise<VoiceRoom> {
  return client.get<VoiceRoom>(`/v1/voice-rooms/${roomId}`);
}

export function joinVoiceRoom(client: ApiClient, roomId: string): Promise<VoiceRoomJoin> {
  return client.post<VoiceRoomJoin>(`/v1/voice-rooms/${roomId}/join`);
}

export function endVoiceRoom(client: ApiClient, roomId: string): Promise<VoiceRoom> {
  return client.post<VoiceRoom>(`/v1/voice-rooms/${roomId}/end`);
}
