import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

// The gold compass rose over a globe, from the design package's splash screen.
const EMBLEM = require('../../assets/brand/compass-emblem.png') as number;

/**
 * The full brand lockup (design package splash): compass emblem, the app name in gold serif and
 * a thin ornament rule. For the welcome and sign-in screens; inner screens use `Wordmark`.
 */
export function BrandLockup({ size = 112 }: { size?: number }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <View style={[styles.wrap, { gap: theme.spacing[3] }]} testID="brand-lockup">
      <Image
        source={EMBLEM}
        style={{ width: size, height: size * (480 / 464) }}
        resizeMode="contain"
        accessible={false}
      />
      <Text
        style={[theme.typography.display, styles.name, { color: theme.colors.primary }]}
        accessibilityRole="header"
      >
        {t('common.appName')}
      </Text>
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
  name: { textAlign: 'center' },
  ornament: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { width: 64, height: StyleSheet.hairlineWidth * 2 },
  star: { fontSize: 12, lineHeight: 14 },
});
