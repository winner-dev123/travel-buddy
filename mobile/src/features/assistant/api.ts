import { ApiProblem, type ApiClient } from '@/api';
import type { GuideSummary, PlaceCategory, PlaceSummary } from '@/features/explore/api';
import type { DestinationSummary } from '@/features/feed/types';

/** Contract `QuotaStatus`. */
export interface QuotaStatus {
  limit: number;
  used: number;
  resets_at: string | null;
}

/** Contract `AssistantMessage`. Traveller messages are always `succeeded`. */
export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  status: 'pending' | 'succeeded' | 'failed';
  text: string | null;
  places: PlaceSummary[];
  /** Guides the reply draws on (chips open `/guides/[id]`); absent from older servers. */
  guides?: GuideSummary[];
  suggestions: string[];
  error: { code: string; detail?: string } | null;
  created_at: string;
  completed_at: string | null;
}

/** Contract `AssistantConversationSummary`. */
export interface AssistantConversationSummary {
  id: string;
  title: string | null;
  destination: DestinationSummary | null;
  created_at: string;
  updated_at: string;
}

/** Contract `AssistantConversation`: the summary, its messages, the disclaimer and the quota. */
export interface AssistantConversation extends AssistantConversationSummary {
  messages: AssistantMessage[];
  disclaimer: string;
  quota: QuotaStatus;
}

/** Contract `AssistantTurn`: the stored question and its pending reply. */
export interface AssistantTurn {
  conversation_id: string;
  message: AssistantMessage;
  reply: AssistantMessage;
  quota: QuotaStatus;
}

/** Contract `LearnedPreference`. `value` is a `PlaceCategory` for the category kinds. */
export interface LearnedPreference {
  kind: 'likes_category' | 'avoids_category' | 'interest' | 'travel_style';
  value: string;
  source: 'learned' | 'profile';
  signals: {
    saved_places: number;
    kept_items: number;
    removed_items: number;
    reviews: number;
  };
}

/** Contract `AIPreferences` (AI-010). `items` is empty while learning is off. */
export interface AIPreferences {
  learning_enabled: boolean;
  reset_at: string | null;
  items: LearnedPreference[];
}

/** The longest question the API accepts (`SendAssistantMessageRequest.text`). */
export const MAX_MESSAGE_LENGTH = 2000;

export const assistantKeys = {
  all: ['assistant'] as const,
  conversations: ['assistant', 'conversations'] as const,
  conversation: (id: string) => ['assistant', 'conversations', id] as const,
  preferences: ['ai', 'preferences'] as const,
};

export async function listConversations(
  client: ApiClient,
): Promise<AssistantConversationSummary[]> {
  return (
    await client.get<{ data: AssistantConversationSummary[] }>('/v1/ai/assistant/conversations')
  ).data;
}

export function createConversation(
  client: ApiClient,
  destinationId: string | null,
): Promise<AssistantConversation> {
  return client.post<AssistantConversation>('/v1/ai/assistant/conversations', {
    body: destinationId ? { destination_id: destinationId } : {},
  });
}

export function getConversation(client: ApiClient, id: string): Promise<AssistantConversation> {
  return client.get<AssistantConversation>(`/v1/ai/assistant/conversations/${id}`);
}

export function sendMessage(
  client: ApiClient,
  conversationId: string,
  idempotencyKey: string,
  text: string,
): Promise<AssistantTurn> {
  return client.post<AssistantTurn>(`/v1/ai/assistant/conversations/${conversationId}/messages`, {
    body: { text },
    idempotencyKey,
  });
}

export function deleteConversation(client: ApiClient, id: string): Promise<void> {
  return client.delete(`/v1/ai/assistant/conversations/${id}`);
}

export function getAIPreferences(client: ApiClient): Promise<AIPreferences> {
  return client.get<AIPreferences>('/v1/ai/preferences');
}

export function setLearning(client: ApiClient, enabled: boolean): Promise<AIPreferences> {
  return client.put<AIPreferences>('/v1/ai/preferences', { body: { learning_enabled: enabled } });
}

export function resetPreferences(client: ApiClient): Promise<AIPreferences> {
  return client.post<AIPreferences>('/v1/ai/preferences/reset');
}

/** Whether a reply is still being written (the screen polls while this is true). */
export function hasPendingReply(conversation: AssistantConversation | undefined): boolean {
  return (conversation?.messages ?? []).some((message) => message.status === 'pending');
}

/** Why a question could not be asked, as the screen shows it. */
export type SendBlock = 'quota' | 'unavailable' | 'busy' | 'disabled' | 'failed';

export function sendBlock(error: unknown): SendBlock | null {
  if (!error) return null;
  if (error instanceof ApiProblem) {
    if (error.code === 'quota_exceeded') return 'quota';
    if (error.code === 'ai_unavailable' || error.status === 503) return 'unavailable';
    if (error.code === 'conflict') return 'busy';
    if (error.code === 'feature_disabled') return 'disabled';
  }
  return 'failed';
}

export type { PlaceCategory };
