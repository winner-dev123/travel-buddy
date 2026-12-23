import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, TextField } from '@/components/Form';
import type { ChallengeContent, ChallengeKind, NewContent } from '@/features/challenges/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** Each game's icon, on its card and in the form. */
export const KIND_ICONS: Record<ChallengeKind, keyof typeof Ionicons.glyphMap> = {
  riddle: 'extension-puzzle-outline',
  trivia: 'help-circle-outline',
  quiz: 'list-outline',
  photo: 'camera-outline',
  scavenger_hunt: 'search-outline',
};

/** Limits the server enforces (CHAL-017); the form keeps within them. */
export const LIMITS = {
  quizQuestions: { min: 2, max: 20 },
  options: { min: 2, max: 6 },
  items: { min: 2, max: 15 },
} as const;

/** A question as it is being written; `correct` is unknown when a saved draft is reopened
 * (the right options are never sent back, CHAL-008). */
export interface DraftQuestion {
  prompt: string;
  options: string[];
  correct: number | null;
}

export interface DraftItem {
  title: string;
  hint: string;
}

export const blankQuestion = (): DraftQuestion => ({
  prompt: '',
  options: ['', ''],
  correct: null,
});
export const blankItem = (): DraftItem => ({ title: '', hint: '' });

/** The editor's starting questions and items for a kind, or for a saved draft. */
export function draftContent(
  kind: ChallengeKind,
  saved?: ChallengeContent | null,
): { questions: DraftQuestion[]; items: DraftItem[]; passMark: string } {
  const questions = (saved?.questions ?? []).map((q) => ({
    prompt: q.prompt,
    options: [...q.options],
    correct: null,
  }));
  const items = (saved?.items ?? []).map((item) => ({ title: item.title, hint: item.hint ?? '' }));
  return {
    questions: questions.length
      ? questions
      : kind === 'trivia'
        ? [blankQuestion()]
        : kind === 'quiz'
          ? [blankQuestion(), blankQuestion()]
          : [],
    items: items.length || kind !== 'scavenger_hunt' ? items : [blankItem(), blankItem()],
    passMark: saved?.pass_mark ? String(saved.pass_mark) : '',
  };
}

function questionValid(q: DraftQuestion): boolean {
  const options = q.options.map((o) => o.trim());
  return (
    q.prompt.trim().length >= 3 &&
    options.length >= LIMITS.options.min &&
    options.length <= LIMITS.options.max &&
    options.every(Boolean) &&
    new Set(options.map((o) => o.toLocaleLowerCase())).size === options.length &&
    q.correct !== null &&
    q.correct >= 0 &&
    q.correct < options.length
  );
}

/** The content to send for a kind, or null while the form doesn't make a valid game yet. */
export function buildContent(
  kind: ChallengeKind,
  questions: DraftQuestion[],
  items: DraftItem[],
  passMark: string,
): NewContent | null {
  if (kind === 'trivia' || kind === 'quiz') {
    const count = questions.length;
    if (kind === 'trivia' && count !== 1) return null;
    if (kind === 'quiz' && (count < LIMITS.quizQuestions.min || count > LIMITS.quizQuestions.max))
      return null;
    if (!questions.every(questionValid)) return null;
    const mark = passMark.trim() ? Number.parseInt(passMark, 10) : count;
    if (!Number.isInteger(mark) || mark < 1 || mark > count) return null;
    return {
      questions: questions.map((q) => ({
        prompt: q.prompt.trim(),
        options: q.options.map((o) => o.trim()),
        correct_option: q.correct!,
      })),
      ...(kind === 'quiz' ? { pass_mark: mark } : {}),
    };
  }
  if (kind === 'scavenger_hunt') {
    if (items.length < LIMITS.items.min || items.length > LIMITS.items.max) return null;
    if (!items.every((item) => item.title.trim().length >= 2)) return null;
    return {
      items: items.map((item) => ({
        title: item.title.trim(),
        ...(item.hint.trim() ? { hint: item.hint.trim() } : {}),
      })),
    };
  }
  return {};
}

const replaceAt = <T,>(list: T[], index: number, value: T) =>
  list.map((old, at) => (at === index ? value : old));
const removeAt = <T,>(list: T[], index: number) => list.filter((_, at) => at !== index);

