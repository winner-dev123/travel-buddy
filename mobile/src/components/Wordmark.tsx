import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, View } from 'react-native';

import { BrandScript } from './BrandScript';

// The Travel Buddy logo, the same artwork as the launcher icon: a pink-to-orange map pin with a
// heart and a paper plane. The heart is see-through, so one file suits both themes.
const EMBLEM = require('../../assets/brand/logo.png') as number;

/**
 * The brand lockup: the logo, then the owner's hand-lettered "Travel buddy". `label` is what
 * screen readers announce instead, e.g. the screen's own title, since the logo itself says
 * nothing about where the user is.
 */
export function Wordmark({ size = 26, label }: { size?: number; label?: string }) {
  const { t } = useTranslation();
  const name = t('common.appName');
  const badge = size + 10;
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="header"
      accessibilityLabel={label ?? name}
      testID="wordmark"
    >
      <View style={[styles.badge, { width: badge, height: badge }]}>
        <Image
          source={EMBLEM}
          style={{ width: badge, height: badge }}
          resizeMode="contain"
          accessible={false}
          testID="wordmark-emblem"
        />
      </View>
      {/* The lettering's swash reaches below the words: a little taller than the old serif. */}
      <BrandScript height={Math.round(size * 1.5)} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  badge: { alignItems: 'center', justifyContent: 'center' },
});
