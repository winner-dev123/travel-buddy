import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getApiClient } from '@/api';
import { Button } from '@/components/Form';
import { MenuRow } from '@/components/MenuRow';
import { formatBytes, offlineKeys, packLabel } from '@/features/offline/OfflinePackages';
import {
  downloadedGuides,
  downloadedTours,
  listDownloads,
  removeDownload,
  type DownloadedPackage,
} from '@/features/offline/store';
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

/** Downloads manager: what is stored for offline use, room to free, and the guides to open
 * without a connection (OFF-001, OFF-002). */
export default function DownloadsScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const downloads = useQuery({
    queryKey: [...offlineKeys.downloads, 'guides'],
    queryFn: downloadsWithGuides,
  });
  const remove = useMutation({
    mutationFn: (entry: DownloadedPackage) => removeDownload(getApiClient(), entry),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: offlineKeys.downloads }),
  });
  const entries = downloads.data ?? [];
  const total = entries.reduce((sum, entry) => sum + entry.total_bytes, 0);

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
        {entries.map((entry) => (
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
              </View>
              <Button
                label={t('offline.remove')}
                variant="secondary"
                onPress={() => remove.mutate(entry)}
                busy={remove.isPending && remove.variables?.package_id === entry.package_id}
                testID={`download-remove-${entry.package_id}`}
              />
            </View>
            {entry.guides.map((guide) => (
              <MenuRow
                key={guide.id}
                icon="book-outline"
                label={guide.title}
                onPress={() => router.push({ pathname: '/guides/[id]', params: { id: guide.id } })}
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
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  entry: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
});
