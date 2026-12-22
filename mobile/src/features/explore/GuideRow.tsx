import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { GuideSummary } from '@/features/explore/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** One destination guide in a list; opens the guide reader (SCR-045). */
export function GuideRow({
  guide,
  onOpen,
  testID,
}: {
  guide: GuideSummary;
  onOpen: () => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const locked = !guide.entitled;
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="link"
      accessibilityLabel={locked ? `${guide.title}, ${t('guides.premium')}` : guide.title}
      style={({ pressed }) => [
        styles.row,
        { borderColor: theme.colors.divider, opacity: pressed ? 0.8 : 1 },
      ]}
      testID={testID}
    >
      <Ionicons
        name={locked ? 'lock-closed-outline' : 'book-outline'}
        size={20}
        color={theme.colors.primary}
      />
      <View style={styles.text}>
        <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
          {guide.title}
        </Text>
        <Text
          style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          numberOfLines={3}
        >
          {locked ? t('guides.premium') : guide.summary}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
  },
  text: { flex: 1, gap: 2 },
});
