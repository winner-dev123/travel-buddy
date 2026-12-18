import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/useAppTheme';

export interface UnderlineTab<T extends string> {
  value: T;
  label: string;
  testID?: string;
}

/**
 * A row of section tabs in small capitals; the current one is gold with a gold underline
 * (design package, Home). Tabs share the width over a hairline, each at least as wide as its label;
 * a row too long for the screen (some languages) shrinks the labels a little instead of cutting them.
 */
export function UnderlineTabs<T extends string>({
  tabs,
  selected,
  onSelect,
  testID,
}: {
  tabs: readonly UnderlineTab<T>[];
  selected: T;
  onSelect: (value: T) => void;
  testID?: string;
}) {
  const theme = useAppTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.row, { borderBottomColor: theme.colors.divider }]}
      testID={testID}
    >
      {tabs.map((tab) => {
        const on = tab.value === selected;
        return (
          <Pressable
            key={tab.value}
            onPress={() => onSelect(tab.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={tab.label}
            style={[styles.tab, { minHeight: theme.minTouchTarget }]}
            testID={tab.testID}
          >
            <Text
              style={[
                theme.typography.label,
                styles.label,
                { color: on ? theme.colors.primary : theme.colors.textSecondary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {tab.label}
            </Text>
            <View
              style={[
                styles.underline,
                { backgroundColor: on ? theme.colors.primary : 'transparent' },
              ]}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 'auto',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  label: { textTransform: 'uppercase', letterSpacing: 1.4 },
  underline: { alignSelf: 'stretch', height: 2, marginHorizontal: 12, borderRadius: 1 },
});
