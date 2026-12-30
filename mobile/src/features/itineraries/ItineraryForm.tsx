import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { Chip } from '@/components/Chip';
import { Button, Notice, TextField } from '@/components/Form';
import { useAppTheme } from '@/theme/useAppTheme';

import { ITINERARY_PRIVACY, TITLE_MAX, type ItineraryPrivacy } from './api';
import { datesInOrder } from './format';

export interface ItineraryFields {
  title: string;
  start_date: string | null;
  end_date: string | null;
  privacy: ItineraryPrivacy;
}

/**
 * An itinerary's name, optional first and last day, and who can see it (ITIN-004, ITIN-006).
 * Private by default; there is no public itinerary.
 */
export function ItineraryForm({
  initial,
  saveLabel,
  busy,
  error,
  onSave,
  onCancel,
  testID,
}: {
  initial?: ItineraryFields;
  saveLabel: string;
  busy?: boolean;
  error?: string | null;
  onSave: (fields: ItineraryFields) => void;
  onCancel?: () => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [start, setStart] = useState(initial?.start_date ?? '');
  const [end, setEnd] = useState(initial?.end_date ?? '');
  const [privacy, setPrivacy] = useState<ItineraryPrivacy>(initial?.privacy ?? 'private');
  const datesValid = datesInOrder(start, end);
  const canSave = title.trim().length > 0 && datesValid;

  return (
    <View style={{ gap: theme.spacing[3] }} testID={testID}>
      <TextField
        label={t('itinerary.form.title')}
        value={title}
        onChangeText={setTitle}
        maxLength={TITLE_MAX}
        placeholder={t('itinerary.form.titlePlaceholder')}
        testID={`${testID}-title`}
      />
      <TextField
        label={t('itinerary.form.start')}
        value={start}
        onChangeText={setStart}
        placeholder="2026-04-02"
        autoCapitalize="none"
        autoCorrect={false}
        testID={`${testID}-start`}
      />
      <TextField
        label={t('itinerary.form.end')}
        value={end}
        onChangeText={setEnd}
        placeholder="2026-04-06"
        autoCapitalize="none"
        autoCorrect={false}
        hint={t('itinerary.form.datesHint')}
        testID={`${testID}-end`}
      />
      {!datesValid ? (
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          testID={`${testID}-dates-invalid`}
        >
          {t('itinerary.form.datesInvalid')}
        </Text>
      ) : null}
      <Text style={[theme.typography.label, { color: theme.colors.textSecondary }]}>
        {t('itinerary.privacy.label')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing[2] }}>
        {ITINERARY_PRIVACY.map((value) => (
          <Chip
            key={value}
            label={t(`itinerary.privacy.${value}`)}
            selected={privacy === value}
            accessibilityRole="radio"
            onPress={() => setPrivacy(value)}
            testID={`${testID}-privacy-${value}`}
          />
        ))}
      </View>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {t(`itinerary.privacy.${privacy}Hint`)}
      </Text>
      {error ? (
        <Notice tone="error" testID={`${testID}-error`}>
          {error}
        </Notice>
      ) : null}
      <Button
        label={saveLabel}
        onPress={() =>
          onSave({
            title: title.trim(),
            start_date: start.trim() || null,
            end_date: end.trim() || null,
            privacy,
          })
        }
        disabled={!canSave}
        busy={busy}
        testID={`${testID}-save`}
      />
      {onCancel ? (
        <Button
          label={t('common.cancel')}
          variant="secondary"
          onPress={onCancel}
          testID={`${testID}-cancel`}
        />
      ) : null}
    </View>
  );
}
