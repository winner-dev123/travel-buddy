import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { Button } from '@/components/Form';
import { useAppTheme } from '@/theme/useAppTheme';

/**
 * Without Premium the travel itinerary is locked, never deleted (ITIN-001): say so, and offer
 * Premium, which brings everything back as it was.
 */
export function ItineraryLocked({ testID = 'itinerary-locked' }: { testID?: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  return (
    <View
      style={{
        gap: theme.spacing[3],
        padding: theme.spacing[4],
        borderRadius: theme.radii.lg,
        borderWidth: 1,
        borderColor: theme.colors.borderAccent,
        backgroundColor: theme.colors.surface,
      }}
      testID={testID}
    >
      <Ionicons name="lock-closed-outline" size={28} color={theme.colors.primary} />
      <Text
        accessibilityRole="header"
        style={[theme.typography.title2, { color: theme.colors.textPrimary }]}
      >
        {t('itinerary.locked.title')}
      </Text>
      <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
        {t('itinerary.locked.body')}
      </Text>
      <Button
        label={t('itinerary.locked.cta')}
        icon="sparkles-outline"
        onPress={() => router.push({ pathname: '/paywall', params: { reason: 'itinerary' } })}
        testID={`${testID}-premium`}
      />
    </View>
  );
}
