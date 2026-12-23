import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

import { BrandScript } from './BrandScript';

// The Travel Buddy logo, the same artwork as the launcher icon: a pink-to-orange map pin with a
// heart and a paper plane. The heart is see-through, so one file suits both themes.
const EMBLEM = require('../../assets/brand/logo.png') as number;

/**
 * The full brand lockup: the logo, the owner's hand-lettered "Travel buddy" and a thin ornament
 * rule. For the welcome and sign-in screens; inner screens use `Wordmark`.
 */
export function BrandLockup({ size = 112 }: { size?: number }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={[styles.wrap, { gap: theme.spacing[3] }]} testID="brand-lockup">
      <Image
        source={EMBLEM}
        style={{ width: size, height: size }}
        resizeMode="contain"
        accessible={false}
      />
      <View accessible accessibilityRole="header" accessibilityLabel={t('common.appName')}>
        <BrandScript height={60} />
      </View>
      <View style={styles.ornament} accessible={false}>
        <View style={[styles.line, { backgroundColor: theme.colors.borderAccent }]} />
        <Text style={[styles.star, { color: theme.colors.primary }]}>✦</Text>
        <View style={[styles.line, { backgroundColor: theme.colors.borderAccent }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  ornament: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { width: 64, height: StyleSheet.hairlineWidth * 2 },
  star: { fontSize: 12, lineHeight: 14 },
});
