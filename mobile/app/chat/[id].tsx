import Ionicons from '@expo/vector-icons/Ionicons';
import { hashKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, ApiProblem, getApiClient } from '@/api';
import { useSessionStore } from '@/auth/sessionStore';
import { showActions } from '@/components/ActionSheet';
import { Notice } from '@/components/Form';
import { accountKeys, block } from '@/features/account/api';
import { MediaPreview } from '@/features/feed/PhotoGallery';
import { Avatar } from '@/features/feed/PostCard';
import { getGroup, groupKeys, listMembers } from '@/features/groups/api';
import {
  pickPhotos,
  SilentClipError,
  takePhoto,
  UnsupportedPhotoError,
  uploadPhoto,
  uploadVoiceClip,
  type DraftPhoto,
} from '@/features/media/upload';
import {
  applyMention,
  canEditMessage,
  clearConversation,
  deleteMessage,
  editMessage,
  getConversation,
  isHidden,
  listMessages,
  listPins,
  markRead,
  mentionQuery,
  mentionSegments,
  mentionsIn,
  messageKeys,
  muteConversation,
  openGift,
  pinMessage,
  POLL_CHAT_MS,
  QUICK_REACTIONS,
  REMOVAL_REASONS,
  removeMessage,
  sendMessage,
  sendVoiceMessage,
  setMessageReaction,
  setNotificationLevel,
  unpinMessage,
  type Conversation,
  type Message,
  type MessageList,
  type NotificationLevel,
  type RemovalReason,
} from '@/features/messages/api';
import { ChatBackdrop } from '@/features/messages/ChatBackdrop';
import { Composer } from '@/features/messages/Composer';
import { ExpressionTray } from '@/features/messages/ExpressionTray';
import { GiftBubble } from '@/features/messages/GiftBubble';
import { GiftEffectOverlay } from '@/features/messages/GiftEffectOverlay';
import {
  blockTraveler,
  getProvider,
  managesProvider,
  providerKeys,
  unblockTraveler,
} from '@/features/providers/api';
import { ChatRequests } from '@/features/providers/ChatRequests';
import {
  giftEffectOf,
  giftNameKey,
  type GiftCode,
  type GiftEffect,
} from '@/features/messages/gifts';
import {
  discardMessage,
  enqueueMessage,
  retryMessage,
  sendQueuedMessages,
  useOutboxStore,
  type OutboxItem,
} from '@/features/messages/outbox';
import { TypingIndicator } from '@/features/messages/TypingIndicator';
import { loadAudio } from '@/features/messages/voice';
import { VoiceBubble } from '@/features/messages/VoiceBubble';
import { type RecorderProblem, VoiceRecorder } from '@/features/messages/VoiceRecorder';
import { realtimeHandle, reportTyping } from '@/features/realtime/handle';
import { useRealtimeStore } from '@/features/realtime/store';
import { useChatPreferences } from '@/state/chatPreferences';
import { chatPollInterval, useScreenFocused } from '@/query/polling';
import { fontFamilies } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

/**
 * SCR-081 Direct message thread (DM-001..013). Live over the realtime connection (ADR-0033) and
 * refreshed by polling when there isn't one (ADR-0023). Text messages and gifts go through the
 * outbox, so a message written without a network shows at once and is sent when a connection comes
 * back. The panel beside the field adds emoji and, in direct chats, sends gifts (DM-016).
 */
const MUTE_FOR = [
  { hours: 1, label: 'messages.muteFor.1' },
  { hours: 8, label: 'messages.muteFor.8' },
  { hours: 168, label: 'messages.muteFor.168' },
] as const;

/** With a live connection, polling is only a safety net (new messages arrive as frames). */
const LIVE_POLL_MS = 30_000;
/** "Typing" stops this long after the last keystroke. */
const TYPING_IDLE_MS = 5_000;
/** Push levels a member can choose per group chat (GCHAT-002). */
const LEVELS: readonly NotificationLevel[] = ['all', 'mentions', 'none'];
/** At most this many people are suggested while typing an @mention. */
const MENTION_SUGGESTIONS = 5;

