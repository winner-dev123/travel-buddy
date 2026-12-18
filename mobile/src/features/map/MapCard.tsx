import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { scrims } from '@/theme/tokens';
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
  /** The place's first photo and how many there are; tapping it opens them all. */
  photo?: {
    uri: string;
    count: number;
    onPress: () => void;
  } | null;
  testID: string;
}

/**
 * The card over a map for the selected pin: what it is, and a way to open it. It sits at the
 * bottom of the map, so maps keep `bottomInset` free for it.
 */
export function MapCard({ overline, title, detail, onOpen, onClose, photo, testID }: MapCardProps) {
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
      {photo ? (
        <Pressable
          onPress={photo.onPress}
          accessibilityRole="imagebutton"
          accessibilityLabel={t('map.openPhotos', { count: photo.count, name: title })}
          testID={`${testID}-photos`}
        >
          <Image
            source={{ uri: photo.uri }}
            style={[styles.thumb, { borderRadius: theme.radii.md }]}
            accessible={false}
            testID={`${testID}-photo`}
          />
          {photo.count > 1 ? (
            <View style={styles.count}>
              <Ionicons name="images-outline" size={11} color={scrims.onPhoto} />
              <Text style={styles.countText}>{photo.count}</Text>
            </View>
          ) : null}
        </Pressable>
      ) : null}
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
  thumb: { width: 56, height: 56 },
  // On a photo, so fixed colours in both themes.
  count: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderRadius: 999,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: scrims.photoChip,
  },
  countText: { color: scrims.onPhoto, fontSize: 11, fontWeight: '600' },
});
