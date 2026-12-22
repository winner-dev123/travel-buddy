import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import {
  assistantKeys,
  createConversation,
  listConversations,
  sendBlock,
  type AssistantConversationSummary,
} from '@/features/assistant/api';
import { FeatureUnavailable, ServerFeature } from '@/features/flags/serverFlags';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-044 Travel assistant: my conversations and a new one (optionally about a destination). */
export default function AssistantScreen() {
  return (
    <ServerFeature anyOf={['ai_assistant']}>
      <Conversations />
    </ServerFeature>
  );
}

function Conversations() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { destination, destinationName } = useLocalSearchParams<{
    destination?: string;
    destinationName?: string;
  }>();
  const conversations = useQuery({
    queryKey: assistantKeys.conversations,
    queryFn: () => listConversations(getApiClient()),
  });
  const create = useMutation({
    mutationFn: () => createConversation(getApiClient(), destination ?? null),
    onSuccess: (conversation) => {
      queryClient.setQueryData(assistantKeys.conversation(conversation.id), conversation);
      void queryClient.invalidateQueries({ queryKey: assistantKeys.conversations, exact: true });
      router.push({ pathname: '/assistant/[id]', params: { id: conversation.id } });
    },
  });
  const blocked = sendBlock(create.error);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('assistant.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        <View style={{ gap: theme.spacing[1] }}>
          <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
            {t('assistant.eyebrow').toUpperCase()}
          </Text>
          <Text
            accessibilityRole="header"
            style={[theme.typography.title1, { color: theme.colors.textPrimary }]}
          >
            {t('assistant.headline')}
          </Text>
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('assistant.intro')}
          </Text>
        </View>
        <Button
          label={
            destination && destinationName
              ? t('assistant.newAbout', { place: destinationName })
              : t('assistant.new')
          }
          icon="sparkles"
          busy={create.isPending}
          onPress={() => create.mutate()}
          testID="assistant-new"
        />
        {blocked === 'disabled' ? (
          <FeatureUnavailable />
        ) : blocked === 'unavailable' ? (
          <Notice tone="info" testID="assistant-unavailable">
            {t('assistant.unavailable')}
          </Notice>
        ) : blocked ? (
          <Notice tone="error">{t('assistant.createFailed')}</Notice>
        ) : null}

        <Text style={[theme.typography.overline, { color: theme.colors.textSecondary }]}>
          {t('assistant.recent').toUpperCase()}
        </Text>
        {conversations.isPending ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : conversations.isError ? (
          <Notice tone="error">{t('assistant.loadFailed')}</Notice>
        ) : (conversations.data ?? []).length === 0 ? (
          <Text
            style={[theme.typography.body, { color: theme.colors.textSecondary }]}
            testID="assistant-empty"
          >
            {t('assistant.empty')}
          </Text>
        ) : (
          <View
            style={[
              styles.card,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderAccent },
            ]}
          >
            {(conversations.data ?? []).map((conversation, index) => (
              <ConversationRow
                key={conversation.id}
                conversation={conversation}
                first={index === 0}
                locale={i18n.language}
                onPress={() =>
                  router.push({ pathname: '/assistant/[id]', params: { id: conversation.id } })
                }
              />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ConversationRow({
  conversation,
  first,
  locale,
  onPress,
}: {
  conversation: AssistantConversationSummary;
  first: boolean;
  locale: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const title = conversation.title ?? t('assistant.untitled');
  const date = new Date(conversation.updated_at).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
  });
  const detail = [conversation.destination?.name, date].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${detail}`}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: theme.minTouchTarget + 12,
          padding: theme.spacing[4],
          gap: theme.spacing[3],
          backgroundColor: pressed ? theme.colors.surfaceRaised : 'transparent',
          borderTopColor: theme.colors.divider,
          borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
        },
      ]}
      testID={`assistant-conversation-${conversation.id}`}
    >
      <Ionicons
        name="chatbubble-ellipses-outline"
        size={22}
        color={theme.colors.primary}
        accessible={false}
      />
      <View style={styles.fill}>
        <Text
          numberOfLines={1}
          style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
        >
          {title}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {detail}
        </Text>
      </View>
      <Ionicons
        name="chevron-forward"
        size={18}
        color={theme.colors.textSecondary}
        accessible={false}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