type Row = { kind: 'message'; message: Message } | { kind: 'queued'; item: OutboxItem };

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useSessionStore((state) => state.me?.account.id);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  // DM-010: the message being edited (the field holds its new text while editing).
  const [editing, setEditing] = useState<Message | null>(null);
  // GCHAT-002: people picked from the @mention list, by lower-case handle.
  const chosenMentions = useRef(new Map<string, string>());
  const [showPins, setShowPins] = useState(false);
  // One client_message_id per message the user writes; a retry of that message reuses it, so a
  // send that reached the server before the connection dropped is never duplicated (DM-005).
  const pending = useRef<string>(getApiClient().newIdempotencyKey());
  const live = useRealtimeStore((state) => state.status === 'online');
  const typingMap = useRealtimeStore((state) => state.typing[id]);
  const outbox = useOutboxStore((state) => state.items);
  const sendSide = useChatPreferences((state) => state.sendSide);
  const background = useChatPreferences((state) => state.background);
  const [trayOpen, setTrayOpen] = useState(false);
  // DM-016: the effect playing over the chat after a gift is opened (a new key replays it).
  const [effect, setEffect] = useState<{
    kind: GiftEffect;
    gift: string | null;
    key: number;
  } | null>(null);
  const reduceMotion = useReduceMotion();

  // Polling (without a live connection) follows the conversation: quick while people are
  // writing, slower as it goes quiet, and paused while another screen covers the chat.
  const focused = useScreenFocused();
  const activeAt = useRef(0); // set when the screen opens (the effect below)
  const seenNewest = useRef<number | null>(null);
  useEffect(() => {
    activeAt.current = Date.now(); // typing counts as activity
  }, [draft]);
  const conversation = useQuery({
    queryKey: messageKeys.conversation(id),
    queryFn: () => getConversation(getApiClient(), id),
    refetchInterval: focused ? (live ? LIVE_POLL_MS * 2 : POLL_CHAT_MS * 4) : false,
  });
  const history = useQuery({
    queryKey: messageKeys.history(id),
    queryFn: () => listMessages(getApiClient(), id),
    refetchInterval: (query) => {
      if (!focused) return false;
      if (live) return LIVE_POLL_MS;
      const newestSeq = query.state.data?.page.newest_seq ?? null;
      // Someone writing keeps the chat on the quick poll, so their message shows soon.
      if (newestSeq !== seenNewest.current || query.state.data?.typing?.length) {
        seenNewest.current = newestSeq;
        activeAt.current = Date.now();
      }
      return chatPollInterval(POLL_CHAT_MS, Date.now() - activeAt.current);
    },
  });
  const historyHash = hashKey(messageKeys.history(id));

  const newest = history.data?.page.newest_seq ?? 0;
  const readThrough = conversation.data?.read_through_seq ?? 0;
  useEffect(() => {
    if (newest <= readThrough) return;
    // Over the live connection the other side sees "Read" at once; REST otherwise.
    const socket = realtimeHandle.current;
    if (
      socket?.isOnline &&
      socket.send('receipt.read', { conversation_id: id, read_through_seq: newest })
    ) {
      queryClient.setQueryData<Conversation>(messageKeys.conversation(id), (old) =>
        old ? { ...old, read_through_seq: Math.max(old.read_through_seq, newest) } : old,
      );
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
      return;
    }
    void markRead(getApiClient(), id, newest)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: messageKeys.conversation(id) });
        void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
      })
      .catch(() => undefined); // retried on the next refresh
  }, [id, newest, readThrough, queryClient]);

  const groupId = conversation.data?.group_id ?? null;
  const groupAccess = useQuery({
    queryKey: groupKeys.detail(groupId ?? ''),
    queryFn: () => getGroup(getApiClient(), groupId as string),
    enabled: groupId !== null,
  });
  // Direct chats: either member may pin. Groups: only with `messages.pin` (DM-011, GCHAT-005).
  const canPin =
    conversation.data?.kind === 'direct' ||
    conversation.data?.kind === 'provider' ||
    (groupAccess.data?.my_membership?.permissions.includes('messages.pin') ?? false);
  // GCHAT-004: moderators remove other people's messages, with a reason.
  const canModerate =
    conversation.data?.kind === 'group' &&
    (groupAccess.data?.my_membership?.permissions.includes('messages.remove') ?? false);
  // GCHAT-002: group members, for the @mention list and to find mentions in messages.
  const members = useQuery({
    queryKey: groupKeys.members(groupId ?? ''),
    queryFn: () => listMembers(getApiClient(), groupId as string),
    enabled: groupId !== null && conversation.data?.kind === 'group',
  });
  const idByHandle = new Map(
    (members.data?.data ?? []).map((member) => [member.user.handle.toLowerCase(), member.user.id]),
  );
  // PROV-012: in a provider chat the team sees the traveler; owners and managers may block them.
  const providerId = conversation.data?.kind === 'provider' ? conversation.data.provider_id : null;
  const travelerId = providerId ? (conversation.data?.counterpart?.id ?? null) : null;
  const providerProfile = useQuery({
    queryKey: providerKeys.profile(providerId ?? ''),
    queryFn: () => getProvider(getApiClient(), providerId as string),
    enabled: Boolean(providerId) && travelerId !== null,
  });
  const canBlockTraveler = managesProvider(providerProfile.data?.membership);
  const pins = useQuery({
    queryKey: messageKeys.pins(id),
    queryFn: () => listPins(getApiClient(), id),
    refetchInterval: focused ? (live ? LIVE_POLL_MS * 2 : POLL_CHAT_MS * 4) : false,
  });
  const pin = useMutation({
    mutationFn: ({ message, on }: { message: Message; on: boolean }) =>
      on
        ? pinMessage(getApiClient(), id, message.id)
        : unpinMessage(getApiClient(), id, message.id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: messageKeys.pins(id) });
      void queryClient.invalidateQueries({ queryKey: messageKeys.history(id) });
    },
  });

  const mute = useMutation({
    mutationFn: (hours: number | null) =>
      muteConversation(
        getApiClient(),
        id,
        hours === null ? null : new Date(Date.now() + hours * 3_600_000),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(messageKeys.conversation(id), updated);
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
    },
  });
  const mutedUntil = conversation.data?.muted_until ?? null;
  // Compared with the last fetch, not the render time (renders must stay pure).
  const muted = mutedUntil !== null && Date.parse(mutedUntil) > conversation.dataUpdatedAt;
  const level = useMutation({
    mutationFn: (value: NotificationLevel) =>
      setNotificationLevel(getApiClient(), id, value, conversation.data?.muted_until ?? null),
    onSuccess: (updated) => {
      queryClient.setQueryData(messageKeys.conversation(id), updated);
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
    },
  });
  const chooseLevel = () =>
    showActions(t('messages.levelTitle'), t('messages.levelBody'), [
      ...LEVELS.map((value) => ({
        text: `${conversation.data?.notification_level === value ? '✓ ' : ''}${t(`messages.level.${value}`)}`,
        onPress: () => level.mutate(value),
      })),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  // DM-012: block the other person from the chat; the chat turns read-only for both.
  const blockPeer = useMutation({
    mutationFn: (userId: string) => block(getApiClient(), userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: messageKeys.conversation(id) });
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
      void queryClient.invalidateQueries({ queryKey: accountKeys.blocks });
    },
  });
  const travelerBlock = useMutation({
    mutationFn: ({ userId, on }: { userId: string; on: boolean }) =>
      on
        ? blockTraveler(getApiClient(), providerId as string, userId)
        : unblockTraveler(getApiClient(), providerId as string, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: messageKeys.conversation(id) });
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
    },
  });
  const chooseMute = () =>
    showActions(t('messages.muteTitle'), t('messages.muteBody'), [
      ...MUTE_FOR.map(({ hours, label }) => ({
        text: t(label),
        onPress: () => mute.mutate(hours),
      })),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);

  const react = useMutation({
    mutationFn: ({ message, emoji, on }: { message: Message; emoji: string; on: boolean }) =>
      setMessageReaction(getApiClient(), id, message.id, emoji, on),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: messageKeys.history(id) }),
  });
  const toggleReaction = (message: Message, emoji: string) => {
    const mine = message.reactions.some((r) => r.emoji === emoji && r.reacted_by_me);
    react.mutate({ message, emoji, on: !mine });
  };
  const chooseReaction = (message: Message) =>
    showActions(t('messages.react'), undefined, [
      ...QUICK_REACTIONS.map((emoji) => ({
        text: emoji,
        onPress: () => toggleReaction(message, emoji),
      })),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  const clear = useMutation({
    mutationFn: (throughSeq: number) => clearConversation(getApiClient(), id, throughSeq),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: messageKeys.history(id) });
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
    },
  });
  const confirmClear = (throughSeq: number) =>
    Alert.alert(t('messages.clearTitle'), t('messages.clearBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('messages.clear'), style: 'destructive', onPress: () => clear.mutate(throughSeq) },
    ]);

  // DM-002: photos go to quarantine first and are scanned before anyone else sees them.
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  // A poll that started before the send would overwrite the new bubble with an older list when it
  // lands, so in-flight polls are cancelled first; the next one includes the message anyway.
  const showSent = async (message: Message) => {
    await queryClient.cancelQueries({ queryKey: messageKeys.history(id) });
    queryClient.setQueryData<MessageList>(messageKeys.history(id), (old) =>
      old && !old.data.some((m) => m.id === message.id)
        ? {
            data: [...old.data, message],
            page: { ...old.page, newest_seq: Math.max(old.page.newest_seq ?? 0, message.seq) },
          }
        : old,
    );
  };
  const sendPhoto = useMutation({
    mutationFn: async (photo: DraftPhoto) => {
      const client = getApiClient();
      const mediaId = await uploadPhoto(client, photo, 'message');
      return sendMessage(client, id, pending.current, draft.trim(), replyTo?.id, [mediaId]);
    },
    onSuccess: (message) => {
      setDraft('');
      setReplyTo(null);
      pending.current = getApiClient().newIdempotencyKey();
      void showSent(message);
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
    },
  });
  // DM-017: voice messages. The recorder replaces the message bar while it is open; the clip is
  // uploaded like a photo (quarantine, scan, private storage) and sent as a voice message.
  const audio = loadAudio();
  const [recording, setRecording] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const sendVoice = useMutation({
    mutationFn: async ({ uri, durationMs }: { uri: string; durationMs: number }) => {
      const client = getApiClient();
      const mediaId = await uploadVoiceClip(client, uri, durationMs);
      return sendVoiceMessage(client, id, pending.current, mediaId, replyTo?.id);
    },
    onSuccess: (message) => {
      setRecording(false);
      setReplyTo(null);
      pending.current = getApiClient().newIdempotencyKey();
      void showSent(message);
      void queryClient.invalidateQueries({ queryKey: messageKeys.inbox });
    },
    // The microphone gave no sound (nothing to retry): close the recorder and say so.
    onError: (error) => {
      if (!(error instanceof SilentClipError)) return;
      setRecording(false);
      setVoiceNotice(t('messages.voiceNoSound'));
    },
  });
  const startVoice = () => {
    setVoiceNotice(null);
    sendVoice.reset();
    setTrayOpen(false);
    setRecording(true);
  };
  const closeVoice = (problem?: RecorderProblem) => {
    setRecording(false);
    setVoiceNotice(
      problem === 'denied'
        ? t('messages.voiceDenied')
        : problem === 'too_short'
          ? t('messages.voiceTooShort')
          : problem === 'failed'
            ? t('messages.voiceRecorderFailed')
            : null,
    );
  };
  const addPhoto = (source: 'library' | 'camera') => {
    setPhotoNotice(null);
    void (async () => {
      try {
        const picked = source === 'library' ? await pickPhotos(1) : await takePhoto();
        if (picked === 'denied') setPhotoNotice(t('compose.cameraDenied'));
        else if (picked[0]) sendPhoto.mutate(picked[0]);
      } catch (error) {
        setPhotoNotice(
          error instanceof UnsupportedPhotoError
            ? t('compose.photoUnsupported')
            : t('compose.photoFailed'),
        );
      }
    })();
  };
  const choosePhoto = () => {
    // A photo is a new message: leave an edit first, so its text isn't sent as the caption.
    if (editing) {
      setEditing(null);
      setDraft('');
    }
    Alert.alert(t('messages.photoTitle'), undefined, [
      { text: t('compose.addPhotos'), onPress: () => addPhoto('library') },
      { text: t('compose.takePhoto'), onPress: () => addPhoto('camera') },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  // Typing: started while the draft has text, stopped when it's cleared, sent, idle or left.
  const typingIdle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const changeDraft = (text: string) => {
    setDraft(text);
    if (text) setVoiceNotice(null); // a voice tip is done with once they write instead
    const typing = text.trim().length > 0;
    reportTyping(id, typing);
    if (typingIdle.current) clearTimeout(typingIdle.current);
    typingIdle.current = typing ? setTimeout(() => reportTyping(id, false), TYPING_IDLE_MS) : null;
  };
  useEffect(
    () => () => {
      if (typingIdle.current) clearTimeout(typingIdle.current);
      reportTyping(id, false);
    },
    [id],
  );

  // What a message says in a quote or the pinned bar (a gift by its name).
  const textOf = (message: Message) =>
    message.gift ? t(giftNameKey(message.gift.code)) : (message.body ?? '');
  const submit = () => {
    const body = draft.trim();
    if (!body) return;
    if (editing) {
      if (body !== editing.body) edit.mutate({ message: editing, body });
      setEditing(null);
      setDraft('');
      reportTyping(id, false);
      return;
    }
    const mentions = mentionsIn(body, chosenMentions.current);
    enqueueMessage({
      clientMessageId: pending.current,
      conversationId: id,
      body,
      replyTo: replyTo ? { id: replyTo.id, snippet: textOf(replyTo) } : null,
      ...(mentions.length ? { mentions } : {}),
    });
    chosenMentions.current.clear();
    setDraft('');
    setReplyTo(null);
    pending.current = getApiClient().newIdempotencyKey();
    if (typingIdle.current) clearTimeout(typingIdle.current);
    reportTyping(id, false);
    void sendQueuedMessages(queryClient);
  };
  // DM-016: the emoji and gifts panel replaces the keyboard while it's open.
  const toggleTray = () => {
    if (!trayOpen) Keyboard.dismiss();
    setTrayOpen((open) => !open);
  };
  useEffect(() => {
    if (!trayOpen) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setTrayOpen(false);
      return true;
    });
    return () => back.remove();
  }, [trayOpen]);
  const addEmoji = (emoji: string) => changeDraft(`${draft}${emoji}`);
  const playEffect = useCallback(
    (kind: GiftEffect, gift: string | null = null) => {
      if (reduceMotion) return;
      setEffect((playing) => ({ kind, gift, key: (playing?.key ?? 0) + 1 }));
    },
    [reduceMotion],
  );
  const endEffect = useCallback(() => setEffect(null), []);
  const sendGift = (gift: GiftCode, giftEffect: GiftEffect) => {
    enqueueMessage({
      clientMessageId: pending.current,
      conversationId: id,
      body: '',
      gift,
      giftEffect,
      replyTo: replyTo ? { id: replyTo.id, snippet: textOf(replyTo) } : null,
    });
    setReplyTo(null);
    setTrayOpen(false);
    pending.current = getApiClient().newIdempotencyKey();
    void sendQueuedMessages(queryClient);
  };
  // Opening shows at once; the server's answer replaces the guess, a failure puts the bow back.
  const patchGift = (messageId: string, openedAt: string | null) =>
    queryClient.setQueryData<MessageList>(messageKeys.history(id), (old) =>
      old
        ? {
            ...old,
            data: old.data.map((m) =>
              m.id === messageId && m.gift ? { ...m, gift: { ...m.gift, opened_at: openedAt } } : m,
            ),
          }
        : old,
    );
  const unwrap = useMutation({
    mutationFn: (message: Message) => openGift(getApiClient(), id, message.id),
    // A dropped connection is worth another try; a refusal isn't.
    retry: (failures, error) => error instanceof ApiNetworkError && failures < 2,
    onMutate: async (message) => {
      await queryClient.cancelQueries({ queryKey: messageKeys.history(id) });
      patchGift(message.id, new Date().toISOString());
    },
    onSuccess: (updated) => patchGift(updated.id, updated.gift?.opened_at ?? null),
    onError: (_error, message) => patchGift(message.id, null),
  });
  // The sender sees the effect too when the other person opens one of their gifts while this
  // chat is open (the `gift_opened` update, or a refetch, lands in the history).
  const giftsSeen = useRef(new Map<string, boolean>());
  useEffect(() => {
    const seen = giftsSeen.current;
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.query.queryHash !== historyHash) return;
      const list = event.query.state.data as MessageList | undefined;
      let opened: { effect: GiftEffect; gift: string } | null = null;
      for (const m of list?.data ?? []) {
        if (!m.gift || m.sender?.id !== me) continue;
        const isOpen = m.gift.opened_at !== null;
        if (seen.get(m.id) === false && isOpen) {
          opened = { effect: giftEffectOf(m.gift.effect), gift: m.gift.code };
        }
        seen.set(m.id, isOpen);
      }
      if (opened) playEffect(opened.effect, opened.gift);
    });
  }, [queryClient, historyHash, me, playEffect]);

  const queuedActions = (item: OutboxItem) =>
    showActions(t('messages.notSent'), undefined, [
      {
        text: t('messages.retry'),
        onPress: () => {
          retryMessage(item.clientMessageId);
          void sendQueuedMessages(queryClient);
        },
      },
      {
        text: t('messages.discard'),
        style: 'destructive',
        onPress: () => discardMessage(item.clientMessageId),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  const remove = useMutation({
    mutationFn: (message: Message) => deleteMessage(getApiClient(), id, message.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: messageKeys.history(id) }),
  });
  // GCHAT-004: a moderator's removal, recorded with its reason.
  const moderate = useMutation({
    mutationFn: ({ message, reason }: { message: Message; reason: RemovalReason }) =>
      removeMessage(getApiClient(), id, message.id, reason),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: messageKeys.history(id) }),
  });
  const chooseRemovalReason = (message: Message) =>
    showActions(t('messages.removeTitle'), t('messages.removeBody'), [
      ...REMOVAL_REASONS.map((reason) => ({
        text: t(`report.reasons.${reason}`),
        onPress: () => moderate.mutate({ message, reason }),
      })),
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);

  // DM-010: an edit shows at once ("edited"); the server's copy replaces it, a failure undoes it.
  const patchMessage = (messageId: string, change: Pick<Message, 'body' | 'edited_at'>) =>
    queryClient.setQueryData<MessageList>(messageKeys.history(id), (old) =>
      old
        ? { ...old, data: old.data.map((m) => (m.id === messageId ? { ...m, ...change } : m)) }
        : old,
    );
  const edit = useMutation({
    mutationFn: ({ message, body }: { message: Message; body: string }) =>
      editMessage(getApiClient(), id, message.id, body),
    onMutate: async ({ message, body }) => {
      await queryClient.cancelQueries({ queryKey: messageKeys.history(id) });
      patchMessage(message.id, { body, edited_at: new Date().toISOString() });
      return { body: message.body, edited_at: message.edited_at };
    },
    onSuccess: (updated) =>
      patchMessage(updated.id, { body: updated.body, edited_at: updated.edited_at }),
    onError: (_error, { message }, previous) => {
      if (previous) patchMessage(message.id, previous);
    },
  });
  const startEdit = (message: Message) => {
    setReplyTo(null);
    setTrayOpen(false);
    setEditing(message);
    setDraft(message.body ?? '');
  };
  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
  };

  // SCR-083: group chats have reply threads (a reply can't start another thread).
  const threaded = conversation.data !== undefined && conversation.data.kind !== 'direct';
  const openThread = (message: Message) =>
    router.push({ pathname: '/chat/thread', params: { id, root: message.id } });

  const actions = (message: Message) => {
    if (isHidden(message)) return;
    const common = [
      { text: t('messages.react'), onPress: () => chooseReaction(message) },
      ...(conversation.data?.can_send
        ? [
            {
              text: t('messages.reply'),
              onPress: () => {
                if (editing) cancelEdit();
                setReplyTo(message);
              },
            },
          ]
        : []),
      ...(threaded && !message.thread_root_id
        ? [{ text: t('messages.replyInThread'), onPress: () => openThread(message) }]
        : []),
      ...(canPin
        ? [
            {
              text: message.pinned ? t('messages.unpin') : t('messages.pin'),
              onPress: () => pin.mutate({ message, on: !message.pinned }),
            },
          ]
        : []),
    ];
    if (message.sender?.id === me) {
      // The edit window is checked against the last refresh (polled every few seconds; renders
      // stay pure); the server has the final word.
      showActions(t('messages.actions'), undefined, [
        ...common,
        ...(conversation.data?.can_send && canEditMessage(message, me, history.dataUpdatedAt)
          ? [{ text: t('messages.edit'), onPress: () => startEdit(message) }]
          : []),
        { text: t('messages.delete'), style: 'destructive', onPress: () => remove.mutate(message) },
        { text: t('common.cancel'), style: 'cancel' },
      ]);
    } else {
      showActions(t('messages.actions'), undefined, [
        ...common,
        ...(canModerate
          ? [
              {
                text: t('messages.remove'),
                style: 'destructive' as const,
                onPress: () => chooseRemovalReason(message),
              },
            ]
          : []),
        {
          text: t('messages.report'),
          onPress: () =>
            router.push({
              pathname: '/report',
              params: {
                type: 'message',
                target: message.id,
                name: message.sender?.display_name ?? '',
              },
            }),
        },
        { text: t('common.cancel'), style: 'cancel' },
      ]);
    }
  };

  const data = conversation.data;
  const peerId = data?.kind === 'direct' ? data.counterpart?.id : undefined;
  const peerGroupId = data?.kind === 'group' ? groupId : null;
  const openPeer = peerId
    ? () => router.push({ pathname: '/user/[id]', params: { id: peerId } })
    : peerGroupId
      ? () => router.push({ pathname: '/groups/[id]', params: { id: peerGroupId } })
      : undefined;
  const persisted = history.data?.data ?? [];
  // Messages still in the outbox show after the persisted ones until the server has them.
  const known = new Set(persisted.map((m) => m.client_message_id).filter(Boolean));
  const queued = outbox.filter((i) => i.conversationId === id && !known.has(i.clientMessageId));
  const rows: Row[] = [
    ...queued.map((item): Row => ({ kind: 'queued', item })).reverse(),
    ...[...persisted].reverse().map((message): Row => ({ kind: 'message', message })),
  ]; // inverted list: newest first
  const failed = queued.filter((i) => i.status === 'failed').at(-1);
  const peerRead = data?.peer_read_through_seq ?? null;
  const lastMine = persisted.filter((m) => m.sender?.id === me).at(-1);
  const direct = data?.kind === 'direct';
  const nameOf = (userId: string) =>
    (data?.counterpart?.id === userId ? data.counterpart.display_name : null) ??
    persisted.find((m) => m.sender?.id === userId)?.sender?.display_name ??
    members.data?.data.find((member) => member.user.id === userId)?.user.display_name ??
    t('messages.someone');
  // Live frames when the socket is up; otherwise who the last poll said is writing.
  const typingIds = new Set([
    ...Object.keys(typingMap ?? {}),
    ...(live ? [] : (history.data?.typing ?? [])),
  ]);
  const typingNames = [...typingIds].filter((userId) => userId !== me).map(nameOf);
  const restriction =
    data && !data.can_send
      ? {
          blocked: t('messages.blocked'),
          connection_required: t('messages.connectionRequired'),
          member_restricted: t('messages.memberRestricted'),
          chat_admins_only: t('messages.adminsOnly'),
          archived: t('messages.archived'),
          provider_unavailable: t('messages.providerUnavailable'),
        }[data.send_restriction ?? 'connection_required']
      : null;
  const pinned = pins.data?.data ?? [];

  // The header's "more" menu: push level (group chats), blocking (DM-012, PROV-012).
  const peerName = data?.counterpart?.display_name ?? '';
  const confirmBlock = (userId: string) =>
    Alert.alert(t('user.blockTitle', { name: peerName }), t('user.blockBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('user.block'), style: 'destructive', onPress: () => blockPeer.mutate(userId) },
    ]);
  const confirmTravelerBlock = (userId: string) =>
    Alert.alert(
      t('messages.blockTravelerTitle', { name: peerName }),
      t('messages.blockTravelerBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('messages.blockTraveler'),
          style: 'destructive',
          onPress: () => travelerBlock.mutate({ userId, on: true }),
        },
      ],
    );
  const blockedChat = data?.send_restriction === 'blocked';
  const moreActions = [
    ...(data && (data.kind === 'group' || data.kind === 'challenge_team')
      ? [{ text: t('messages.notifications'), onPress: chooseLevel }]
      : []),
    ...(direct && peerId && !blockedChat
      ? [
          {
            text: t('messages.blockName', { name: peerName }),
            style: 'destructive' as const,
            onPress: () => confirmBlock(peerId),
          },
        ]
      : []),
    ...(canBlockTraveler && travelerId
      ? [
          blockedChat
            ? {
                text: t('messages.unblockTraveler'),
                onPress: () => travelerBlock.mutate({ userId: travelerId, on: false }),
              }
            : {
                text: t('messages.blockTraveler'),
                style: 'destructive' as const,
                onPress: () => confirmTravelerBlock(travelerId),
              },
        ]
      : []),
  ];
  const openMore = () =>
    showActions(t('messages.chatOptions'), undefined, [
      ...moreActions,
      { text: t('common.cancel'), style: 'cancel' as const },
    ]);
  const moreFailed = level.isError || blockPeer.isError || travelerBlock.isError;

  // GCHAT-002: while an @handle is being typed, members whose name or handle matches it.
  const typedMention = data?.kind === 'group' && !editing ? mentionQuery(draft) : null;
  const suggestions =
    typedMention === null
      ? []
      : (members.data?.data ?? [])
          .filter(
            (member) =>
              member.user.id !== me &&
              member.status !== 'removed' &&
              member.status !== 'left' &&
              (member.user.handle.toLowerCase().startsWith(typedMention.toLowerCase()) ||
                member.user.display_name.toLowerCase().startsWith(typedMention.toLowerCase())),
          )
          .slice(0, MENTION_SUGGESTIONS);
  const pickMention = (handle: string, userId: string) => {
    chosenMentions.current.set(handle.toLowerCase(), userId);
    changeDraft(applyMention(draft, handle));
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          // Provider chats: the team sees the traveler (with the provider's name); the traveler
          // sees the provider (ADR-0036).
          title:
            data?.kind === 'provider' && data.counterpart
              ? `${data.counterpart.display_name} · ${data.title ?? ''}`
              : (data?.title ?? data?.counterpart?.display_name ?? t('messages.chatTitle')),
          // The person (or group) beside the name, as in the design package.
          // Tapping the name opens the person (or the group) behind the chat.
          headerTitle: ({ children }) => (
            <Pressable
              onPress={openPeer}
              disabled={!openPeer}
              accessibilityRole={openPeer ? 'link' : undefined}
              accessibilityHint={openPeer ? t('messages.openPeerHint') : undefined}
              style={({ pressed }) => [styles.headerTitle, { opacity: pressed ? 0.7 : 1 }]}
              testID="chat-header"
            >
              <Avatar
                user={
                  data?.counterpart ??
                  (data?.title
                    ? { id: data.id, handle: '', display_name: data.title, avatar: null }
                    : null)
                }
                size={32}
                ring
              />
              <Text
                numberOfLines={1}
                accessibilityRole="header"
                style={[
                  theme.typography.bodyStrong,
                  styles.fill,
                  { color: theme.colors.textPrimary },
                ]}
              >
                {children}
              </Text>
            </Pressable>
          ),
          headerRight: () => (
            <View style={styles.headerActions}>
              {data ? (
                <Pressable
                  onPress={() => (muted ? mute.mutate(null) : chooseMute())}
                  accessibilityRole="button"
                  accessibilityLabel={muted ? t('messages.unmute') : t('messages.mute')}
                  accessibilityState={{ selected: muted }}
                  hitSlop={8}
                  testID="chat-mute"
                >
                  <Ionicons
                    name={muted ? 'notifications-off' : 'notifications-outline'}
                    size={22}
                    color={muted ? theme.colors.primary : theme.colors.textSecondary}
                  />
                </Pressable>
              ) : null}
              {data && newest > 0 ? (
                <Pressable
                  onPress={() => confirmClear(newest)}
                  accessibilityRole="button"
                  accessibilityLabel={t('messages.clear')}
                  hitSlop={8}
                  testID="chat-clear"
                >
                  <Ionicons name="trash-outline" size={21} color={theme.colors.textSecondary} />
                </Pressable>
              ) : null}
              {moreActions.length > 0 ? (
                <Pressable
                  onPress={openMore}
                  accessibilityRole="button"
                  accessibilityLabel={t('messages.chatOptions')}
                  hitSlop={8}
                  testID="chat-more"
                >
                  <Ionicons
                    name="ellipsis-horizontal"
                    size={22}
                    color={theme.colors.textSecondary}
                  />
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => router.push('/settings/chat')}
                accessibilityRole="button"
                accessibilityLabel={t('chatSettings.title')}
                hitSlop={8}
                testID="chat-settings"
              >
                <Ionicons name="color-palette-outline" size={22} color={theme.colors.primary} />
              </Pressable>
            </View>
          ),
        }}
      />
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {data && muted ? (
          <View style={[styles.muteBar, { borderBottomColor: theme.colors.divider }]}>
            <Ionicons
              name="notifications-off-outline"
              size={14}
              color={theme.colors.textSecondary}
            />
            <Text
              style={[styles.fill, theme.typography.caption, { color: theme.colors.textSecondary }]}
              testID="chat-muted"
            >
              {t('messages.mutedUntil', {
                when: new Date(mutedUntil as string).toLocaleString(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }),
              })}
            </Text>
          </View>
        ) : null}
        {mute.isError || moreFailed || moderate.isError ? (
          <Notice tone="error" testID="chat-action-failed">
            {t('user.actionFailed')}
          </Notice>
        ) : null}
        {data?.kind === 'provider' ? <ChatRequests conversation={data} /> : null}
        {pinned.length > 0 ? (
          <View
            style={[styles.pins, { borderBottomColor: theme.colors.divider }]}
            testID="chat-pins"
          >
            <Pressable
              onPress={() => setShowPins((open) => !open)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showPins }}
              testID="chat-pins-toggle"
            >
              <Text
                numberOfLines={1}
                style={[theme.typography.label, { color: theme.colors.textPrimary }]}
              >
                {`📌 ${t('messages.pinnedCount', { count: pinned.length })} · ${pinned[0] ? textOf(pinned[0]) : ''}`}
              </Text>
            </Pressable>
            {showPins
              ? pinned.map((message) => (
                  <View key={message.id} style={styles.pinRow} testID={`pin-${message.id}`}>
                    <Text
                      style={[
                        styles.fill,
                        theme.typography.body,
                        { color: theme.colors.textPrimary },
                      ]}
                    >
                      {textOf(message)}
                    </Text>
                    {canPin ? (
                      <Pressable
                        onPress={() => pin.mutate({ message, on: false })}
                        accessibilityRole="button"
                        testID={`unpin-${message.id}`}
                      >
                        <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
                          {t('messages.unpin')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))
              : null}
          </View>
        ) : null}
        {pin.isError ? <Notice tone="error">{t('user.actionFailed')}</Notice> : null}
        <View style={[styles.fill, styles.clip]}>
          <ChatBackdrop background={background} />
          <FlatList<Row>
            inverted
            data={rows}
            keyExtractor={(row) =>
              row.kind === 'queued' ? `queued-${row.item.clientMessageId}` : row.message.id
            }
            contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[2] }}
            ListHeaderComponent={<TypingIndicator names={typingNames} />}
            ListFooterComponent={
              <Text
                style={[
                  theme.typography.caption,
                  styles.center,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {t('messages.notEncrypted')}
              </Text>
            }
            ListEmptyComponent={
              history.isPending ? (
                <ActivityIndicator color={theme.colors.primary} />
              ) : history.isError ? (
                <Notice tone="error">{t('messages.loadFailed')}</Notice>
              ) : (
                <Text
                  style={[
                    theme.typography.body,
                    styles.center,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {t('messages.noMessages')}
                </Text>
              )
            }
            renderItem={({ item: row }) => {
              if (row.kind === 'queued') {
                const queuedItem = row.item;
                const isFailed = queuedItem.status === 'failed';
                const queuedStatus = (
                  <View
                    style={styles.status}
                    testID={`queued-status-${queuedItem.clientMessageId}`}
                  >
                    <Ionicons
                      name={isFailed ? 'alert-circle' : 'time-outline'}
                      size={13}
                      color={isFailed ? theme.colors.danger : theme.colors.textSecondary}
                    />
                    <Text
                      style={[
                        theme.typography.caption,
                        { color: isFailed ? theme.colors.danger : theme.colors.textSecondary },
                      ]}
                    >
                      {isFailed ? t('messages.notSentTap') : t('messages.sending')}
                    </Text>
                  </View>
                );
                if (queuedItem.gift) {
                  return (
                    <View style={styles.mineColumn}>
                      <GiftBubble
                        gift={{
                          code: queuedItem.gift,
                          effect: queuedItem.giftEffect,
                          opened_at: null,
                        }}
                        mine
                        senderName=""
                        onPress={isFailed ? () => queuedActions(queuedItem) : undefined}
                        onLongPress={() => queuedActions(queuedItem)}
                        testID={`queued-${queuedItem.clientMessageId}`}
                      />
                      {queuedStatus}
                    </View>
                  );
                }
                return (
                  <View style={styles.mineColumn}>
                    <Pressable
                      onPress={isFailed ? () => queuedActions(queuedItem) : undefined}
                      onLongPress={() => queuedActions(queuedItem)}
                      accessibilityHint={t('messages.actionsHint')}
                      style={[
                        styles.bubble,
                        styles.mine,
                        {
                          backgroundColor: isFailed ? theme.colors.surface : theme.colors.primary,
                          borderColor: isFailed ? theme.colors.danger : 'transparent',
                          borderWidth: isFailed ? 1 : 0,
                          opacity: isFailed ? 1 : 0.8,
                        },
                      ]}
                      testID={`queued-${queuedItem.clientMessageId}`}
                    >
                      {queuedItem.replyTo ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            theme.typography.caption,
                            styles.quote,
                            {
                              color: isFailed ? theme.colors.textSecondary : theme.colors.onPrimary,
                            },
                          ]}
                        >
                          {`↩ ${queuedItem.replyTo.snippet ?? ''}`}
                        </Text>
                      ) : null}
                      <Text
                        style={[
                          theme.typography.body,
                          { color: isFailed ? theme.colors.textPrimary : theme.colors.onPrimary },
                        ]}
                      >
                        {queuedItem.body}
                      </Text>
                    </Pressable>
                    {queuedStatus}
                  </View>
                );
              }
              const item = row.message;
              const mine = item.sender?.id === me;
              const hidden = isHidden(item);
              const group = data?.kind === 'group';
              const isLastMine = mine && item.id === lastMine?.id;
              const read = isLastMine && peerRead !== null && peerRead >= item.seq;
              const gift = !hidden ? item.gift : null;
              const bubble = gift ? (
                <GiftBubble
                  gift={gift}
                  mine={mine}
                  senderName={item.sender?.display_name ?? t('messages.someone')}
                  onOpen={() => {
                    playEffect(giftEffectOf(gift.effect), gift.code);
                    unwrap.mutate(item);
                  }}
                  opening={unwrap.isPending && unwrap.variables?.id === item.id}
                  onPress={
                    reduceMotion
                      ? undefined
                      : () => playEffect(giftEffectOf(gift.effect), gift.code)
                  }
                  hint={reduceMotion ? undefined : t('messages.giftReplayHint')}
                  onLongPress={() => actions(item)}
                  testID={`message-${item.id}`}
                />
              ) : (
                <Pressable
                  onLongPress={() => actions(item)}
                  accessibilityHint={t('messages.actionsHint')}
                  style={[
                    styles.bubble,
                    mine ? styles.mine : styles.theirs,
                    mine
                      ? { backgroundColor: theme.colors.primary }
                      : {
                          backgroundColor: theme.colors.surfaceRaised,
                          borderColor: theme.colors.borderAccent,
                        },
                  ]}
                  testID={`message-${item.id}`}
                >
                  {item.kind === 'announcement' ? (
                    <Text
                      style={[
                        theme.typography.caption,
                        { color: mine ? theme.colors.onPrimary : theme.colors.primary },
                      ]}
                      testID={`announcement-${item.id}`}
                    >
                      {t('messages.announcement')}
                    </Text>
                  ) : null}
                  {group && !mine ? (
                    <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                      {item.sender?.display_name ?? t('messages.deletedUser')}
                    </Text>
                  ) : null}
                  {item.reply_to ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        theme.typography.caption,
                        styles.quote,
                        { color: mine ? theme.colors.onPrimary : theme.colors.textSecondary },
                      ]}
                      testID={`reply-quote-${item.id}`}
                    >
                      {`↩ ${
                        item.reply_to.deleted
                          ? t('messages.deleted')
                          : item.reply_to.kind === 'gift' && !item.reply_to.snippet
                            ? t('messages.giftPreview')
                            : item.reply_to.kind === 'voice' && !item.reply_to.snippet
                              ? `🎤 ${t('messages.voicePreview')}`
                              : (item.reply_to.snippet ?? '')
                      }`}
                    </Text>
                  ) : null}
                  {!hidden && item.kind === 'voice' && item.attachments[0] ? (
                    <VoiceBubble
                      media={item.attachments[0]}
                      mine={mine}
                      testID={`message-voice-${item.id}`}
                    />
                  ) : !hidden && item.attachments.length > 0 ? (
                    <View style={styles.attachments} testID={`message-photos-${item.id}`}>
                      {item.attachments.map((media) => (
                        <MediaPreview key={media.id} media={media} />
                      ))}
                    </View>
                  ) : null}
                  {hidden || item.body ? (
                    <Text
                      style={[
                        theme.typography.body,
                        {
                          color: mine ? theme.colors.onPrimary : theme.colors.textPrimary,
                          fontStyle: hidden ? 'italic' : 'normal',
                        },
                      ]}
                    >
                      {hidden
                        ? t('messages.deleted')
                        : mentionSegments(item.body ?? '', item.mentions ?? [], idByHandle).map(
                            (segment, index) =>
                              segment.userId ? (
                                <Text
                                  key={index}
                                  style={
                                    segment.userId === me
                                      ? [
                                          styles.mention,
                                          styles.mentionMe,
                                          {
                                            backgroundColor: theme.colors.primary,
                                            color: theme.colors.onPrimary,
                                          },
                                        ]
                                      : [
                                          styles.mention,
                                          {
                                            color: mine
                                              ? theme.colors.onPrimary
                                              : theme.colors.primary,
                                          },
                                          mine ? styles.mentionOnGold : null,
                                        ]
                                  }
                                  accessibilityLabel={
                                    segment.userId === me
                                      ? t('messages.mentionedYou', { handle: segment.text })
                                      : undefined
                                  }
                                  testID={`mention-${item.id}-${segment.userId}`}
                                >
                                  {segment.text}
                                </Text>
                              ) : (
                                segment.text
                              ),
                          )}
                    </Text>
                  ) : null}
                  {item.edited_at && !hidden ? (
                    <Text
                      style={[
                        theme.typography.caption,
                        { color: mine ? theme.colors.onPrimary : theme.colors.textSecondary },
                      ]}
                    >
                      {t('messages.edited')}
                    </Text>
                  ) : null}
                  {threaded && (item.thread_reply_count ?? 0) > 0 ? (
                    <Pressable
                      onPress={() => openThread(item)}
                      accessibilityRole="link"
                      hitSlop={6}
                      testID={`thread-link-${item.id}`}
                    >
                      <Text
                        style={[
                          theme.typography.caption,
                          styles.threadLink,
                          { color: mine ? theme.colors.onPrimary : theme.colors.primary },
                        ]}
                      >
                        {t('messages.threadReplies', { count: item.thread_reply_count ?? 0 })}
                      </Text>
                    </Pressable>
                  ) : null}
                  {item.reactions.length > 0 && !hidden ? (
                    <View style={styles.reactions}>
                      {item.reactions.map((reaction) => (
                        <Pressable
                          key={reaction.emoji}
                          onPress={() => toggleReaction(item, reaction.emoji)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: reaction.reacted_by_me }}
                          accessibilityLabel={t('messages.reactionA11y', {
                            emoji: reaction.emoji,
                            count: reaction.count,
                          })}
                          style={[
                            styles.reaction,
                            {
                              borderColor: reaction.reacted_by_me
                                ? theme.colors.onPrimary
                                : theme.colors.divider,
                            },
                          ]}
                          testID={`reaction-${item.id}-${reaction.emoji}`}
                        >
                          <Text
                            style={[
                              theme.typography.caption,
                              { color: mine ? theme.colors.onPrimary : theme.colors.textPrimary },
                            ]}
                          >
                            {`${reaction.emoji} ${reaction.count}`}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </Pressable>
              );
              // My gifts say whether the other person has opened them yet (DM-016).
              const giftStatus =
                mine && gift ? (
                  <View style={styles.status} testID={`gift-status-${item.id}`}>
                    <Ionicons
                      name={gift.opened_at ? 'gift' : 'gift-outline'}
                      size={13}
                      color={gift.opened_at ? theme.colors.primary : theme.colors.textSecondary}
                    />
                    <Text
                      style={[
                        theme.typography.caption,
                        {
                          color: gift.opened_at ? theme.colors.primary : theme.colors.textSecondary,
                        },
                      ]}
                    >
                      {gift.opened_at ? t('messages.giftOpened') : t('messages.giftNotOpened')}
                    </Text>
                  </View>
                ) : null;
              // Group chats: other people's messages carry their face, which opens their profile.
              if (group && !mine) {
                const sender = item.sender;
                return (
                  <View style={styles.theirsRow} testID={`message-row-${item.id}`}>
                    <Pressable
                      onPress={
                        sender
                          ? () => router.push({ pathname: '/user/[id]', params: { id: sender.id } })
                          : undefined
                      }
                      disabled={!sender}
                      accessibilityRole="button"
                      accessibilityLabel={sender?.display_name ?? t('messages.deletedUser')}
                      hitSlop={6}
                      testID={`message-avatar-${item.id}`}
                    >
                      <Avatar user={sender ?? null} size={32} />
                    </Pressable>
                    <View style={styles.theirsColumn}>{bubble}</View>
                  </View>
                );
              }
              if (!isLastMine) {
                return giftStatus ? (
                  <View style={styles.mineColumn}>
                    {bubble}
                    {giftStatus}
                  </View>
                ) : (
                  bubble
                );
              }
              // My newest message: "Sent", then the reader's face and "Read" once they've seen it.
              const reader = direct ? (data?.counterpart ?? null) : null;
              return (
                <View style={styles.mineColumn}>
                  {bubble}
                  {giftStatus}
                  {read ? (
                    <View
                      style={styles.status}
                      accessible
                      accessibilityLabel={
                        reader
                          ? t('messages.readBy', { name: reader.display_name })
                          : t('messages.read')
                      }
                      testID="message-read"
                    >
                      {reader ? <Avatar user={reader} size={16} /> : null}
                      <Text
                        style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                      >
                        {t('messages.read')}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.status} testID="message-sent">
                      <Ionicons name="checkmark" size={13} color={theme.colors.textSecondary} />
                      <Text
                        style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                      >
                        {t('messages.sent')}
                      </Text>
                    </View>
                  )}
                </View>
              );
            }}
          />
        </View>
        <View
          style={[
            styles.composer,
            {
              borderTopColor: theme.colors.divider,
              backgroundColor: theme.colors.background,
              padding: theme.spacing[3],
            },
          ]}
        >
          {restriction ? (
            <Notice tone="info" testID="chat-restricted">
              {restriction}
            </Notice>
          ) : (
            <>
              {failed ? (
                <Notice tone="error" testID="chat-send-error">
                  {failed.reason === 'filtered'
                    ? t('messages.filtered')
                    : t('messages.notSentHint')}
                </Notice>
              ) : null}
              {edit.isError ? (
                <Notice tone="error" testID="chat-edit-failed">
                  {edit.error instanceof ApiProblem &&
                  edit.error.code === 'message_edit_window_expired'
                    ? t('messages.editExpired')
                    : t('messages.editFailed')}
                </Notice>
              ) : null}
              {editing ? (
                <View style={styles.pinRow} testID="chat-editing">
                  <Ionicons name="pencil" size={14} color={theme.colors.primary} />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.fill,
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {t('messages.editing')}
                  </Text>
                  <Pressable
                    onPress={cancelEdit}
                    accessibilityRole="button"
                    accessibilityLabel={t('messages.cancelEdit')}
                    hitSlop={8}
                    testID="chat-cancel-edit"
                  >
                    <Text style={[theme.typography.label, { color: theme.colors.primary }]}>✕</Text>
                  </Pressable>
                </View>
              ) : null}
              {suggestions.length > 0 ? (
                <View
                  style={[
                    styles.mentions,
                    {
                      backgroundColor: theme.colors.surfaceRaised,
                      borderColor: theme.colors.borderAccent,
                    },
                  ]}
                  accessibilityLabel={t('messages.mentionList')}
                  testID="chat-mention-list"
                >
                  {suggestions.map((member) => (
                    <Pressable
                      key={member.user.id}
                      onPress={() => pickMention(member.user.handle, member.user.id)}
                      accessibilityRole="button"
                      accessibilityLabel={t('messages.mentionA11y', {
                        name: member.user.display_name,
                      })}
                      style={({ pressed }) => [styles.mentionRow, { opacity: pressed ? 0.7 : 1 }]}
                      testID={`mention-option-${member.user.id}`}
                    >
                      <Avatar user={member.user} size={24} />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.fill,
                          theme.typography.body,
                          { color: theme.colors.textPrimary },
                        ]}
                      >
                        {member.user.display_name}
                      </Text>
                      <Text
                        style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
                      >
                        {`@${member.user.handle}`}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {replyTo ? (
                <View style={styles.pinRow} testID="chat-replying">
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.fill,
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {t('messages.replyingTo', {
                      name: replyTo.sender?.display_name ?? t('messages.deletedUser'),
                      text: textOf(replyTo),
                    })}
                  </Text>
                  <Pressable
                    onPress={() => setReplyTo(null)}
                    accessibilityRole="button"
                    accessibilityLabel={t('messages.cancelReply')}
                    testID="chat-cancel-reply"
                  >
                    <Text style={[theme.typography.label, { color: theme.colors.primary }]}>✕</Text>
                  </Pressable>
                </View>
              ) : null}
              {photoNotice ? (
                <Notice tone="info" testID="chat-photo-notice">
                  {photoNotice}
                </Notice>
              ) : null}
              {sendPhoto.isError ? <Notice tone="error">{t('compose.uploadFailed')}</Notice> : null}
              {voiceNotice ? (
                <Notice tone="info" testID="chat-voice-notice">
                  {voiceNotice}
                </Notice>
              ) : null}
              {sendVoice.isError && !(sendVoice.error instanceof SilentClipError) ? (
                <Notice tone="error" testID="chat-voice-failed">
                  {t('messages.voiceFailed')}
                </Notice>
              ) : null}
              {unwrap.isError ? (
                <Notice tone="error" testID="gift-open-failed">
                  {t('messages.giftOpenFailed')}
                </Notice>
              ) : null}
              {recording && audio ? (
                <VoiceRecorder
                  audio={audio}
                  onSend={(uri, durationMs) => sendVoice.mutate({ uri, durationMs })}
                  onClose={closeVoice}
                  busy={sendVoice.isPending}
                />
              ) : (
                <Composer
                  value={draft}
                  onChangeText={changeDraft}
                  onSend={submit}
                  onPhoto={choosePhoto}
                  photoBusy={sendPhoto.isPending}
                  sendSide={sendSide}
                  onToggleTray={toggleTray}
                  trayOpen={trayOpen}
                  onFocusField={() => setTrayOpen(false)}
                  onVoice={audio && !editing ? startVoice : undefined}
                />
              )}
            </>
          )}
        </View>
        {trayOpen && !restriction ? (
          <ExpressionTray
            onEmoji={addEmoji}
            onGift={direct ? sendGift : null}
            onPreviewEffect={playEffect}
          />
        ) : null}
      </KeyboardAvoidingView>
      {effect ? (
        <GiftEffectOverlay
          key={effect.key}
          effect={effect.kind}
          gift={effect.gift}
          onDone={endEffect}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  headerTitle: { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 200 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  clip: { overflow: 'hidden' },
  center: { textAlign: 'center' },
  bubble: { maxWidth: '80%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9, gap: 2 },
  // A small corner on the sender's side, like a speech tail (design package).
  mine: { alignSelf: 'flex-end', borderBottomRightRadius: 6 },
  theirs: { alignSelf: 'flex-start', borderBottomLeftRadius: 6, borderWidth: 1 },
  mineColumn: { alignItems: 'flex-end', gap: 3 },
  theirsRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  // The bubble keeps its 80% cap of this column; the face takes the rest.
  theirsColumn: { flex: 1, alignItems: 'flex-start' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  pins: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 6,
  },
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 },
  attachments: { gap: 4, width: 220 },
  threadLink: { fontFamily: fontFamilies.semibold, marginTop: 4 },
  reaction: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 6, paddingVertical: 1 },
  muteBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  quote: { borderLeftWidth: 2, paddingLeft: 6, opacity: 0.9 },
  mentions: { borderWidth: 1, borderRadius: 14, paddingVertical: 4 },
  mentionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 44,
  },
  mention: { fontFamily: fontFamilies.semibold },
  mentionMe: { borderRadius: 4 },
  mentionOnGold: { textDecorationLine: 'underline' },
});
