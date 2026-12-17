import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getApiClient } from '@/api';
import { accountKeys, unreadCount } from '@/features/account/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** The gold bell in a screen header: opens notifications and shows the unread count. */
export function NotificationBell({ testID }: { testID: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const unread = useQuery({
    queryKey: accountKeys.unread,
    queryFn: () => unreadCount(getApiClient()),
  });
  return (
    <Pressable
      onPress={() => router.push('/notifications')}
      accessibilityRole="button"
      accessibilityLabel={
        unread.data
          ? t('notifications.unreadA11y', { count: unread.data })
          : t('notifications.title')
      }
      hitSlop={8}
      style={styles.button}
      testID={testID}
    >
      <Ionicons name="notifications-outline" size={24} color={theme.colors.primary} />
      {unread.data ? (
        <View style={[styles.badge, { backgroundColor: theme.colors.primary }]}>
          <Text
            style={[theme.typography.caption, { color: theme.colors.onPrimary }]}
            testID={`${testID}-unread`}
          >
            {unread.data > 99 ? '99+' : unread.data}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 2,
    right: 2,
    borderRadius: 999,
    minWidth: 18,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
});
