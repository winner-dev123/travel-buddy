import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, type ColorValue } from 'react-native';

import { useServerFlags } from '@/features/flags/serverFlags';
import { useMessagesBadge } from '@/features/messages/InboxWatch';
import { useAppTheme } from '@/theme/useAppTheme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];
type IconColor = ComponentProps<typeof Ionicons>['color'];

/** The tab bar forwards our string tint tokens; numeric (processed) colours never occur. */
function toIconColor(color: ColorValue): IconColor {
  return typeof color === 'number' ? undefined : (color ?? undefined);
}

/** The current tab shows the filled glyph, the others the outline: shape as well as colour. */
function tabIcon(active: IoniconName, idle: IoniconName) {
  function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
    return (
      <Ionicons
        name={focused ? active : idle}
        color={toIconColor(color)}
        size={24}
        accessible={false}
      />
    );
  }
  return TabIcon;
}

/**
 * Six labels share a 360dp bar (60dp each), and "Compagnons", "Reisepartner" or "Nachrichten" are
 * wider than that: the label shrinks a little to fit instead of ending in an ellipsis.
 */
function TabLabelText({ color, children }: { color: ColorValue; children: string }) {
  const theme = useAppTheme();
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.75}
      style={[styles.label, { color, fontFamily: theme.fonts.medium }]}
    >
      {children}
    </Text>
  );
}

/** The navigator calls `tabBarLabel` as a plain function, so the hook lives in a real component. */
function tabLabel({ color, children }: { color: ColorValue; children: string }) {
  return <TabLabelText color={color}>{children}</TabLabelText>;
}

/** Primary navigation (docs/03 §2): six tabs, everything else is contextual. The Itinerary tab
 * (ADR-0043) is hidden while its server flag is off. */
export default function TabsLayout() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  // Unread messages plus notifications waiting in the inbox (requests, invitations…).
  const unread = useMessagesBadge();
  const isOn = useServerFlags();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.tabBarActive,
        tabBarInactiveTintColor: theme.colors.tabBarInactive,
        tabBarStyle: {
          backgroundColor: theme.colors.tabBarBackground,
          borderTopColor: theme.colors.divider,
          borderTopWidth: StyleSheet.hairlineWidth,
          minHeight: theme.minTouchTarget + theme.spacing[5],
          paddingTop: theme.spacing[1],
        },
        // Six labels share a 360dp bar: no side padding, so "Companions" is not cut short.
        tabBarItemStyle: { paddingHorizontal: 0 },
        tabBarLabel: tabLabel,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('tabs.home'), tabBarIcon: tabIcon('home', 'home-outline') }}
      />
      <Tabs.Screen
        name="explore"
        options={{ title: t('tabs.explore'), tabBarIcon: tabIcon('compass', 'compass-outline') }}
      />
      <Tabs.Screen
        name="companions"
        options={{ title: t('tabs.companions'), tabBarIcon: tabIcon('people', 'people-outline') }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: t('tabs.messages'),
          tabBarIcon: tabIcon('chatbubble-ellipses', 'chatbubble-ellipses-outline'),
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.colors.danger,
            color: theme.colors.onDanger,
            fontFamily: theme.fonts.semibold,
            fontSize: 10,
          },
          tabBarAccessibilityLabel:
            unread > 0
              ? `${t('tabs.messages')}, ${t('messages.unread', { count: unread })}`
              : undefined,
        }}
      />
      <Tabs.Screen
        name="itinerary"
        options={{
          title: t('tabs.itinerary'),
          tabBarIcon: tabIcon('map', 'map-outline'),
          href: isOn('itineraries') ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          tabBarIcon: tabIcon('person', 'person-outline'),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 10, letterSpacing: -0.1, textAlign: 'center', paddingHorizontal: 2 },
});
