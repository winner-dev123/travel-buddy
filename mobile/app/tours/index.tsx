import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ApiNetworkError, getApiClient } from '@/api';
import { Notice } from '@/components/Form';
import { offlineKeys } from '@/features/offline/OfflinePackages';
import { downloadedTours, listDownloads } from '@/features/offline/store';
import { Badge } from '@/features/tours/Badge';
import { duration, listAudioTours, tourKeys, type AudioTourSummary } from '@/features/tours/api';
import { useAppTheme } from '@/theme/useAppTheme';

/** Downloaded audio tours of a destination: their ids (to badge them) and titles (offline list). */
async function downloadedForDestination(destinationId: string) {
  const tours: { id: string; title: string }[] = [];
  for (const entry of await listDownloads()) {
    if (entry.kind === 'audio_tour' && entry.destination_id === destinationId) {
      tours.push(...(await downloadedTours(entry.package_id)));
    }
  }
  return tours;
}

/** Audio tours of a destination (GUIDE-005), opened from Explore next to its guides. */
export default function ToursScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const { destinationId = '', name } = useLocalSearchParams<{
    destinationId?: string;
    name?: string;
  }>();
  const tours = useQuery({
    queryKey: tourKeys.list(destinationId),
    queryFn: () => listAudioTours(getApiClient(), destinationId),
    enabled: destinationId !== '',
  });
  const downloaded = useQuery({
    queryKey: [...offlineKeys.downloads, 'tours', destinationId],
    queryFn: () => downloadedForDestination(destinationId),
    enabled: destinationId !== '',
  });
  const offlineIds = new Set((downloaded.data ?? []).map((tour) => tour.id));
  // Without a connection, the tours downloaded for this destination still open (OFF-002).
  const offline = tours.error instanceof ApiNetworkError;
  const open = (id: string) => router.push({ pathname: '/tours/[id]', params: { id } });

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('tours.title') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {name ? (
          <Text style={[theme.typography.overline, { color: theme.colors.primary }]}>
            {t('tours.inPlace', { place: name }).toUpperCase()}
          </Text>
        ) : null}
        {tours.isSuccess && tours.data.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('tours.empty')}
          </Text>
        ) : null}
        {tours.isError && !offline ? <Notice tone="error">{t('tours.loadFailed')}</Notice> : null}
        {offline ? <Notice tone="info">{t('tours.offlineList')}</Notice> : null}
        {(tours.data ?? []).map((tour) => (
          <TourRow
            key={tour.id}
            tour={tour}
            downloaded={offlineIds.has(tour.id)}
            onPress={() => open(tour.id)}
          />
        ))}
        {offline
          ? (downloaded.data ?? []).map((tour) => (
              <Pressable
                key={tour.id}
                onPress={() => open(tour.id)}
                accessibilityRole="link"
                accessibilityLabel={`${tour.title}, ${t('tours.downloaded')}`}
                style={[styles.row, { borderColor: theme.colors.divider }]}
                testID={`tour-${tour.id}`}
              >
                <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                  {tour.title}
                </Text>
                <Badge icon="cloud-done-outline" label={t('tours.downloaded')} />
              </Pressable>
            ))
          : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function TourRow({
  tour,
  downloaded,
  onPress,
}: {
  tour: AudioTourSummary;
  downloaded: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const meta = [t('tours.stops', { count: tour.stop_count }), duration(tour.total_duration_s)].join(
    ' · ',
  );
  const premium = tour.tier !== 'free';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={[
        tour.title,
        meta,
        premium ? t('tours.premium') : null,
        downloaded ? t('tours.downloaded') : null,
      ]
        .filter(Boolean)
        .join(', ')}
      style={[styles.row, { borderColor: theme.colors.divider, gap: theme.spacing[1] }]}
      testID={`tour-${tour.id}`}
    >
      <View style={styles.line}>
        <Ionicons name="headset-outline" size={16} color={theme.colors.primary} />
        <Text
          style={[theme.typography.bodyStrong, styles.shrink, { color: theme.colors.textPrimary }]}
        >
          {tour.title}
        </Text>
      </View>
      <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
        {tour.description}
      </Text>
      <View style={styles.line}>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {meta}
        </Text>
        {premium ? (
          <Badge
            icon="diamond-outline"
            label={tour.entitled ? t('tours.premium') : t('tours.premiumLocked')}
          />
        ) : null}
        {downloaded ? <Badge icon="cloud-done-outline" label={t('tours.downloaded')} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
});
