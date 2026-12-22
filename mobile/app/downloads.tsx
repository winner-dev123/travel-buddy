import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import { MenuRow } from '@/components/MenuRow';
import {
  DownloadProgressBar,
  formatBytes,
  MapPackCredit,
  offlineKeys,
  packLabel,
  usePackageDownload,
} from '@/features/offline/OfflinePackages';
import {
  downloadedGuides,
  downloadedTours,
  listDownloads,
  listPackages,
  removeDownload,
  type DownloadedPackage,
  type OfflinePackageSummary,
} from '@/features/offline/store';
import { useIsOnline } from '@/offline/connectivity';
import { useAppTheme } from '@/theme/useAppTheme';

/** Each download with the guides it holds (read from the device, so this works offline). */
async function downloadsWithGuides() {
  return Promise.all(
    (await listDownloads()).map(async (entry) => ({
      ...entry,
      guides: await downloadedGuides(entry.package_id),
      tours: entry.kind === 'audio_tour' ? await downloadedTours(entry.package_id) : [],
    })),
  );
}

/** The newer published version of a download, if the server has one. */
function newerVersion(
  entry: DownloadedPackage,
  packages: readonly OfflinePackageSummary[],
): OfflinePackageSummary | undefined {
  return packages.find(
    (pkg) =>
      pkg.destination_id === entry.destination_id &&
      pkg.locale === entry.locale &&
      pkg.kind === entry.kind &&
      pkg.version > entry.version,
  );
}

/** Downloads manager: what is stored for offline use, room to free, updates to newer versions,
 * and the guides to open without a connection (OFF-001, OFF-002). */
export default function DownloadsScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const online = useIsOnline();
  const downloads = useQuery({
    queryKey: [...offlineKeys.downloads, 'guides'],
    queryFn: downloadsWithGuides,
  });
  const remove = useMutation({
    mutationFn: (entry: DownloadedPackage) => removeDownload(getApiClient(), entry),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: offlineKeys.downloads }),
  });
  const { download, progressOf } = usePackageDownload();
  const entries = downloads.data ?? [];
  const total = entries.reduce((sum, entry) => sum + entry.total_bytes, 0);
  // What the server publishes now for each downloaded destination (only asked while online).
  const destinationIds = [...new Set(entries.map((entry) => entry.destination_id))];
  const published = useQueries({
    queries: destinationIds.map((destinationId) => ({
      queryKey: offlineKeys.packages(destinationId),
      queryFn: () => listPackages(getApiClient(), destinationId),
      enabled: online,
    })),
  });
  const latest = published.flatMap((result) => result.data ?? []);

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      <Stack.Screen options={{ headerShown: true, title: t('offline.downloads') }} />
      <ScrollView contentContainerStyle={{ padding: theme.spacing[4], gap: theme.spacing[3] }}>
        {downloads.isSuccess && entries.length === 0 ? (
          <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>
            {t('offline.empty')}
          </Text>
        ) : null}
        {entries.length > 0 ? (
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {t('offline.used', { size: formatBytes(total) })}
          </Text>
        ) : null}
        {download.isError ? <Notice tone="error">{t('offline.failed')}</Notice> : null}
        {entries.map((entry) => {
          const newer = newerVersion(entry, latest);
          const progress = newer ? progressOf(newer.id) : null;
          return (
            <View
              key={entry.package_id}
              style={[styles.entry, { borderColor: theme.colors.divider }]}
            >
              <View style={styles.row} testID={`download-${entry.package_id}`}>
                <View style={styles.fill}>
                  <Text style={[theme.typography.bodyStrong, { color: theme.colors.textPrimary }]}>
                    {entry.destination_name}
                  </Text>
                  <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                    {t(packLabel(entry.kind), {
                      locale: entry.locale,
                      size: formatBytes(entry.total_bytes),
                    })}
                  </Text>
                  {entry.kind === 'map_region' ? (
                    <MapPackCredit testID={`download-map-credit-${entry.package_id}`} />
                  ) : null}
                  {newer ? (
                    <Text
                      style={[theme.typography.label, { color: theme.colors.primary }]}
                      testID={`download-update-available-${entry.package_id}`}
                    >
                      {t('offline.updateAvailable')}
                    </Text>
                  ) : null}
                </View>
                {newer && newer.entitled ? (
                  <Button
                    label={t('offline.update')}
                    onPress={() =>
                      download.mutate({ pkg: newer, destinationName: entry.destination_name })
                    }
                    disabled={download.isPending}
                    busy={progress !== null}
                    testID={`download-update-${entry.package_id}`}
                  />
                ) : null}
                <Button
                  label={t('offline.remove')}
                  variant="secondary"
                  onPress={() => remove.mutate(entry)}
                  disabled={progress !== null}
                  busy={remove.isPending && remove.variables?.package_id === entry.package_id}
                  testID={`download-remove-${entry.package_id}`}
                />
              </View>
              {progress ? (
                <DownloadProgressBar
                  progress={progress}
                  testID={`download-progress-${entry.package_id}`}
                />
              ) : null}
              {entry.guides.map((guide) => (
                <MenuRow
                  key={guide.id}
                  icon="book-outline"
                  label={guide.title}
                  onPress={() =>
                    router.push({ pathname: '/guides/[id]', params: { id: guide.id } })
                  }
                  testID={`download-guide-${guide.id}`}
                />
              ))}
              {entry.tours.map((tour) => (
                <MenuRow
                  key={tour.id}
                  icon="headset-outline"
                  label={tour.title}
                  onPress={() => router.push({ pathname: '/tours/[id]', params: { id: tour.id } })}
                  testID={`download-tour-${tour.id}`}
                />
              ))}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  entry: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
});
