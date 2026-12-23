import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';

/**
 * The light theme's fade for text on a photo (drawn by BrightVeil): clear BRIGHT_VEIL_LEAD above
 * the name, then the card's surface colour behind the text, so the photo above stays bright. The
 * dark theme keeps its dark scrims; nothing here darkens a photo.
 *
 * Behind the text the surface is at least 84% opaque even over the darkest photo, which keeps
 * textPrimary and textSecondary above WCAG AA (contrast.test.ts).
 */
export const BRIGHT_VEIL_LEAD = 44;

export function brightVeil(surface: string): readonly [string, string, string] {
  const hex = surface.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const at = (alpha: number) => `rgba(${r},${g},${b},${alpha})`;
  return [at(0), at(0.84), at(0.94)];
}

/**
 * The light theme's backing for text on a photo: a fade of exactly BRIGHT_VEIL_LEAD above the
 * text, then the card's surface behind it. Sized to its own content, so larger fonts never pull
 * the fade further up the photo.
 */
export function BrightVeil({
  surface,
  style,
  testID,
  children,
}: {
  surface: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  children: ReactNode;
}) {
  const [clear, under, foot] = brightVeil(surface);
  return (
    <View style={[style, styles.lead]} testID={testID}>
      <LinearGradient colors={[clear, under]} style={styles.fade} pointerEvents="none" />
      <LinearGradient colors={[under, foot]} style={styles.body} pointerEvents="none" />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  lead: { paddingTop: BRIGHT_VEIL_LEAD },
  fade: { position: 'absolute', top: 0, left: 0, right: 0, height: BRIGHT_VEIL_LEAD },
  body: { position: 'absolute', top: BRIGHT_VEIL_LEAD, left: 0, right: 0, bottom: 0 },
});
