import Ionicons from '@expo/vector-icons/Ionicons';
import { Children, type ComponentProps, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

export interface MenuRowProps {
  label: string;
  onPress: () => void;
  icon: ComponentProps<typeof Ionicons>['name'];
  detail?: string;
  /** A second, quieter line under the label. */
  description?: string;
  destructive?: boolean;
  testID?: string;
}

/** A tappable settings row: gold line icon, label (and description), optional badge, chevron. */
export function MenuRow({
  label,
  onPress,
  icon,
  detail,
  description,
  destructive,
  testID,
}: MenuRowProps) {
  const theme = useAppTheme();
  const color = destructive ? theme.colors.danger : theme.colors.textPrimary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[label, detail, description].filter(Boolean).join(', ')}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: theme.minTouchTarget + 12,
          paddingHorizontal: theme.spacing[4],
          backgroundColor: pressed ? theme.colors.surfaceRaised : 'transparent',
        },
      ]}
      testID={testID}
    >
      <View style={styles.well}>
        <Ionicons
          name={icon}
          size={22}
          color={destructive ? theme.colors.danger : theme.colors.primary}
          accessible={false}
        />
      </View>
      <View style={styles.label}>
        <Text style={[theme.typography.body, { fontFamily: theme.fonts.medium, color }]}>
          {label}
        </Text>
        {description ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {description}
          </Text>
        ) : null}
      </View>
      {detail ? (
        <View style={[styles.badge, { backgroundColor: theme.colors.primary }]}>
          <Text style={[theme.typography.caption, { color: theme.colors.onPrimary }]}>
            {detail}
          </Text>
        </View>
      ) : null}
      <Ionicons
        name="chevron-forward"
        size={16}
        color={theme.colors.textSecondary}
        accessible={false}
      />
    </Pressable>
  );
}

/** A rounded card that groups related menu rows, with hairlines between them. */
/** Rows in one bordered card under an overline title; with `icon`, the title is gold and
 * led by that icon (Privacy centre). */
export function MenuGroup({
  title,
  icon,
  children,
}: {
  title?: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  children: ReactNode;
}) {
  const theme = useAppTheme();
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <View style={{ gap: theme.spacing[2] }}>
      {title ? (
        <View style={[styles.groupHead, { paddingHorizontal: theme.spacing[1] }]}>
          {icon ? (
            <Ionicons name={icon} size={16} color={theme.colors.primary} accessible={false} />
          ) : null}
          <Text
            accessibilityRole="header"
            style={[
              theme.typography.overline,
              styles.groupTitle,
              { color: icon ? theme.colors.primary : theme.colors.textSecondary },
            ]}
          >
            {title}
          </Text>
        </View>
      ) : null}
      <View
        style={[
          styles.group,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.borderAccent,
            borderRadius: theme.radii.lg,
          },
        ]}
      >
        {rows.map((row, index) => (
          <View
            key={index}
            style={
              index > 0
                ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.divider }
                : null
            }
          >
            {row}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  well: { width: 30, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, gap: 2 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  group: { borderWidth: 1, overflow: 'hidden' },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  groupTitle: { textTransform: 'uppercase' },
});
