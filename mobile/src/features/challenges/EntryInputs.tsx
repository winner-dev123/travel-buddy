import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ChallengeContent } from '@/features/challenges/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** Trivia and quiz: each question with its options; one pick per question. */
export function ChoiceEntry({
  questions,
  choices,
  onChoose,
}: {
  questions: ChallengeContent['questions'];
  choices: (number | null)[];
  onChoose: (question: number, option: number) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[4] }} testID="challenge-choices">
      {questions.map((question, index) => (
        <View key={index} style={{ gap: theme.spacing[2] }} accessibilityRole="radiogroup">
          <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
            {questions.length > 1
              ? t('challenges.play.questionLine', { number: index + 1, prompt: question.prompt })
              : question.prompt}
          </Text>
          {question.options.map((option, at) => {
            const picked = choices[index] === at;
            return (
              <Pressable
                key={at}
                accessibilityRole="radio"
                accessibilityState={{ selected: picked }}
                onPress={() => onChoose(index, at)}
                style={[
                  styles.option,
                  {
                    borderColor: picked ? theme.colors.primary : theme.colors.divider,
                    backgroundColor: picked ? theme.colors.primaryMuted : theme.colors.surface,
                    borderRadius: theme.radii.md,
                    padding: theme.spacing[3],
                  },
                ]}
                testID={`choice-${index}-${at}`}
              >
                <Ionicons
                  name={picked ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={picked ? theme.colors.primary : theme.colors.textSecondary}
                />
                <Text
                  style={[
                    styles.fill,
                    theme.typography.body,
                    { color: picked ? theme.colors.onPrimaryMuted : theme.colors.textPrimary },
                  ]}
                >
                  {option}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export interface PickedPhoto {
  id: string;
  uri: string;
}

/** Photo games: one slot per photo needed (a scavenger hunt's items, in order). */
export function PhotoEntry({
  slots,
  photos,
  busy,
  onPick,
  onRemove,
}: {
  /** What each photo shows: the item's title and hint, or the theme. */
  slots: { title: string; hint: string | null }[];
  photos: (PickedPhoto | null)[];
  busy: number | null;
  onPick: (slot: number) => void;
  onRemove: (slot: number) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[3] }} testID="challenge-photos">
      {slots.map((slot, index) => {
        const photo = photos[index] ?? null;
        return (
          <View
            key={index}
            style={[
              styles.slot,
              {
                borderColor: photo ? theme.colors.primary : theme.colors.divider,
                borderRadius: theme.radii.md,
                padding: theme.spacing[3],
                gap: theme.spacing[3],
              },
            ]}
            testID={`photo-slot-${index}`}
          >
            {photo ? (
              <Image
                source={{ uri: photo.uri }}
                style={[styles.thumb, { borderRadius: theme.radii.sm }]}
                accessibilityIgnoresInvertColors
                accessibilityLabel={t('challenges.play.photoOf', { item: slot.title })}
              />
            ) : (
              <View
                style={[
                  styles.thumb,
                  styles.center,
                  { borderRadius: theme.radii.sm, backgroundColor: theme.colors.surfaceRaised },
                ]}
              >
                {busy === index ? (
                  <ActivityIndicator color={theme.colors.primary} />
                ) : (
                  <Ionicons name="camera-outline" size={24} color={theme.colors.textSecondary} />
                )}
              </View>
            )}
            <View style={[styles.fill, { gap: theme.spacing[1] }]}>
              <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                {slot.title}
              </Text>
              {slot.hint ? (
                <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                  {slot.hint}
                </Text>
              ) : null}
              <View style={styles.actions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => onPick(index)}
                  disabled={busy !== null}
                  hitSlop={6}
                  testID={`photo-slot-${index}-pick`}
                >
                  <Text style={[theme.typography.label, { color: theme.colors.primary }]}>
                    {photo ? t('challenges.play.changePhoto') : t('challenges.play.addPhoto')}
                  </Text>
                </Pressable>
                {photo ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onRemove(index)}
                    hitSlop={6}
                    testID={`photo-slot-${index}-remove`}
                  >
                    <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
                      {t('challenges.play.removePhoto')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1 },
  slot: { flexDirection: 'row', alignItems: 'center', borderWidth: 1 },
  thumb: { width: 72, height: 72 },
  center: { alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 16, marginTop: 4 },
});
