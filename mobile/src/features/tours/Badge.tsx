import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

/** A small gold pill: "Premium", "Downloaded" (the guide reader's premium badge). */
export function Badge({
  icon,
  label,
  testID,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  testID?: string;
}) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.badge,
        { borderColor: theme.colors.primary, backgroundColor: theme.colors.primaryMuted },
      ]}
      testID={testID}
    >
      <Ionicons name={icon} size={12} color={theme.colors.primary} />
      <Text style={[theme.typography.caption, { color: theme.colors.onPrimaryMuted }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
});
