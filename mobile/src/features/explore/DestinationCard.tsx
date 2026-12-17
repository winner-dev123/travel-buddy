import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { DestinationSummary } from '@/features/feed/types';
import { useAppTheme } from '@/theme/useAppTheme';

const EMBLEM = require('../../../assets/brand/compass-emblem.png') as number;

/**
 * A featured destination on Explore (design package "Popular destinations"): the name large in
 * the serif, the country under it, on a dark card with a faint compass. Destinations carry no
 * photo of their own (covers are editorial, DEST-007), so the card never pretends to have one.
 */
export function DestinationCard({
  destination,
  onPress,
  testID,
}: {
  destination: DestinationSummary;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useAppTheme();
  const where = [destination.region_name, destination.country_name].filter(Boolean).join(', ');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={where ? `${destination.name}, ${where}` : destination.name}
      style={({ pressed }) => [
        styles.card,
        {
          borderColor: theme.colors.borderAccent,
          borderRadius: theme.radii.lg,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
      testID={testID}
    >
      <LinearGradient
        colors={[theme.colors.surfaceRaised, theme.colors.background]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Image source={EMBLEM} style={styles.watermark} resizeMode="contain" accessible={false} />
      <View style={styles.text}>
        <Text
          style={[theme.typography.title1, { color: theme.colors.textPrimary }]}
          numberOfLines={1}
        >
          {destination.name}
        </Text>
        {where ? (
          <Text
            style={[theme.typography.body, { color: theme.colors.textSecondary }]}
            numberOfLines={1}
          >
            {where}
          </Text>
        ) : null}
      </View>
      <View
        style={[
          styles.go,
          { borderColor: theme.colors.borderAccent, backgroundColor: theme.colors.background },
        ]}
      >
        <Ionicons name="arrow-forward" size={18} color={theme.colors.primary} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 112,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    gap: 12,
  },
  watermark: { position: 'absolute', right: -28, top: -22, width: 150, height: 155, opacity: 0.16 },
  text: { flex: 1, gap: 2 },
  go: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
