import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { DEFAULT_COLLECTION } from '@/features/explore/api';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

export interface SavePlaceSheetProps {
  placeName: string;
  /** The traveller's collections so far (the default one is always offered). */
  collections: readonly string[];
  busy?: boolean;
  error?: string | null;
  onSave: (save: { collection: string; note: string | null }) => void;
  onClose: () => void;
}

/** Save a place (TRIP-003): into an existing collection or a new one, with an optional note. */
export function SavePlaceSheet({
  placeName,
  collections,
  busy,
  error,
  onSave,
  onClose,
}: SavePlaceSheetProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  // Reduce motion: the sheet fades in instead of sliding up.
  const reduceMotion = useReduceMotion();
  const choices = [
    DEFAULT_COLLECTION,
    ...collections.filter((name) => name !== DEFAULT_COLLECTION),
  ];
  const [picked, setPicked] = useState(DEFAULT_COLLECTION);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const collection = typed.trim() || picked;
  const label = (name: string) =>
    name === DEFAULT_COLLECTION ? t('saved.defaultCollection') : name;

  return (
    <Modal
      visible
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={onClose}
      testID="save-place-sheet"
    >
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
        <ScrollView
          contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ gap: theme.spacing[1] }}>
            <Text
              accessibilityRole="header"
              style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
            >
              {t('saved.saveTitle')}
            </Text>
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
              {placeName}
            </Text>
          </View>
          <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
            {t('saved.collection')}
          </Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {choices.map((name) => (
              <Chip
                key={name}
                label={label(name)}
                selected={!typed.trim() && picked === name}
                accessibilityRole="radio"
                onPress={() => {
                  setPicked(name);
                  setTyped('');
                }}
                testID={`save-place-collection-${name}`}
              />
            ))}
          </View>
          <TextField
            label={t('saved.newCollection')}
            value={typed}
            onChangeText={setTyped}
            placeholder={t('saved.newCollectionPlaceholder')}
            maxLength={40}
            testID="save-place-new-collection"
          />
          <TextField
            label={t('saved.note')}
            value={note}
            onChangeText={setNote}
            maxLength={500}
            multiline
            testID="save-place-note"
          />
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button
            label={t('saved.save')}
            onPress={() => onSave({ collection, note: note.trim() || null })}
            busy={busy}
            testID="save-place-confirm"
          />
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={onClose}
            testID="save-place-cancel"
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
