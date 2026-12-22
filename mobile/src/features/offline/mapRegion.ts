import { FileMode } from 'expo-file-system';

import type { OfflineMapAssets } from '@/features/map/placesMapPage';
import type { GeoPoint } from '@/features/map/webMap';

import { listDownloads, packageFile } from './store';

/**
 * Downloaded map regions (ADR-0041): a `map_region` pack holds the destination's area as a
 * PMTiles archive in parts, two styles, glyphs and MapLibre GL JS. A map whose places all lie in
 * a downloaded region draws it from the device, with no connection, instead of the online map.
 * The page asks for byte ranges of the archive and for glyphs; they are read from the pack's
 * files (checked against the signed manifest when downloaded) and handed over as base64.
 */
export interface OfflineRegion {
  packageId: string;
  destinationId: string;
  /** West, south, east, north. */
  bbox: [number, number, number, number];
  maxZoom: number;
  parts: string[];
  partBytes: number;
  totalBytes: number;
  styles: { dark: string; light: string };
  glyphs: string[];
  renderer: { script: string; stylesheet: string };
  attribution: string;
}

const FILE_NAME = /^[A-Za-z0-9._-]{1,128}$/;

function fileName(value: unknown): value is string {
  return typeof value === 'string' && FILE_NAME.test(value);
}

/** The pack's `index.json`, checked: null when it isn't a usable map region. */
export function parseRegionIndex(
  packageId: string,
  destinationId: string,
  raw: unknown,
): OfflineRegion | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const index = raw as Record<string, unknown>;
  const bbox = index.bbox;
  const archive = index.archive as Record<string, unknown> | undefined;
  const styles = index.styles as Record<string, unknown> | undefined;
  const renderer = index.renderer as Record<string, unknown> | undefined;
  if (
    !Array.isArray(bbox) ||
    bbox.length !== 4 ||
    !bbox.every((value) => typeof value === 'number' && Number.isFinite(value)) ||
    !(bbox[0] < bbox[2] && bbox[1] < bbox[3]) ||
    !archive ||
    !Array.isArray(archive.parts) ||
    archive.parts.length === 0 ||
    !archive.parts.every(fileName) ||
    !Number.isSafeInteger(archive.part_bytes) ||
    (archive.part_bytes as number) <= 0 ||
    !Number.isSafeInteger(archive.bytes) ||
    !styles ||
    !fileName(styles.dark) ||
    !fileName(styles.light) ||
    !renderer ||
    !fileName(renderer.script) ||
    !fileName(renderer.stylesheet)
  ) {
    return null;
  }
  return {
    packageId,
    destinationId,
    bbox: bbox as [number, number, number, number],
    maxZoom: typeof index.max_zoom === 'number' ? index.max_zoom : 15,
    parts: archive.parts as string[],
    partBytes: archive.part_bytes as number,
    totalBytes: archive.bytes as number,
    styles: { dark: styles.dark as string, light: styles.light as string },
    glyphs: Array.isArray(index.glyphs) ? index.glyphs.filter(fileName) : [],
    renderer: { script: renderer.script as string, stylesheet: renderer.stylesheet as string },
    attribution: typeof index.attribution === 'string' ? index.attribution : '',
  };
}

/** The map regions downloaded on this device (an unreadable pack is skipped). */
export async function offlineRegions(): Promise<OfflineRegion[]> {
  const regions: OfflineRegion[] = [];
  for (const entry of await listDownloads()) {
    if (entry.kind !== 'map_region') continue;
    try {
      const index = packageFile(entry.package_id, 'index.json');
      if (!index.exists) continue;
      const region = parseRegionIndex(
        entry.package_id,
        entry.destination_id,
        JSON.parse(await index.text()),
      );
      if (region) regions.push(region);
    } catch {
      // a damaged pack: the online map is used
    }
  }
  return regions;
}

function covers(region: OfflineRegion, point: GeoPoint): boolean {
  const [west, south, east, north] = region.bbox;
  return point.lng >= west && point.lng <= east && point.lat >= south && point.lat <= north;
}

/** The region that holds every point (the smallest, when several do); null: none, or no points. */
export function regionCovering(
  regions: readonly OfflineRegion[],
  points: readonly GeoPoint[],
): OfflineRegion | null {
  if (points.length === 0) return null;
  const area = ({ bbox: [w, s, e, n] }: OfflineRegion) => (e - w) * (n - s);
  return (
    regions
      .filter((region) => points.every((point) => covers(region, point)))
      .sort((a, b) => area(a) - area(b))[0] ?? null
  );
}

/** The pack file name of a font's glyph range (as the server names it). */
export function glyphFile(font: string, range: string): string {
  const slug = font
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `glyphs-${slug}-${range}.pbf`;
}

const assetCache = new Map<string, Omit<OfflineMapAssets, 'language'>>();

/** The renderer, stylesheet and style of a region for one scheme (kept in memory once read). */
export async function regionAssets(
  region: OfflineRegion,
  scheme: 'light' | 'dark',
): Promise<Omit<OfflineMapAssets, 'language'>> {
  const key = `${region.packageId}:${scheme}`;
  const cached = assetCache.get(key);
  if (cached) return cached;
  const [script, stylesheet, style] = await Promise.all([
    packageFile(region.packageId, region.renderer.script).text(),
    packageFile(region.packageId, region.renderer.stylesheet).text(),
    packageFile(region.packageId, region.styles[scheme]).text(),
  ]);
  const assets = {
    script,
    stylesheet,
    style: JSON.parse(style) as Record<string, unknown>,
    bounds: region.bbox,
  };
  assetCache.set(key, assets);
  return assets;
}

/** Bytes as base64 (for the page), in chunks so large tiles don't overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function readPart(packageId: string, name: string, offset: number, length: number): Uint8Array {
  const handle = packageFile(packageId, name).open(FileMode.ReadOnly);
  try {
    handle.offset = offset;
    return handle.readBytesSync(length);
  } finally {
    handle.close();
  }
}

/** `length` bytes at `offset` of the region's archive, across its parts. */
export function readRegion(region: OfflineRegion, offset: number, length: number): Uint8Array {
  const end = Math.min(offset + length, region.totalBytes);
  if (offset < 0 || offset >= end) return new Uint8Array(0);
  const out = new Uint8Array(end - offset);
  let position = offset;
  while (position < end) {
    const part = Math.floor(position / region.partBytes);
    const name = region.parts[part];
    if (!name) break;
    const within = position - part * region.partBytes;
    const take = Math.min(end - position, region.partBytes - within);
    const data = readPart(region.packageId, name, within, take);
    out.set(data, position - offset);
    if (data.length < take) break; // a short part: the rest stays empty (the page sees garbage)
    position += take;
  }
  return out;
}

/** A glyph range from the region (null when the pack doesn't have it). */
export async function readGlyphs(
  region: OfflineRegion,
  font: string,
  range: string,
): Promise<Uint8Array | null> {
  const name = glyphFile(font, range);
  if (!region.glyphs.includes(name)) return null;
  const file = packageFile(region.packageId, name);
  return file.exists ? file.bytes() : null;
}