/** Questions with options and the right one ticked (trivia: one; quiz: 2-20 and a pass mark). */
export function QuestionsEditor({
  kind,
  questions,
  onChange,
  passMark,
  onPassMark,
  keyUnknown,
}: {
  kind: 'trivia' | 'quiz';
  questions: DraftQuestion[];
  onChange: (next: DraftQuestion[]) => void;
  passMark: string;
  onPassMark: (value: string) => void;
  /** A reopened draft: the right options must be ticked again before saving. */
  keyUnknown: boolean;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const quiz = kind === 'quiz';
  return (
    <View style={{ gap: theme.spacing[3] }} testID="challenge-questions">
      {keyUnknown ? (
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {t('challenges.editor.tickAgain')}
        </Text>
      ) : null}
      {questions.map((question, index) => (
        <View
          key={index}
          style={[
            styles.block,
            {
              borderColor: theme.colors.divider,
              borderRadius: theme.radii.md,
              padding: theme.spacing[3],
              gap: theme.spacing[2],
            },
          ]}
          testID={`question-${index}`}
        >
          <View style={styles.headerRow}>
            <Text
              style={[styles.fill, theme.typography.label, { color: theme.colors.textPrimary }]}
            >
              {t('challenges.editor.question', { number: index + 1 })}
            </Text>
            {quiz && questions.length > LIMITS.quizQuestions.min ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('challenges.editor.removeQuestion', { number: index + 1 })}
                onPress={() => onChange(removeAt(questions, index))}
                hitSlop={8}
                testID={`question-${index}-remove`}
              >
                <Ionicons name="trash-outline" size={20} color={theme.colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
          <TextField
            label={t('challenges.editor.prompt')}
            value={question.prompt}
            onChangeText={(prompt) =>
              onChange(replaceAt(questions, index, { ...question, prompt }))
            }
            maxLength={300}
            multiline
            testID={`question-${index}-prompt`}
          />
          {question.options.map((option, at) => {
            const right = question.correct === at;
            return (
              <View key={at} style={styles.optionRow}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: right }}
                  accessibilityLabel={t('challenges.editor.markRight', { number: at + 1 })}
                  onPress={() =>
                    onChange(replaceAt(questions, index, { ...question, correct: at }))
                  }
                  hitSlop={8}
                  testID={`question-${index}-right-${at}`}
                >
                  <Ionicons
                    name={right ? 'checkmark-circle' : 'ellipse-outline'}
                    size={26}
                    color={right ? theme.colors.onSuccessSurface : theme.colors.textSecondary}
                  />
                </Pressable>
                <View style={styles.fill}>
                  <TextField
                    label={t('challenges.editor.option', { number: at + 1 })}
                    value={option}
                    onChangeText={(text) =>
                      onChange(
                        replaceAt(questions, index, {
                          ...question,
                          options: replaceAt(question.options, at, text),
                        }),
                      )
                    }
                    maxLength={120}
                    testID={`question-${index}-option-${at}`}
                  />
                </View>
                {question.options.length > LIMITS.options.min ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('challenges.editor.removeOption', { number: at + 1 })}
                    onPress={() =>
                      onChange(
                        replaceAt(questions, index, {
                          ...question,
                          options: removeAt(question.options, at),
                          correct:
                            question.correct === null || question.correct === at
                              ? null
                              : question.correct > at
                                ? question.correct - 1
                                : question.correct,
                        }),
                      )
                    }
                    hitSlop={8}
                    testID={`question-${index}-option-${at}-remove`}
                  >
                    <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {question.options.length < LIMITS.options.max ? (
            <Button
              label={t('challenges.editor.addOption')}
              variant="ghost"
              icon="add"
              onPress={() =>
                onChange(
                  replaceAt(questions, index, { ...question, options: [...question.options, ''] }),
                )
              }
              testID={`question-${index}-add-option`}
            />
          ) : null}
          {question.correct === null ? (
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {t('challenges.editor.pickRight')}
            </Text>
          ) : null}
        </View>
      ))}
      {quiz && questions.length < LIMITS.quizQuestions.max ? (
        <Button
          label={t('challenges.editor.addQuestion')}
          variant="secondary"
          icon="add"
          onPress={() => onChange([...questions, blankQuestion()])}
          testID="question-add"
        />
      ) : null}
      {quiz ? (
        <TextField
          label={t('challenges.editor.passMark')}
          hint={t('challenges.editor.passMarkHint', { count: questions.length })}
          value={passMark}
          onChangeText={onPassMark}
          keyboardType="number-pad"
          testID="question-pass-mark"
        />
      ) : null}
    </View>
  );
}

/** The things to find and photograph in a scavenger hunt (2-15), each with an optional hint. */
export function ItemsEditor({
  items,
  onChange,
}: {
  items: DraftItem[];
  onChange: (next: DraftItem[]) => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={{ gap: theme.spacing[3] }} testID="challenge-items">
      {items.map((item, index) => (
        <View
          key={index}
          style={[
            styles.block,
            {
              borderColor: theme.colors.divider,
              borderRadius: theme.radii.md,
              padding: theme.spacing[3],
              gap: theme.spacing[2],
            },
          ]}
        >
          <View style={styles.headerRow}>
            <Text
              style={[styles.fill, theme.typography.label, { color: theme.colors.textPrimary }]}
            >
              {t('challenges.editor.item', { number: index + 1 })}
            </Text>
            {items.length > LIMITS.items.min ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('challenges.editor.removeItem', { number: index + 1 })}
                onPress={() => onChange(removeAt(items, index))}
                hitSlop={8}
                testID={`item-${index}-remove`}
              >
                <Ionicons name="trash-outline" size={20} color={theme.colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
          <TextField
            label={t('challenges.editor.itemTitle')}
            value={item.title}
            onChangeText={(title) => onChange(replaceAt(items, index, { ...item, title }))}
            maxLength={120}
            testID={`item-${index}-title`}
          />
          <TextField
            label={t('challenges.editor.itemHint')}
            value={item.hint}
            onChangeText={(hint) => onChange(replaceAt(items, index, { ...item, hint }))}
            maxLength={300}
            testID={`item-${index}-hint`}
          />
        </View>
      ))}
      {items.length < LIMITS.items.max ? (
        <Button
          label={t('challenges.editor.addItem')}
          variant="secondary"
          icon="add"
          onPress={() => onChange([...items, blankItem()])}
          testID="item-add"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  block: { borderWidth: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
