import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Chip } from '@/components/Chip';
import { Button, Notice } from '@/components/Form';
import {
  assistantKeys,
  deleteConversation,
  getConversation,
  hasPendingReply,
  MAX_MESSAGE_LENGTH,
  sendBlock,
  sendMessage,
  type AssistantConversation,
  type AssistantMessage,
} from '@/features/assistant/api';
import { FeatureUnavailable, ServerFeature } from '@/features/flags/serverFlags';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

/** How often the conversation is read again while a reply is being written. */
const POLL_MS = 1500;

/**
 * SCR-045 Assistant chat (AI-006): questions and grounded answers. Answers may point to catalog
 * places and destination guides (chips open the place or the guide) and never state hours, prices or safety as verified; the
 * disclaimer stays visible. Replies are written in the background: the screen polls while one
 * is pending.
 */
export default function AssistantChatScreen() {
  return (
    <ServerFeature anyOf={['ai_assistant']}>
      <Chat />
    </ServerFeature>
  );
}

function Chat() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const key = useRef(getApiClient().newIdempotencyKey());
  const [text, setText] = useState('');

  const conversation = useQuery({
    queryKey: assistantKeys.conversation(id),
    queryFn: () => getConversation(getApiClient(), id),
    refetchInterval: (query) =>
      hasPendingReply(query.state.data as AssistantConversation | undefined) ? POLL_MS : false,
  });
  const data = conversation.data;
  const pending = hasPendingReply(data);

  const send = useMutation({
    mutationFn: (question: string) => sendMessage(getApiClient(), id, key.current, question),
    onSuccess: (turn) => {
      key.current = getApiClient().newIdempotencyKey();
      setText('');
      queryClient.setQueryData<AssistantConversation>(assistantKeys.conversation(id), (old) =>
        old
          ? { ...old, messages: [...old.messages, turn.message, turn.reply], quota: turn.quota }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: assistantKeys.conversations, exact: true });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteConversation(getApiClient(), id),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: assistantKeys.conversation(id), exact: true });
      void queryClient.invalidateQueries({ queryKey: assistantKeys.conversations, exact: true });
      router.back();
    },
  });

  const blocked = sendBlock(send.error);
  const quotaReached =
    blocked === 'quota' || (data ? data.quota.used >= data.quota.limit && !pending : false);
  const question = text.trim();
  const canSend = question.length > 0 && !pending && !send.isPending && !quotaReached;

  const submit = (value: string) => {
    const trimmed = value.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!trimmed || pending || send.isPending) return;
    send.mutate(trimmed);
  };
  const confirmDelete = () =>
    Alert.alert(t('assistant.deleteTitle'), t('assistant.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('assistant.delete'), style: 'destructive', onPress: () => remove.mutate() },
    ]);

  const count = data?.messages.length ?? 0;
  useEffect(() => {
    if (count > 0) scroll.current?.scrollToEnd({ animated: false });
  }, [count, pending]);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: data?.title ?? t('assistant.title') }} />
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.toolbar,
            {
              paddingHorizontal: theme.spacing[4],
              paddingVertical: theme.spacing[2],
              gap: theme.spacing[2],
              borderBottomColor: theme.colors.divider,
            },
          ]}
        >
          <Ionicons
            name="sparkles-outline"
            size={16}
            color={theme.colors.primary}
            accessible={false}
          />
          <Text
            numberOfLines={1}
            style={[theme.typography.caption, styles.fill, { color: theme.colors.textSecondary }]}
            testID="assistant-context"
          >
            {data?.destination
              ? t('assistant.about', { place: data.destination.name })
              : t('assistant.general')}
          </Text>
          {data ? (
            <Pressable
              onPress={confirmDelete}
              accessibilityRole="button"
              accessibilityLabel={t('assistant.delete')}
              hitSlop={10}
              disabled={remove.isPending}
              testID="assistant-delete"
            >
              <Ionicons name="trash-outline" size={20} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          ref={scroll}
          style={styles.fill}
          contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
          keyboardShouldPersistTaps="handled"
        >
          <View
            style={[
              styles.disclaimer,
              {
                borderColor: theme.colors.borderAccent,
                padding: theme.spacing[3],
                gap: theme.spacing[2],
                borderRadius: theme.radii.md,
              },
            ]}
            accessibilityRole="text"
            testID="assistant-disclaimer"
          >
            <Ionicons
              name="information-circle-outline"
              size={18}
              color={theme.colors.primary}
              accessible={false}
            />
            <Text
              style={[theme.typography.caption, styles.fill, { color: theme.colors.textSecondary }]}
            >
              {data?.disclaimer ?? t('assistant.disclaimer')}
            </Text>
          </View>

          {conversation.isPending ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : conversation.isError ? (
            <Notice tone="error">{t('assistant.loadFailed')}</Notice>
          ) : count === 0 ? (
            <View style={{ gap: theme.spacing[2] }} testID="assistant-welcome">
              <Text style={[theme.typography.title3, { color: theme.colors.textPrimary }]}>
                {t('assistant.welcomeTitle')}
              </Text>
              <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
                {t('assistant.welcomeBody')}
              </Text>
            </View>
          ) : null}

          {(data?.messages ?? []).map((message, index, all) => (
            <MessageBubble
              key={message.id}
              message={message}
              latest={index === all.length - 1}
              onPlace={(placeId) =>
                router.push({ pathname: '/places/[id]', params: { id: placeId } })
              }
              onGuide={(guideId) =>
                router.push({ pathname: '/guides/[id]', params: { id: guideId } })
              }
              onSuggestion={(suggestion) => submit(suggestion)}
            />
          ))}
        </ScrollView>

        <View style={{ paddingHorizontal: theme.spacing[4], gap: theme.spacing[2] }}>
          {quotaReached ? (
            <View style={{ gap: theme.spacing[2] }} testID="assistant-quota">
              <Notice tone="info">
                {data?.quota.resets_at
                  ? t('assistant.quotaReached', { count: data.quota.limit })
                  : t('assistant.quotaReachedShort')}
              </Notice>
              <Button
                label={t('assistant.upgrade')}
                variant="secondary"
                icon="diamond-outline"
                onPress={() =>
                  router.push({ pathname: '/paywall', params: { reason: 'ai.assistant_messages' } })
                }
                testID="assistant-paywall"
              />
            </View>
          ) : blocked === 'unavailable' ? (
            <Notice tone="info" testID="assistant-unavailable">
              {t('assistant.unavailable')}
            </Notice>
          ) : blocked === 'busy' ? (
            <Notice tone="info" testID="assistant-busy">
              {t('assistant.busy')}
            </Notice>
          ) : blocked === 'disabled' ? (
            <FeatureUnavailable />
          ) : blocked === 'failed' ? (
            <Notice tone="error" testID="assistant-send-failed">
              {t('assistant.sendFailed')}
            </Notice>
          ) : null}
        </View>

        <View
          style={[
            styles.composer,
            {
              padding: theme.spacing[3],
              gap: theme.spacing[2],
              borderTopColor: theme.colors.divider,
            },
          ]}
        >
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={t('assistant.placeholder')}
            placeholderTextColor={theme.colors.textSecondary}
            selectionColor={theme.colors.primary}
            cursorColor={theme.colors.primary}
            maxLength={MAX_MESSAGE_LENGTH}
            multiline
            editable={!quotaReached}
            accessibilityLabel={t('assistant.placeholder')}
            style={[
              theme.typography.body,
              styles.input,
              {
                color: theme.colors.textPrimary,
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.borderStrong,
                borderRadius: theme.radii.lg,
                paddingHorizontal: theme.spacing[3],
              },
            ]}
            testID="assistant-input"
          />
          <Pressable
            onPress={() => submit(text)}
            disabled={!canSend}
            accessibilityRole="button"
            accessibilityLabel={t('assistant.send')}
            accessibilityState={{ disabled: !canSend, busy: send.isPending }}
            style={[
              styles.send,
              {
                backgroundColor: theme.colors.primary,
                opacity: canSend ? 1 : 0.4,
              },
            ]}
            testID="assistant-send"
          >
            {send.isPending ? (
              <ActivityIndicator size="small" color={theme.colors.onPrimary} />
            ) : (
              <Ionicons name="arrow-up" size={20} color={theme.colors.onPrimary} />
            )}
          </Pressable>
        </View>
        {text.length > MAX_MESSAGE_LENGTH - 200 ? (
          <Text
            style={[
              theme.typography.caption,
              styles.counter,
              { color: theme.colors.textSecondary, paddingHorizontal: theme.spacing[4] },
            ]}
          >
            {t('assistant.remaining', { count: MAX_MESSAGE_LENGTH - text.length })}
          </Text>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function MessageBubble({
  message,
  latest,
  onPlace,
  onGuide,
  onSuggestion,
}: {
  message: AssistantMessage;
  latest: boolean;
  onPlace: (placeId: string) => void;
  onGuide: (guideId: string) => void;
  onSuggestion: (text: string) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const mine = message.role === 'user';

  if (message.status === 'pending') {
    return <Typing />;
  }
  if (message.status === 'failed') {
    return (
      <View style={styles.theirs} testID={`assistant-failed-${message.id}`}>
        <Notice tone="error">
          {message.error?.code === 'ai_unavailable'
            ? t('assistant.replyUnavailable')
            : t('assistant.replyFailed')}
        </Notice>
      </View>
    );
  }
  return (
    <View style={[mine ? styles.mine : styles.theirs, { gap: theme.spacing[2] }]}>
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: mine ? theme.colors.primary : theme.colors.surface,
            borderColor: mine ? 'transparent' : theme.colors.borderAccent,
            borderRadius: theme.radii.lg,
            paddingHorizontal: theme.spacing[3],
            paddingVertical: theme.spacing[2],
          },
        ]}
        accessibilityLabel={
          mine
            ? t('assistant.youSaid', { text: message.text ?? '' })
            : t('assistant.assistantSaid', { text: message.text ?? '' })
        }
        testID={`assistant-message-${message.id}`}
      >
        <Text
          selectable
          style={[
            theme.typography.body,
            { color: mine ? theme.colors.onPrimary : theme.colors.textPrimary },
          ]}
        >
          {message.text}
        </Text>
      </View>
      {!mine && message.places.length > 0 ? (
        <View style={styles.chips} testID={`assistant-places-${message.id}`}>
          {message.places.map((place) => (
            <Chip
              key={place.id}
              label={place.name}
              icon="location-outline"
              tone="quiet"
              onPress={() => onPlace(place.id)}
              testID={`assistant-place-${place.id}`}
            />
          ))}
        </View>
      ) : null}
      {!mine && (message.guides?.length ?? 0) > 0 ? (
        <View style={styles.chips} testID={`assistant-guides-${message.id}`}>
          {(message.guides ?? []).map((guide) => (
            <Chip
              key={guide.id}
              label={guide.title}
              icon={guide.entitled ? 'book-outline' : 'lock-closed-outline'}
              tone="quiet"
              onPress={() => onGuide(guide.id)}
              accessibilityLabel={
                guide.entitled
                  ? t('assistant.openGuide', { title: guide.title })
                  : t('assistant.openPremiumGuide', { title: guide.title })
              }
              testID={`assistant-guide-${guide.id}`}
            />
          ))}
        </View>
      ) : null}
      {!mine && latest && message.suggestions.length > 0 ? (
        <View style={styles.chips}>
          {message.suggestions.map((suggestion, index) => (
            <Chip
              key={suggestion}
              label={suggestion}
              icon="chatbubble-outline"
              onPress={() => onSuggestion(suggestion)}
              testID={`assistant-suggestion-${index}`}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Three gold dots while the reply is written; still dots when the OS asks for less motion. */
function Typing() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [pulse] = useState(() => new Animated.Value(0.4));
  useEffect(() => {
    if (reduceMotion) {
      pulse.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 500, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.4, duration: 500, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);
  return (
    <View
      style={[
        styles.theirs,
        styles.typing,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.lg,
          paddingHorizontal: theme.spacing[3],
          paddingVertical: theme.spacing[2],
          gap: theme.spacing[2],
        },
      ]}
      accessibilityRole="progressbar"
      accessibilityLabel={t('assistant.typing')}
      accessibilityLiveRegion="polite"
      testID="assistant-typing"
    >
      <Animated.View style={[styles.dots, { opacity: pulse }]}>
        {[0, 1, 2].map((dot) => (
          <View key={dot} style={[styles.dot, { backgroundColor: theme.colors.primary }]} />
        ))}
      </Animated.View>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {t('assistant.typing')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  disclaimer: { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1 },
  mine: { alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: '85%' },
  theirs: { alignSelf: 'flex-start', alignItems: 'flex-start', maxWidth: '92%' },
  bubble: { borderWidth: StyleSheet.hairlineWidth },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  typing: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, minHeight: 44, maxHeight: 140, borderWidth: 1, paddingVertical: 10 },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  counter: { textAlign: 'right', paddingBottom: 4 },
});
