import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

/**
 * The brand lockup from the design package: a gold compass, then the app name in the serif with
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
  return (
    <View
      style={styles.row}
      accessible
      accessibilityRole="header"
      accessibilityLabel={label ?? name}
      testID="wordmark"
    >
      <Ionicons name="compass-outline" size={size + 2} color={theme.colors.primary} />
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
});
