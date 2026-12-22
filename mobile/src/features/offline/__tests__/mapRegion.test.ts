// req: OFF-001, GUIDE-001
import {
  glyphFile,
  offlineRegions,
  parseRegionIndex,
  readGlyphs,
  readRegion,
  regionAssets,
  regionCovering,
  toBase64,
  type OfflineRegion,
} from '../mapRegion';

const mockFiles = new Map<string, Uint8Array | string>();
const mockDownloads: { package_id: string; destination_id: string; kind: string }[] = [];

jest.mock('expo-file-system', () => ({ FileMode: { ReadOnly: 'r' } }));
jest.mock('../store', () => ({
  listDownloads: async () => mockDownloads,
  packageFile: (packageId: string, name: string) => {
    const key = `${packageId}/${name}`;
    return {
      get exists() {
        return mockFiles.has(key);
      },
      text: async () => String(mockFiles.get(key) ?? ''),
      bytes: async () => mockFiles.get(key) as Uint8Array,
      open: () => {
        const data = mockFiles.get(key) as Uint8Array;
        return {
          offset: 0,
          readBytesSync(length: number) {
            return data.slice(this.offset, this.offset + length);
          },
          close: jest.fn(),
        };
      },
    };
  },
}));

const index = {
  destination: { id: 'd-lisbon', name: 'Lisbon' },
  bbox: [-9.23, 38.69, -9.09, 38.8],
  min_zoom: 0,
  max_zoom: 15,
  archive: { parts: ['region.pmtiles.000', 'region.pmtiles.001'], part_bytes: 4, bytes: 7 },
  styles: { dark: 'style-dark.json', light: 'style-light.json' },
  glyphs: ['glyphs-noto-sans-regular-0-255.pbf', '../escape.pbf'],
  renderer: { version: '5.24.0', script: 'maplibre-gl.js', stylesheet: 'maplibre-gl.css' },
  attribution: 'Protomaps © OpenStreetMap contributors',
};

beforeEach(() => {
  mockFiles.clear();
  mockDownloads.length = 0;
});

describe('map regions on the device', () => {
  it('reads a pack index, refusing anything unusable', () => {
    const region = parseRegionIndex('pkg-map', 'd-lisbon', index) as OfflineRegion;
    expect(region).toMatchObject({
      packageId: 'pkg-map',
      bbox: [-9.23, 38.69, -9.09, 38.8],
      maxZoom: 15,
      parts: ['region.pmtiles.000', 'region.pmtiles.001'],
      partBytes: 4,
      totalBytes: 7,
      glyphs: ['glyphs-noto-sans-regular-0-255.pbf'],
    });
    expect(parseRegionIndex('p', 'd', null)).toBeNull();
    expect(parseRegionIndex('p', 'd', { ...index, bbox: [1, 2, 0, 3] })).toBeNull();
    expect(
      parseRegionIndex('p', 'd', { ...index, archive: { ...index.archive, parts: ['../x'] } }),
    ).toBeNull();
    expect(parseRegionIndex('p', 'd', { ...index, styles: { dark: 'a.json' } })).toBeNull();
  });

  it('lists only map packs whose index can be read', async () => {
    mockDownloads.push(
      { package_id: 'pkg-guide', destination_id: 'd-lisbon', kind: 'guide' },
      { package_id: 'pkg-map', destination_id: 'd-lisbon', kind: 'map_region' },
      { package_id: 'pkg-broken', destination_id: 'd-porto', kind: 'map_region' },
      { package_id: 'pkg-gone', destination_id: 'd-faro', kind: 'map_region' },
    );
    mockFiles.set('pkg-map/index.json', JSON.stringify(index));
    mockFiles.set('pkg-broken/index.json', '{not json');
    const regions = await offlineRegions();
    expect(regions.map((region) => region.packageId)).toEqual(['pkg-map']);
  });

  it('picks the smallest region holding every point', () => {
    const city = parseRegionIndex('city', 'd-lisbon', index) as OfflineRegion;
    const wide = parseRegionIndex('wide', 'd-pt', { ...index, bbox: [-10, 37, -6, 42] })!;
    const tower = { lat: 38.6916, lng: -9.216 };
    const sintra = { lat: 38.7975, lng: -9.39 };
    expect(regionCovering([wide, city], [tower])).toBe(city);
    expect(regionCovering([wide, city], [tower, sintra])).toBe(wide);
    expect(regionCovering([city], [sintra])).toBeNull();
    expect(regionCovering([city], [])).toBeNull();
  });

  it('reads byte ranges across the archive parts', () => {
    const region = parseRegionIndex('pkg-map', 'd-lisbon', index) as OfflineRegion;
    mockFiles.set('pkg-map/region.pmtiles.000', new Uint8Array([0, 1, 2, 3]));
    mockFiles.set('pkg-map/region.pmtiles.001', new Uint8Array([4, 5, 6]));
    expect([...readRegion(region, 0, 2)]).toEqual([0, 1]);
    expect([...readRegion(region, 2, 4)]).toEqual([2, 3, 4, 5]);
    expect([...readRegion(region, 5, 100)]).toEqual([5, 6]);
    expect(readRegion(region, 7, 1)).toHaveLength(0);
    expect(readRegion(region, -1, 1)).toHaveLength(0);
  });

  it('names glyph files as the server does and serves only listed ones', async () => {
    const region = parseRegionIndex('pkg-map', 'd-lisbon', index) as OfflineRegion;
    expect(glyphFile('Noto Sans Regular', '0-255')).toBe('glyphs-noto-sans-regular-0-255.pbf');
    expect(glyphFile('Noto Sans Medium', '256-511')).toBe('glyphs-noto-sans-medium-256-511.pbf');
    mockFiles.set('pkg-map/glyphs-noto-sans-regular-0-255.pbf', new Uint8Array([9]));
    expect(await readGlyphs(region, 'Noto Sans Regular', '0-255')).toEqual(new Uint8Array([9]));
    expect(await readGlyphs(region, 'Noto Sans Medium', '0-255')).toBeNull();
  });

  it('loads the renderer and style of a scheme', async () => {
    const region = parseRegionIndex('pkg-assets', 'd-lisbon', index) as OfflineRegion;
    mockFiles.set('pkg-assets/maplibre-gl.js', 'js');
    mockFiles.set('pkg-assets/maplibre-gl.css', 'css');
    mockFiles.set('pkg-assets/style-dark.json', '{"version":8}');
    const assets = await regionAssets(region, 'dark');
    expect(assets).toEqual({
      script: 'js',
      stylesheet: 'css',
      style: { version: 8 },
      bounds: [-9.23, 38.69, -9.09, 38.8],
    });
    expect(await regionAssets(region, 'dark')).toBe(assets);
  });

  it('encodes bytes as base64, large ones too', () => {
    expect(toBase64(new Uint8Array([104, 105]))).toBe('aGk=');
    const big = new Uint8Array(200_000).fill(65);
    expect(atob(toBase64(big))).toHaveLength(200_000);
  });
});
