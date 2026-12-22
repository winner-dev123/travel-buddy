import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { ApiProblem, getApiClient } from '@/api';
import { Button, Notice } from '@/components/Form';
import type { DestinationSummary } from '@/features/feed/types';
import { useAppTheme } from '@/theme/useAppTheme';

import {
  downloadPackage,
  listDownloads,
  listPackages,
  outdatedDownload,
  removeDownload,
  type DownloadedPackage,
  type DownloadProgress,
  type OfflinePackageSummary,
} from './store';

export const offlineKeys = {
  downloads: ['offline', 'downloads'] as const,
  packages: (destinationId: string) => ['offline', 'packages', destinationId] as const,
};

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Downloading a package (first time or an update) with its progress, shared by Explore and the
 * Downloads screen. One download runs at a time.
 */
export function usePackageDownload() {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const download = useMutation({
    mutationFn: ({
      pkg,
      destinationName,
    }: {
      pkg: OfflinePackageSummary;
      destinationName: string;
    }) => downloadPackage(getApiClient(), pkg, destinationName, setProgress),
    onSettled: () => setProgress(null),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: offlineKeys.downloads }),
  });
  /** The progress of this package's download, while it runs. */
  const progressOf = (packageId: string) =>
    download.isPending && download.variables?.pkg.id === packageId ? progress : null;
  return { download, progressOf };
}

/** Bytes done, out of the total, as a thin gold bar with the numbers under it. */
export function DownloadProgressBar({
  progress,
  testID,
}: {
  progress: DownloadProgress;
  testID?: string;
}) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const percent = progress.total > 0 ? Math.round((progress.bytes / progress.total) * 100) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t('offline.progressA11y', { percent })}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{ gap: theme.spacing[1] }}
      testID={testID}
    >
      <View
        style={[
          styles.track,
          { backgroundColor: theme.colors.primaryMuted, borderRadius: theme.radii.pill },
        ]}
      >
        <View
          style={[
            styles.track,
            {
              width: `${percent}%`,
              backgroundColor: theme.colors.primary,
              borderRadius: theme.radii.pill,
            },
          ]}
        />
      </View>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {t('offline.progress', {
          done: formatBytes(progress.bytes),
          total: formatBytes(progress.total),
          percent,
        })}
      </Text>
    </View>
  );
}

/** The error a failed download shows. */
function downloadError(error: unknown, t: TFunction): string {
  if (error instanceof ApiProblem && error.code === 'quota_exceeded') return t('offline.quota');
  if (error instanceof ApiProblem && error.code === 'entitlement_required') {
    return t('offline.premium');
  }
  return t('offline.failed');
}

/** Guides, audio tours and the map come in separate packs (audio and maps are large). */
export function packLabel(
  kind: OfflinePackageSummary['kind'],
): 'offline.pack' | 'offline.tourPack' | 'offline.mapPack' {
  if (kind === 'map_region') return 'offline.mapPack';
  return kind === 'audio_tour' ? 'offline.tourPack' : 'offline.pack';
}

/** The credit a downloaded map carries (OpenStreetMap's ODbL, Protomaps' tiles). */
export function MapPackCredit({ testID }: { testID?: string }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  return (
    <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]} testID={testID}>
      {t('offline.mapAttribution')}
    </Text>
  );
}

/** Download a destination's packs for offline use, update or remove them (OFF-001, OFF-004). */
export function OfflinePackages({ destination }: { destination: DestinationSummary }) {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useAppTheme();
  const queryClient = useQueryClient();
  const packages = useQuery({
    queryKey: offlineKeys.packages(destination.id),
    queryFn: () => listPackages(getApiClient(), destination.id),
  });
  const downloads = useQuery({ queryKey: offlineKeys.downloads, queryFn: listDownloads });
  const { download, progressOf } = usePackageDownload();
  const remove = useMutation({
    mutationFn: (entry: DownloadedPackage) => removeDownload(getApiClient(), entry),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: offlineKeys.downloads }),
  });
  const error = download.isError ? downloadError(download.error, t) : null;

  if (!packages.data || packages.data.length === 0) {
    return null;
  }
  return (
    <View style={{ gap: theme.spacing[2] }} testID="offline-packages">
      <Text
        accessibilityRole="header"
        style={[theme.typography.title3, { color: theme.colors.textPrimary }]}
      >
        {t('offline.title')}
      </Text>
      {packages.data.map((pkg) => {
        const local = (downloads.data ?? []).find((entry) => entry.package_id === pkg.id);
        const current = local && local.version >= pkg.version ? local : undefined;
        const older = current ? undefined : outdatedDownload(pkg, downloads.data ?? []);
        const progress = progressOf(pkg.id);
        return (
          <View key={pkg.id} style={{ gap: theme.spacing[1] }}>
            <View style={styles.row}>
              <View style={styles.fill}>
                <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
                  {t(packLabel(pkg.kind), {
                    locale: pkg.locale,
                    size: formatBytes(pkg.total_bytes),
                  })}
                </Text>
                {pkg.kind === 'map_region' ? (
                  <MapPackCredit testID={`offline-map-credit-${pkg.id}`} />
                ) : null}
                {older ? (
                  <Text
                    style={[theme.typography.label, { color: theme.colors.primary }]}
                    testID={`offline-update-available-${pkg.id}`}
                  >
                    {t('offline.updateAvailable')}
                  </Text>
                ) : null}
              </View>
              {current ? (
                <Button
                  label={t('offline.remove')}
                  variant="secondary"
                  onPress={() => remove.mutate(current)}
                  busy={remove.isPending}
                  testID={`offline-remove-${pkg.id}`}
                />
              ) : older ? (
                <Button
                  label={t('offline.update')}
                  onPress={() => download.mutate({ pkg, destinationName: destination.name })}
                  disabled={!pkg.entitled || download.isPending}
                  busy={progress !== null}
                  testID={`offline-update-${pkg.id}`}
                />
              ) : (
                <Button
                  label={pkg.entitled ? t('offline.download') : t('offline.premium')}
                  onPress={() => download.mutate({ pkg, destinationName: destination.name })}
                  disabled={!pkg.entitled || download.isPending}
                  busy={download.isPending && download.variables?.pkg.id === pkg.id}
                  testID={`offline-download-${pkg.id}`}
                />
              )}
            </View>
            {progress ? (
              <DownloadProgressBar progress={progress} testID={`offline-progress-${pkg.id}`} />
            ) : null}
          </View>
        );
      })}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {download.error instanceof ApiProblem &&
      (download.error.code === 'entitlement_required' ||
        download.error.code === 'quota_exceeded') ? (
        <Button
          label={t('paywall.seePremium')}
          variant="secondary"
          icon="diamond-outline"
          onPress={() =>
            router.push({ pathname: '/paywall', params: { reason: 'offline.packages' } })
          }
          testID="offline-see-premium"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fill: { flex: 1 },
  track: { height: 4, overflow: 'hidden' },
});
