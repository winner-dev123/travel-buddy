import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { ApiClient } from '@/api';
import { APP_VERSION, clientPlatform, getDeviceId } from '@/auth/session';

import { verifyManifest, type ManifestKey, type OfflineManifest } from './manifest';

/** Contract `OfflinePackageSummary`. */
export interface OfflinePackageSummary {
  id: string;
  destination_id: string;
  locale: string;
  kind: OfflineManifest['kind'];
  version: number;
  total_bytes: number;
  tier: 'free' | 'premium' | 'purchasable';
  entitled: boolean;
  license_expires_at: string | null;
}

interface OfflineLicense {
  id: string;
  package_id: string;
  manifest: OfflineManifest;
  download: { base_url: string; expires_at: string };
  quota: { limit: number; used: number };
}

/** One downloaded package, as recorded on this device. */
export interface DownloadedPackage {
  package_id: string;
  license_id: string;
  kind: OfflineManifest['kind'];
  destination_id: string;
  destination_name: string;
  locale: string;
  version: number;
  total_bytes: number;
  files: string[];
  license_expires_at: string | null;
  downloaded_at: string;
}

/** How far a download has got: bytes of verified files so far, out of the package's total. */
export interface DownloadProgress {
  bytes: number;
  total: number;
  files: number;
  fileCount: number;
}

export class OfflineIntegrityError extends Error {}

const root = () => new Directory(Paths.document, 'offline');
const indexFile = () => new File(root(), 'downloads.json');
const packageDir = (id: string) => new Directory(root(), id);

/** A file of a downloaded package (offline map regions read theirs in place, ADR-0041). */
export const packageFile = (packageId: string, name: string) =>
  new File(packageDir(packageId), name);

function expired(entry: { license_expires_at: string | null }, now = Date.now()): boolean {
  return entry.license_expires_at !== null && Date.parse(entry.license_expires_at) <= now;
}

/** Downloads on this device whose content license is still valid (OFF-005). */
export async function listDownloads(): Promise<DownloadedPackage[]> {
  const file = indexFile();
  if (!file.exists) {
    return [];
  }
  try {
    const entries = JSON.parse(await file.text()) as DownloadedPackage[];
    return entries.filter((entry) => !expired(entry));
  } catch {
    return [];
  }
}

async function saveIndex(entries: DownloadedPackage[]): Promise<void> {
  root().create({ intermediates: true, idempotent: true });
  await indexFile().write(JSON.stringify(entries));
}

export async function listPackages(
  client: ApiClient,
  destinationId: string,
): Promise<OfflinePackageSummary[]> {
  const result = await client.get<{ data: OfflinePackageSummary[] }>(
    `/v1/destinations/${destinationId}/offline-packages`,
  );
  return result.data ?? [];
}

/**
 * The download on this device that a newer published version of the package replaces: same
 * destination, language and kind, lower version (OFF-001 updates).
 */
export function outdatedDownload(
  pkg: OfflinePackageSummary,
  downloads: readonly DownloadedPackage[],
): DownloadedPackage | undefined {
  return downloads.find(
    (entry) =>
      entry.destination_id === pkg.destination_id &&
      entry.locale === pkg.locale &&
      entry.kind === pkg.kind &&
      entry.version < pkg.version,
  );
}

async function manifestKeys(client: ApiClient): Promise<ManifestKey[]> {
  const config = await client.get<{ offline_manifest_keys?: ManifestKey[] }>('/v1/client-config', {
    query: { platform: clientPlatform(), app_version: APP_VERSION },
  });
  return config.offline_manifest_keys ?? [];
}

async function fetchVerified(url: string, sha256: string): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) {
      const text = await response.text();
      const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
      if (digest === sha256) {
        return text;
      }
    }
  }
  throw new OfflineIntegrityError(`could not download ${url.split('/').pop()}`);
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Binary files (audio tour narration): checked byte for byte, one retry like JSON files. */
async function fetchVerifiedBytes(url: string, sha256: string): Promise<Uint8Array> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
      if (digest === sha256) {
        return bytes;
      }
    }
  }
  throw new OfflineIntegrityError(`could not download ${url.split('/').pop()}`);
}

/**
 * License the package to this device, verify the signed manifest, then download every file and
 * check its SHA-256 (a corrupted file is fetched once more before giving up; OFF-001). Progress
 * is reported after each verified file, in bytes of the manifest's sizes.
 */
