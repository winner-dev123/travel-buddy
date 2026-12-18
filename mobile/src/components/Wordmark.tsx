import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

// The gold compass emblem, the same artwork as the launcher icon (464 x 480). It sits on a black
// disc like the icon, so its pale highlights stay visible on the light theme too.
const EMBLEM = require('../../assets/brand/compass-emblem.png') as number;
const EMBLEM_RATIO = 464 / 480;
const BADGE_BLACK = '#000000';

/**
 * The brand lockup from the design package: the gold compass emblem, then the app name in the serif with
 * its last word in gold ("Travel Buddy"). `label` is what screen readers announce instead, e.g. the
 * screen's own title, since the logo itself says nothing about where the user is.
 */
export function Wordmark({ size = 26, label }: { size?: number; label?: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const name = t('common.appName');
  const split = name.lastIndexOf(' ');
  const first = split > 0 ? name.slice(0, split + 1) : name;
  const last = split > 0 ? name.slice(split + 1) : '';
  const badge = size + 10;
  const emblem = Math.round(badge * 0.84);
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="header"
      accessibilityLabel={label ?? name}
      testID="wordmark"
    >
      <View
        style={[
          styles.badge,
          { width: badge, height: badge, borderRadius: badge / 2, backgroundColor: BADGE_BLACK },
        ]}
      >
        <Image
          source={EMBLEM}
          style={{ width: Math.round(emblem * EMBLEM_RATIO), height: emblem }}
          resizeMode="contain"
          accessible={false}
          testID="wordmark-emblem"
        />
      </View>
      <Text
        style={{
          fontFamily: theme.fonts.serif,
          fontSize: size,
          lineHeight: Math.round(size * 1.25),
          color: theme.colors.textPrimary,
        }}
        numberOfLines={1}
      >
        {first}
        {last ? <Text style={{ color: theme.colors.primary }}>{last}</Text> : null}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  badge: { alignItems: 'center', justifyContent: 'center' },
});
