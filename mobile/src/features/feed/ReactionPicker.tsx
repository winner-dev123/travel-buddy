import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { scrims } from '@/theme/tokens';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

import type { Post, ReactionType } from './types';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/** The API's reactions (POST-005), in the order the picker shows them. */
export const REACTIONS: readonly ReactionType[] = ['like', 'love', 'helpful', 'wow'];

/** Filled glyphs; a story without my reaction shows the heart outline. */
export const REACTION_ICONS: Record<ReactionType, IoniconName> = {
  like: 'heart',
  love: 'rose',
  helpful: 'bulb',
  wow: 'sparkles',
};

/**
 * The reactions to a story, opened by a long press on its like button: the four kinds with how
 * many people chose each (when the API says), mine marked, and a way to take mine back.
 */
export function ReactionPicker({
  current,
  counts,
  onChoose,
  onClose,
  testID,
}: {
  current: ReactionType | null;
  counts: Post['counts']['reactions_by_type'];
  onChoose: (reaction: ReactionType | null) => void;
  onClose: () => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  return (
    <Modal
      visible
      transparent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable
        style={[styles.backdrop, { backgroundColor: scrims.backdrop }]}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t('post.reactions.close')}
        testID={`${testID}-backdrop`}
      >
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surfaceRaised,
              borderColor: theme.colors.borderAccent,
              paddingBottom: Math.max(insets.bottom, theme.spacing[4]),
            },
          ]}
          testID={testID}
        >
          <Text
            accessibilityRole="header"
            style={[theme.typography.title3, styles.title, { color: theme.colors.textPrimary }]}
          >
            {t('post.reactions.title')}
          </Text>
          <View style={styles.row} accessibilityRole="radiogroup">
            {REACTIONS.map((reaction) => {
              const selected = current === reaction;
              const count = counts?.[reaction];
              const label = t(`post.reactions.${reaction}`);
              return (
                <Pressable
                  key={reaction}
                  onPress={() => onChoose(reaction)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={
                    count === undefined
                      ? label
                      : t('post.reactions.option', { reaction: label, count })
                  }
                  style={({ pressed }) => [styles.option, { opacity: pressed ? 0.8 : 1 }]}
                  testID={`${testID}-${reaction}`}
                >
                  <View
                    style={[
                      styles.circle,
                      {
                        backgroundColor: selected ? theme.colors.primaryMuted : 'transparent',
                        borderColor: selected ? theme.colors.primary : theme.colors.borderAccent,
                      },
                    ]}
                  >
                    <Ionicons
                      name={REACTION_ICONS[reaction]}
                      size={26}
                      color={selected ? theme.colors.primary : theme.colors.textPrimary}
                    />
                  </View>
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: selected ? theme.colors.primary : theme.colors.textSecondary },
                    ]}
                  >
                    {label}
                  </Text>
                  {count !== undefined ? (
                    <Text
                      style={[theme.typography.label, { color: theme.colors.textPrimary }]}
                      testID={`${testID}-${reaction}-count`}
                    >
                      {count}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          {current ? (
            <Pressable
              onPress={() => onChoose(null)}
              accessibilityRole="button"
              style={[styles.remove, { borderTopColor: theme.colors.divider }]}
              testID={`${testID}-remove`}
            >
              <Text style={[theme.typography.bodyStrong, { color: theme.colors.textSecondary }]}>
                {t('post.reactions.remove')}
              </Text>
            </Pressable>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingTop: 20,
    gap: 16,
  },
  title: { paddingHorizontal: 24 },
  row: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 12 },
  option: { alignItems: 'center', gap: 6, minWidth: 72 },
  circle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  remove: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
