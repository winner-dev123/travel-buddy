import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Notice, TextField } from '@/components/Form';
import type { Trip, TripDetailsPatch } from '@/features/explore/api';
import { useAppTheme } from '@/theme/useAppTheme';
import { useReduceMotion } from '@/theme/useReduceMotion';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TripDetailsEditorProps {
  trip: Pick<Trip, 'title' | 'start_date' | 'end_date'>;
  busy?: boolean;
  /** Why the last save failed, in the traveller's words. */
  error?: string | null;
  /** Only the fields that changed. */
  onSave: (patch: TripDetailsPatch) => void;
  onClose: () => void;
}

/** Rename a trip or move its dates (TRIP-001). Days are added or removed on the trip itself. */
export function TripDetailsEditor({ trip, busy, error, onSave, onClose }: TripDetailsEditorProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  // Reduce motion: the sheet fades in instead of sliding up.
  const reduceMotion = useReduceMotion();
  const [title, setTitle] = useState(trip.title);
  const [start, setStart] = useState(trip.start_date);
  const [end, setEnd] = useState(trip.end_date);
  const datesValid = DATE.test(start.trim()) && DATE.test(end.trim()) && start.trim() <= end.trim();
  const patch: TripDetailsPatch = {};
  if (title.trim() && title.trim() !== trip.title) patch.title = title.trim().slice(0, 100);
  if (start.trim() !== trip.start_date) patch.start_date = start.trim();
  if (end.trim() !== trip.end_date) patch.end_date = end.trim();
  const canSave = title.trim().length > 0 && datesValid && Object.keys(patch).length > 0;

  return (
    <Modal
      visible
      animationType={reduceMotion ? 'fade' : 'slide'}
      onRequestClose={onClose}
      testID="trip-details-editor"
    >
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.colors.background }]}>
        <ScrollView
          contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}
          keyboardShouldPersistTaps="handled"
        >
          <Text
            accessibilityRole="header"
            style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
          >
            {t('trips.editDetails')}
          </Text>
          <TextField
            label={t('trips.nameLabel')}
            value={title}
            onChangeText={setTitle}
            maxLength={100}
            testID="trip-details-title"
          />
          <TextField
            label={t('planner.start')}
            value={start}
            onChangeText={setStart}
            placeholder="2026-12-04"
            autoCapitalize="none"
            autoCorrect={false}
            testID="trip-details-start"
          />
          <TextField
            label={t('planner.end')}
            value={end}
            onChangeText={setEnd}
            placeholder="2026-12-06"
            autoCapitalize="none"
            autoCorrect={false}
            hint={t('trips.datesKeepDays')}
            testID="trip-details-end"
          />
          {!datesValid ? (
            <Text
              style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
              testID="trip-details-dates-invalid"
            >
              {t('trips.datesInvalid')}
            </Text>
          ) : null}
          {error ? (
            <Notice tone="error" testID="trip-details-error">
              {error}
            </Notice>
          ) : null}
          <Button
            label={t('tripEditor.save')}
            onPress={() => onSave(patch)}
            disabled={!canSave}
            busy={busy}
            testID="trip-details-save"
          />
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={onClose}
            testID="trip-details-cancel"
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