export async function downloadPackage(
  client: ApiClient,
  pkg: OfflinePackageSummary,
  destinationName: string,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<DownloadedPackage> {
  const license = await client.post<OfflineLicense>(`/v1/offline-packages/${pkg.id}/licenses`, {
    body: { device_id: await getDeviceId() }, // licenses are per device (OFF-004)
  });
  if (!verifyManifest(license.manifest, await manifestKeys(client))) {
    throw new OfflineIntegrityError('the package manifest is not signed by Travel Buddy');
  }
  const target = packageDir(pkg.id);
  target.create({ intermediates: true, idempotent: true });
  const files = license.manifest.files;
  const total = files.reduce((sum, entry) => sum + entry.bytes, 0) || license.manifest.total_bytes;
  let bytes = 0;
  onProgress?.({ bytes, total, files: 0, fileCount: files.length });
  for (const [index, entry] of files.entries()) {
    const url = `${license.download.base_url}${entry.path}`;
    if (entry.content_type && !entry.content_type.startsWith('application/json')) {
      // Audio and other binary files are written as raw bytes, checked against the manifest.
      await new File(target, entry.path).write(await fetchVerifiedBytes(url, entry.sha256));
    } else {
      await new File(target, entry.path).write(await fetchVerified(url, entry.sha256));
    }
    bytes += entry.bytes;
    onProgress?.({
      bytes: Math.min(bytes, total),
      total,
      files: index + 1,
      fileCount: files.length,
    });
  }
  const downloaded: DownloadedPackage = {
    package_id: pkg.id,
    license_id: license.id,
    kind: pkg.kind,
    destination_id: pkg.destination_id,
    destination_name: destinationName,
    locale: pkg.locale,
    version: license.manifest.version,
    total_bytes: license.manifest.total_bytes,
    files: license.manifest.files.map((entry) => entry.path),
    license_expires_at: license.manifest.license_expires_at,
    downloaded_at: new Date().toISOString(),
  };
  // A newer version replaces the older copy (the server already released its license).
  const existing = await listDownloads();
  const replaced = existing.filter(
    (entry) =>
      entry.package_id !== pkg.id &&
      entry.destination_id === pkg.destination_id &&
      entry.locale === pkg.locale &&
      entry.kind === pkg.kind,
  );
  replaced.forEach((entry) => deletePackageFiles(entry.package_id));
  await saveIndex([
    ...existing.filter((entry) => !replaced.includes(entry) && entry.package_id !== pkg.id),
    downloaded,
  ]);
  return downloaded;
}

function deletePackageFiles(packageId: string): void {
  const dir = packageDir(packageId);
  if (dir.exists) {
    dir.delete();
  }
}

/** Remove a download and release its license (the release is retried by the next removal). */
export async function removeDownload(client: ApiClient, entry: DownloadedPackage): Promise<void> {
  deletePackageFiles(entry.package_id);
  await saveIndex((await listDownloads()).filter((item) => item.package_id !== entry.package_id));
  try {
    await client.delete(`/v1/offline-packages/${entry.package_id}/licenses/${entry.license_id}`);
  } catch {
    // Offline: the license stays counted until the next online removal or its expiry.
  }
}

/** The guides in a download, from its index: the Downloads screen opens them, offline too. */
export async function downloadedGuides(
  packageId: string,
): Promise<{ id: string; title: string }[]> {
  const index = new File(packageDir(packageId), 'index.json');
  if (!index.exists) {
    return [];
  }
  try {
    const contents = JSON.parse(await index.text()) as {
      guides?: { id: string; title?: string }[];
    };
    return (contents.guides ?? []).map((guide) => ({ id: guide.id, title: guide.title ?? '' }));
  } catch {
    return [];
  }
}

/** A downloaded guide, read from the device (OFF-002: works in airplane mode). */
export async function offlineGuide<T>(guideId: string): Promise<T | null> {
  for (const entry of await listDownloads()) {
    const index = new File(packageDir(entry.package_id), 'index.json');
    if (!index.exists) {
      continue;
    }
    const contents = JSON.parse(await index.text()) as { guides?: { id: string; file: string }[] };
    // Audio tour packs have no guides.
    const match = (contents.guides ?? []).find((guide) => guide.id === guideId);
    if (match) {
      const file = new File(packageDir(entry.package_id), match.file);
      return file.exists ? (JSON.parse(await file.text()) as T) : null;
    }
  }
  return null;
}

interface TourIndex {
  tours?: { id: string; title?: string; file: string }[];
}

async function tourIndex(packageId: string): Promise<TourIndex> {
  const index = new File(packageDir(packageId), 'index.json');
  if (!index.exists) {
    return {};
  }
  try {
    return JSON.parse(await index.text()) as TourIndex;
  } catch {
    return {};
  }
}

/** The audio tours in a download (audio tour packs), for the Downloads and tour list screens. */
export async function downloadedTours(packageId: string): Promise<{ id: string; title: string }[]> {
  return ((await tourIndex(packageId)).tours ?? []).map((tour) => ({
    id: tour.id,
    title: tour.title ?? '',
  }));
}

/**
 * A downloaded audio tour, read from the device (OFF-002): each stop gets `local_uri`, where its
 * narration file is on the device (null when that file is missing).
 */
export async function offlineTour<T extends { stops: { audio_file?: string }[] }>(
  tourId: string,
): Promise<
  (Omit<T, 'stops'> & { stops: (T['stops'][number] & { local_uri: string | null })[] }) | null
> {
  for (const entry of await listDownloads()) {
    if (entry.kind !== 'audio_tour') {
      continue;
    }
    const match = ((await tourIndex(entry.package_id)).tours ?? []).find(
      (tour) => tour.id === tourId,
    );
    if (!match) {
      continue;
    }
    const file = new File(packageDir(entry.package_id), match.file);
    if (!file.exists) {
      return null;
    }
    const tour = JSON.parse(await file.text()) as T;
    return {
      ...tour,
      stops: tour.stops.map((stop) => {
        const audio = stop.audio_file
          ? new File(packageDir(entry.package_id), stop.audio_file)
          : null;
        return { ...stop, local_uri: audio && audio.exists ? audio.uri : null };
      }),
    };
  }
  return null;
}
