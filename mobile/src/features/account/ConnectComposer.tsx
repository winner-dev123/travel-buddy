import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { Button, TextField } from '@/components/Form';
import { useAppTheme } from '@/theme/useAppTheme';

import { CONNECTION_NOTE_MAX } from './api';

/**
 * SCR-135 Connection request: an optional short note the recipient sees with the request.
 */
export function ConnectComposer({
  name,
  onSend,
  onCancel,
  busy,
  testID,
}: {
  name: string;
  onSend: (note: string) => void;
  onCancel: () => void;
  busy: boolean;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const [note, setNote] = useState('');
  return (
    <View
      style={[
        styles.panel,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.lg,
          padding: theme.spacing[4],
          gap: theme.spacing[3],
        },
      ]}
      testID={testID}
    >
      <Text
        accessibilityRole="header"
        style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
      >
        {t('user.connectTitle', { name })}
      </Text>
      <TextField
        label={t('user.connectNote')}
        value={note}
        onChangeText={setNote}
        maxLength={CONNECTION_NOTE_MAX}
        multiline
        hint={t('user.connectNoteHint', { count: CONNECTION_NOTE_MAX - note.length })}
        testID={`${testID}-note`}
      />
      <View style={[styles.actions, { gap: theme.spacing[2] }]}>
        <View style={styles.fill}>
          <Button
            label={t('common.cancel')}
            variant="secondary"
            onPress={onCancel}
            disabled={busy}
            testID={`${testID}-cancel`}
          />
        </View>
        <View style={styles.fill}>
          <Button
            label={t('user.sendRequest')}
            icon="paper-plane-outline"
            onPress={() => onSend(note)}
            busy={busy}
            testID={`${testID}-send`}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row' },
  fill: { flex: 1 },
});
