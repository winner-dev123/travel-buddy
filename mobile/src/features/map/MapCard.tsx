import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

export interface MapCardProps {
  /** Above the title: a category, or "Day 1 · Stop 2 · 09:30". */
  overline: string;
  title: string;
  /** Below the title (a place's name under an itinerary item). */
  detail?: string | null;
  /** Opens the place; the card has no button without it. */
  onOpen?: () => void;
  onClose: () => void;
  testID: string;
}

/**
 * The card over a map for the selected pin: what it is, and a way to open it. It sits at the
 * bottom of the map, so maps keep `bottomInset` free for it.
 */
export function MapCard({ overline, title, detail, onOpen, onClose, testID }: MapCardProps) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.lg,
          margin: theme.spacing[3],
          padding: theme.spacing[3],
        },
      ]}
      testID={testID}
    >
      <View style={styles.text}>
        <Text
          numberOfLines={1}
          style={[theme.typography.overline, styles.upper, { color: theme.colors.primary }]}
        >
          {overline}
        </Text>
        <Text
          numberOfLines={1}
          style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
        >
          {title}
        </Text>
        {detail ? (
          <Text
            numberOfLines={1}
            style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
          >
            {detail}
          </Text>
        ) : null}
      </View>
      {onOpen ? (
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={t('map.openPlace', { name: detail ?? title })}
          style={[styles.open, { backgroundColor: theme.colors.primary }]}
          testID={`${testID}-open`}
        >
          <Ionicons name="arrow-forward" size={18} color={theme.colors.onPrimary} />
        </Pressable>
      ) : null}
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t('map.close')}
        hitSlop={8}
        style={styles.close}
        testID={`${testID}-close`}
      >
        <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
      </Pressable>
    </View>
  );
}

/** Height kept free at the bottom of a map for the card. */
export const MAP_CARD_INSET = 104;

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
  },
  text: { flex: 1, gap: 2 },
  upper: { textTransform: 'uppercase' },
  open: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  close: { alignSelf: 'flex-start' },
});
