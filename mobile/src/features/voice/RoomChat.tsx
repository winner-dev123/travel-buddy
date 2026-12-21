import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { Avatar } from '@/features/feed/PostCard';
import type { MediaRef, UserSummary } from '@/features/feed/types';
import { getGroup, groupKeys } from '@/features/groups/api';
import {
  getConversation,
  isHidden,
  listMessages,
  messageKeys,
  POLL_CHAT_MS,
  type Message,
} from '@/features/messages/api';
import { enqueueMessage, sendQueuedMessages, useOutboxStore } from '@/features/messages/outbox';
import { VoiceBubble } from '@/features/messages/VoiceBubble';
import { useRealtimeStore } from '@/features/realtime/store';
import { useAppTheme } from '@/theme/useAppTheme';

/** What a row shows: a message from the group chat, or one of mine still being sent. */
interface Line {
  key: string;
  sender: UserSummary | null;
  text: string;
  mine: boolean;
  quiet: boolean;
  /** A voice message (DM-017): played right here. */
  voice?: MediaRef;
}

/** The group's chat inside a voice room (VOICE-008): the same messages, rights and moderation as
 * the group chat, so people can write while they talk. */
export function RoomChat({
  groupId,
  onOpenProfile,
}: {
  groupId: string;
  /** Tapping a writer's picture opens their profile. */
  onOpenProfile?: (userId: string) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const me = useSessionStore((state) => state.me?.account.id);
  const live = useRealtimeStore((state) => state.status === 'online');
  const outbox = useOutboxStore((state) => state.items);
  const [draft, setDraft] = useState('');
  const pending = useRef(getApiClient().newIdempotencyKey());
  const group = useQuery({
    queryKey: groupKeys.detail(groupId),
    queryFn: () => getGroup(getApiClient(), groupId),
  });
  const id = group.data?.conversation_id ?? '';
  const conversation = useQuery({
    queryKey: messageKeys.conversation(id),
    queryFn: () => getConversation(getApiClient(), id),
    enabled: id !== '',
  });
  const history = useQuery({
    queryKey: messageKeys.history(id),
    queryFn: () => listMessages(getApiClient(), id),
    enabled: id !== '',
    // New messages arrive over the realtime connection; polling covers it being down.
    refetchInterval: live ? 30_000 : POLL_CHAT_MS,
  });

  const textOf = (message: Message): string =>
    message.kind === 'image'
      ? t('voice.chatPhoto')
      : message.gift
        ? t('voice.chatGift')
        : (message.body ?? '');
  const persisted = (history.data?.data ?? []).filter((message) => !isHidden(message));
  const known = new Set(persisted.map((m) => m.client_message_id).filter(Boolean));
  const queued = outbox.filter((i) => i.conversationId === id && !known.has(i.clientMessageId));
  const mineSummary: UserSummary | null =
    persisted.find((m) => m.sender?.id === me)?.sender ?? null;
  // Inverted list: newest first.
  const lines: Line[] = [
    ...queued
      .map((item): Line => ({
        key: item.clientMessageId,
        sender: mineSummary,
        text: item.body,
        mine: true,
        quiet: false,
      }))
      .reverse(),
    ...[...persisted].reverse().map((message): Line => ({
      key: message.id,
      sender: message.sender,
      text: textOf(message),
      voice: message.kind === 'voice' ? message.attachments[0] : undefined,
      mine: message.sender?.id === me,
      quiet: message.kind === 'system' || message.kind === 'announcement',
    })),
  ];
  const canSend = conversation.data?.can_send ?? false;

  const send = () => {
    const body = draft.trim();
    if (!body || !id) return;
    enqueueMessage({ clientMessageId: pending.current, conversationId: id, body, replyTo: null });
    setDraft('');
    pending.current = getApiClient().newIdempotencyKey();
    void sendQueuedMessages(queryClient);
  };

  return (
    <View style={styles.fill} testID="voice-chat">
      <FlatList
        inverted
        data={lines}
        keyExtractor={(line) => line.key}
        style={styles.fill}
        contentContainerStyle={{ paddingHorizontal: theme.spacing[4], gap: theme.spacing[2] }}
        keyboardShouldPersistTaps="handled"
        // The top of an inverted list: the room's rules come before the conversation.
        ListFooterComponent={
          <Text
            style={[
              theme.typography.caption,
              styles.rules,
              {
                color: theme.colors.primary,
                borderColor: theme.colors.borderAccent,
                backgroundColor: theme.colors.surface,
              },
            ]}
            testID="voice-chat-rules"
          >
            {t('voice.chatRules')}
          </Text>
        }
        renderItem={({ item }) => (
          <View style={styles.line} testID={`voice-chat-${item.key}`}>
            {item.sender && onOpenProfile ? (
              <Pressable
                onPress={() => item.sender && onOpenProfile(item.sender.id)}
                accessibilityRole="button"
                accessibilityLabel={item.mine ? t('voice.you') : item.sender.display_name}
                accessibilityHint={t('voice.profileHint')}
                hitSlop={4}
                testID={`voice-chat-avatar-${item.key}`}
              >
                <Avatar user={item.sender} size={24} />
              </Pressable>
            ) : (
              <Avatar user={item.sender} size={24} />
            )}
            <View
              style={[
                styles.bubble,
                {
                  backgroundColor: item.mine ? theme.colors.primaryMuted : theme.colors.surface,
                  borderColor: item.mine ? theme.colors.borderAccent : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  theme.typography.body,
                  {
                    color: item.quiet ? theme.colors.textSecondary : theme.colors.textPrimary,
                    fontStyle: item.quiet ? 'italic' : 'normal',
                  },
                ]}
              >
                {item.sender && !item.quiet ? (
                  <Text style={{ color: theme.colors.primary }}>
                    {item.mine ? t('voice.you') : item.sender.display_name}
                    {': '}
                  </Text>
                ) : null}
                {item.text}
              </Text>
              {item.voice ? (
                <View style={styles.voice}>
                  <VoiceBubble
                    media={item.voice}
                    mine={false}
                    testID={`voice-chat-clip-${item.key}`}
                  />
                </View>
              ) : null}
            </View>
          </View>
        )}
      />
      {conversation.data && !canSend ? (
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary, padding: theme.spacing[3] },
          ]}
          testID="voice-chat-readonly"
        >
          {t('voice.chatReadOnly')}
        </Text>
      ) : (
        <View
          style={[
            styles.composer,
            { borderColor: theme.colors.borderAccent, backgroundColor: theme.colors.surface },
          ]}
        >
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('voice.chatPlaceholder')}
            placeholderTextColor={theme.colors.textSecondary}
            maxLength={4000}
            editable={canSend}
            onSubmitEditing={send}
            returnKeyType="send"
            style={[theme.typography.body, styles.input, { color: theme.colors.textPrimary }]}
            accessibilityLabel={t('voice.chatPlaceholder')}
            testID="voice-chat-input"
          />
          <Pressable
            onPress={send}
            disabled={!canSend || draft.trim().length === 0}
            accessibilityRole="button"
            accessibilityLabel={t('voice.chatSend')}
            hitSlop={8}
            testID="voice-chat-send"
          >
            <Ionicons
              name="send"
              size={22}
              color={canSend && draft.trim() ? theme.colors.primary : theme.colors.textSecondary}
            />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  rules: {
    padding: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  voice: { marginTop: 6 },
  bubble: {
    flexShrink: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 12,
    marginVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, minHeight: 44 },
});
