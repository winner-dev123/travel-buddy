import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { exploreKeys, getDestination, listGuides } from '@/features/explore/api';
import { GuideRow } from '@/features/explore/GuideRow';
import { FeatureUnavailable, isFeatureDisabled } from '@/features/flags/serverFlags';
import { useAppTheme } from '@/theme/useAppTheme';

/** SCR-044 Guides: every guide for a destination; each opens in the guide reader. */
export default function DestinationGuidesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();

  const destination = useQuery({
    queryKey: exploreKeys.destination(id),
    queryFn: () => getDestination(getApiClient(), id),
  });
  const guides = useQuery({
    queryKey: ['guides', 'destination', id],
    queryFn: () => listGuides(getApiClient(), id),
  });
  const place = destination.data?.name;

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: place ? t('destinationPage.guidesFor', { place }) : t('guides.title'),
        }}
      />
      <FlatList
        data={guides.data ?? []}
        keyExtractor={(guide) => guide.id}
        renderItem={({ item }) => (
          <GuideRow
            guide={item}
            onOpen={() => router.push({ pathname: '/guides/[id]', params: { id: item.id } })}
            testID={`guides-list-${item.id}`}
          />
        )}
        contentContainerStyle={{ padding: theme.spacing[4] }}
        ListHeaderComponent={
          place ? (
            <View style={{ paddingBottom: theme.spacing[2] }}>
              <Text
                accessibilityRole="header"
                style={[theme.typography.title1, { color: theme.colors.textPrimary }]}
              >
                {t('destinationPage.guidesFor', { place })}
              </Text>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          guides.isPending ? (
            <ActivityIndicator color={theme.colors.primary} testID="guides-list-loading" />
          ) : isFeatureDisabled(guides.error) ? (
            <FeatureUnavailable testID="guides-list-unavailable" />
          ) : guides.isError ? (
            <View style={{ gap: theme.spacing[3] }}>
              <Notice tone="error" testID="guides-list-error">
                {t('destinationPage.guidesFailed')}
              </Notice>
              <Button
                label={t('common.retry')}
                variant="secondary"
                onPress={() => void guides.refetch()}
                testID="guides-list-retry"
              />
            </View>
          ) : (
            <Text
              style={[theme.typography.body, { color: theme.colors.textSecondary }]}
              testID="guides-list-empty"
            >
              {t('destinationPage.noGuides')}
            </Text>
          )
        }
        testID="guides-list"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
