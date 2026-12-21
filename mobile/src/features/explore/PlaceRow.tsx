import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { placeIcon } from '@/features/map/placeIcons';
import { useAppTheme } from '@/theme/useAppTheme';

import type { PlaceSummary } from './api';

type IconName = keyof typeof Ionicons.glyphMap;

/** One place in a list: its category icon, name and category, and a chevron that says it opens.
 * `action` swaps the chevron for another glyph when tapping does something else (pick, add). */
export function PlaceRow({
  place,
  onOpen,
  action,
  testID,
}: {
  place: PlaceSummary;
  onOpen: () => void;
  action?: IconName;
  testID?: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole={action ? 'button' : 'link'}
      accessibilityLabel={`${place.name}, ${t(`explore.categories.${place.category}`)}`}
      style={({ pressed }) => [
        styles.row,
        { borderColor: theme.colors.divider, opacity: pressed ? 0.7 : 1 },
      ]}
      testID={testID ?? `place-${place.id}`}
    >
      <View style={[styles.icon, { backgroundColor: theme.colors.primaryMuted }]}>
        <Ionicons
          name={placeIcon(place.category) as IconName}
          size={18}
          color={theme.colors.primary}
        />
      </View>
      <View style={styles.fill}>
        <Text
          style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}
          numberOfLines={1}
        >
          {place.name}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {t(`explore.categories.${place.category}`)}
        </Text>
      </View>
      <Ionicons
        name={action ?? 'chevron-forward'}
        size={action ? 22 : 18}
        color={action ? theme.colors.primary : theme.colors.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: { flex: 1 },
});
