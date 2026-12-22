// req: OFF-001, OFF-002, OFF-004, OFF-005
import { ed25519 } from '@noble/curves/ed25519';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiNetworkError } from '@/api';
import { canonicalJson, verifyManifest, type OfflineManifest } from '@/features/offline/manifest';
import { OfflinePackages } from '@/features/offline/OfflinePackages';
import {
  downloadPackage,
  listDownloads,
  offlineGuide,
  OfflineIntegrityError,
  removeDownload,
  type OfflinePackageSummary,
} from '@/features/offline/store';
import { i18n } from '@/i18n';

import Downloads from '../app/downloads';
import GuideScreen from '../app/guides/[id]';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
let mockParams: Record<string, string> = {};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => mockParams,
  Stack: { Screen: () => null },
}));
jest.mock('@/auth/session', () => ({
  APP_VERSION: '0.1.0',
  clientPlatform: () => 'ios',
  getDeviceId: async () => 'device-0001-abcd',
}));
interface NodeCrypto {
  createHash(algorithm: string): {
    update(text: string, encoding: string): { digest(format: string): string };
  };
}
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, text: string) =>
    jest
      .requireActual<NodeCrypto>('crypto')
      .createHash('sha256')
      .update(text, 'utf8')
      .digest('hex'),
}));
// In-memory stand-in for the device file system.
jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const join = (parts: unknown[]) =>
    parts
      .map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri))
      .join('/');
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return dirs.has(this.uri) || [...files.keys()].some((k) => k.startsWith(`${this.uri}/`));
    }
    create() {
      dirs.add(this.uri);
    }
    delete() {
      for (const key of [...files.keys()]) if (key.startsWith(`${this.uri}/`)) files.delete(key);
      dirs.delete(this.uri);
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    async write(text: string) {
      files.set(this.uri, text);
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
  }
  return { Directory, File, Paths: { document: { uri: 'doc' } }, mockFiles: files };
});

const fs = jest.requireMock<{ mockFiles: Map<string, string> }>('expo-file-system');
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const privateKey = ed25519.utils.randomPrivateKey();
const KEY = {
  key_id: 'test-1',
  alg: 'Ed25519' as const,
  public_key: base64(ed25519.getPublicKey(privateKey)),
};

const guide = {
  id: 'g1',
  destination: { id: 'd-lisbon', name: 'Lisbon' },
  locale: 'en',
  title: 'Lisbon essentials',
  summary: 'How the city fits together.',
  sections: [{ id: 'intro', heading: 'Intro', body_markdown: 'Hills everywhere.', place_ids: [] }],
  tier: 'free',
  version: 1,
  content_license: 'travelbuddy-editorial',
  attribution: 'Travel Buddy editorial team',
};
const CONTENT: Record<string, string> = {
  'index.json': JSON.stringify({
    guides: [{ id: 'g1', title: guide.title, file: 'guide-a.json' }],
  }),
  'guide-a.json': JSON.stringify(guide),
};
const sha = (text: string) =>
  jest.requireActual<NodeCrypto>('crypto').createHash('sha256').update(text, 'utf8').digest('hex');
const byteLength = (text: string) => new TextEncoder().encode(text).length;

function signed(overrides: Partial<OfflineManifest> = {}): OfflineManifest {
  const body = {
    package_id: 'pkg-1',
    destination_id: 'd-lisbon',
    kind: 'guide' as const,
    locale: 'en',
    version: 1,
    files: Object.entries(CONTENT).map(([path, text]) => ({
      path,
      bytes: byteLength(text),
      sha256: sha(text),
      content_type: 'application/json',
    })),
    total_bytes: 2048,
    sha256: 'f'.repeat(64),
    min_app_version: '1.0.0',
    content_license: 'travelbuddy-editorial',
    license_expires_at: null,
    issued_at: '2026-11-10T12:00:00+00:00',
    signature_alg: 'Ed25519' as const,
    key_id: 'test-1',
    ...overrides,
  };
  const signature = ed25519.sign(new TextEncoder().encode(canonicalJson(body)), privateKey);
  return { ...body, signature: base64(signature) };
}

const pkg: OfflinePackageSummary = {
  id: 'pkg-1',
  destination_id: 'd-lisbon',
  locale: 'en',
  kind: 'guide',
  version: 1,
  total_bytes: 2048,
  tier: 'free',
  entitled: true,
  license_expires_at: null,
};

function serve(manifest: OfflineManifest, corrupt = false) {
  mockApi.post.mockResolvedValue({
    id: 'lic-1',
    package_id: 'pkg-1',
    manifest,
    download: { base_url: 'https://api.test/v1/offline-downloads/tok/', expires_at: 'x' },
    quota: { limit: 1, used: 1 },
  });
  mockApi.get.mockResolvedValue({ offline_manifest_keys: [KEY] });
  globalThis.fetch = jest.fn(async (url: string) => {
    const name = String(url).split('/').pop() ?? '';
    return { ok: true, text: async () => (corrupt ? 'tampered' : CONTENT[name]) };
  }) as unknown as typeof fetch;
}

async function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(async () => {
  jest.clearAllMocks();
  for (const fn of [mockApi.get, mockApi.post, mockApi.delete]) fn.mockReset();
  fs.mockFiles.clear();
  mockParams = {};
  await i18n.changeLanguage('en');
});

it('canonical JSON sorts keys at every level, like the server', () => {
  expect(canonicalJson({ b: [{ z: 1, a: null }], a: 'é' })).toBe(
    '{"a":"é","b":[{"a":null,"z":1}]}',
  );
});

it('accepts only manifests signed by a published key', () => {
  expect(verifyManifest(signed(), [KEY])).toBe(true);
  expect(verifyManifest({ ...signed(), version: 2 }, [KEY])).toBe(false);
  expect(verifyManifest(signed({ key_id: 'unknown' }), [KEY])).toBe(false);
});

it('downloads, verifies every file and reads the guide offline', async () => {
  serve(signed());
  const entry = await downloadPackage(mockApi as never, pkg, 'Lisbon');
  expect(mockApi.post).toHaveBeenCalledWith('/v1/offline-packages/pkg-1/licenses', {
    body: { device_id: 'device-0001-abcd' },
  });
  expect(entry.files).toEqual(['index.json', 'guide-a.json']);
  expect(await listDownloads()).toHaveLength(1);
  expect(await offlineGuide<typeof guide>('g1')).toEqual(guide);

  mockApi.delete.mockResolvedValue(undefined);
  await removeDownload(mockApi as never, entry);
  expect(mockApi.delete).toHaveBeenCalledWith('/v1/offline-packages/pkg-1/licenses/lic-1');
  expect(await listDownloads()).toEqual([]);
  expect(await offlineGuide('g1')).toBeNull();
});

it('rejects forged manifests and corrupted files', async () => {
  serve({ ...signed(), version: 7 });
  await expect(downloadPackage(mockApi as never, pkg, 'Lisbon')).rejects.toBeInstanceOf(
    OfflineIntegrityError,
  );
  serve(signed(), true);
  await expect(downloadPackage(mockApi as never, pkg, 'Lisbon')).rejects.toBeInstanceOf(
    OfflineIntegrityError,
  );
  expect(globalThis.fetch).toHaveBeenCalledTimes(2); // one retry, then give up
  expect(await listDownloads()).toEqual([]);
});

it('hides downloads whose content license expired', async () => {
  serve(signed({ license_expires_at: '2000-01-01T00:00:00+00:00' }));
  await downloadPackage(mockApi as never, pkg, 'Lisbon');
  expect(await listDownloads()).toEqual([]);
});

it('lists downloads with their size and removes them', async () => {
  serve(signed());
  await downloadPackage(mockApi as never, pkg, 'Lisbon');
  mockApi.delete.mockResolvedValue(undefined);
  await renderUi(<Downloads />);
  expect(await screen.findByText('Lisbon')).toBeTruthy();
  expect(screen.getByText('Using 2 KB on this device')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('download-remove-pkg-1'));
  expect(
    await screen.findByText(
      "Nothing downloaded yet. Download a destination's guides from Explore.",
    ),
  ).toBeTruthy();
});

it('opens a downloaded guide from the Downloads screen, without a connection', async () => {
  serve(signed());
  await downloadPackage(mockApi as never, pkg, 'Lisbon');
  mockApi.get.mockRejectedValue(new ApiNetworkError('offline', 'req-1'));
  await renderUi(<Downloads />);
  await fireEvent.press(await screen.findByText('Lisbon essentials'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/guides/[id]', params: { id: 'g1' } });
});

it('reads the downloaded copy of a guide when offline', async () => {
  serve(signed());
  await downloadPackage(mockApi as never, pkg, 'Lisbon');
  mockParams = { id: 'g1' };
  mockApi.get.mockRejectedValue(new ApiNetworkError('offline', 'req-1'));
  await renderUi(<GuideScreen />);
  expect(await screen.findByText("You're offline: this is your downloaded copy.")).toBeTruthy();
  expect(screen.getByText('Hills everywhere.')).toBeTruthy();
  await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith('/v1/guides/g1'));
});

describe('download progress and updates', () => {
  const sizes = Object.values(CONTENT).map(byteLength);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const pkg2: OfflinePackageSummary = { ...pkg, id: 'pkg-2', version: 2 };

  /** The packages the server publishes for Lisbon now, and the signing keys. */
  function publish(packages: OfflinePackageSummary[]) {
    mockApi.get.mockImplementation(async (path: string) =>
      path === '/v1/destinations/d-lisbon/offline-packages'
        ? { data: packages }
        : { offline_manifest_keys: [KEY] },
    );
  }

  /** Files are served one at a time: each waits until the test lets it through. */
  function gatedFetch() {
    const gates: (() => void)[] = [];
    globalThis.fetch = jest.fn(
      (url: string) =>
        new Promise((resolve) => {
          const name = String(url).split('/').pop() ?? '';
          gates.push(() => resolve({ ok: true, text: async () => CONTENT[name] }));
        }),
    ) as unknown as typeof fetch;
    return async () => {
      await waitFor(() => expect(gates.length).toBeGreaterThan(0));
      gates.shift()!();
    };
  }

  it('reports progress after each verified file, in bytes', async () => {
    serve(signed());
    const progress: unknown[] = [];
    await downloadPackage(mockApi as never, pkg, 'Lisbon', (p) => progress.push(p));
    expect(progress).toEqual([
      { bytes: 0, total, files: 0, fileCount: 2 },
      { bytes: sizes[0], total, files: 1, fileCount: 2 },
      { bytes: total, total, files: 2, fileCount: 2 },
    ]);
  });

  it('shows bytes and percent while a pack downloads', async () => {
    serve(signed());
    publish([pkg]);
    const next = gatedFetch();
    await renderUi(<OfflinePackages destination={{ id: 'd-lisbon', name: 'Lisbon' } as never} />);
    await fireEvent.press(await screen.findByTestId('offline-download-pkg-1'));
    expect(await screen.findByLabelText('Downloading, 0 percent')).toBeTruthy();
    await next();
    const percent = Math.round(((sizes[0] ?? 0) / total) * 100);
    expect(await screen.findByLabelText(`Downloading, ${percent} percent`)).toBeTruthy();
    expect(screen.getByTestId('offline-progress-pkg-1')).toHaveTextContent(
      `1 KB of 1 KB · ${percent}%`,
    );
    await next();
    expect(await screen.findByTestId('offline-remove-pkg-1')).toBeTruthy();
    expect(screen.queryByTestId('offline-progress-pkg-1')).toBeNull();
  });

  it('offers a newer version of a downloaded pack and replaces the old copy', async () => {
    serve(signed());
    await downloadPackage(mockApi as never, pkg, 'Lisbon');
    serve(signed({ package_id: 'pkg-2', version: 2 }));
    publish([pkg2]);
    await renderUi(<OfflinePackages destination={{ id: 'd-lisbon', name: 'Lisbon' } as never} />);
    expect(await screen.findByTestId('offline-update-available-pkg-2')).toHaveTextContent(
      'Update available',
    );
    await fireEvent.press(screen.getByTestId('offline-update-pkg-2'));
    expect(await screen.findByTestId('offline-remove-pkg-2')).toBeTruthy();
    expect(mockApi.post).toHaveBeenCalledWith('/v1/offline-packages/pkg-2/licenses', {
      body: { device_id: 'device-0001-abcd' },
    });
    expect((await listDownloads()).map((entry) => [entry.package_id, entry.version])).toEqual([
      ['pkg-2', 2],
    ]);
  });

  it('says nothing about updates when the download is current', async () => {
    serve(signed());
    await downloadPackage(mockApi as never, pkg, 'Lisbon');
    publish([pkg]);
    await renderUi(<OfflinePackages destination={{ id: 'd-lisbon', name: 'Lisbon' } as never} />);
    expect(await screen.findByTestId('offline-remove-pkg-1')).toBeTruthy();
    expect(screen.queryByText('Update available')).toBeNull();
  });

  it('updates a download from the Downloads screen, with its progress', async () => {
    serve(signed());
    await downloadPackage(mockApi as never, pkg, 'Lisbon');
    serve(signed({ package_id: 'pkg-2', version: 2 }));
    publish([pkg2]);
    const next = gatedFetch();
    await renderUi(<Downloads />);
    expect(await screen.findByTestId('download-update-available-pkg-1')).toHaveTextContent(
      'Update available',
    );
    await fireEvent.press(screen.getByTestId('download-update-pkg-1'));
    expect(await screen.findByTestId('download-progress-pkg-1')).toBeTruthy();
    await next();
    await next();
    expect(await screen.findByTestId('download-pkg-2')).toBeTruthy();
    expect(screen.queryByTestId('download-pkg-1')).toBeNull();
    expect(screen.queryByText('Update available')).toBeNull();
  });
});

it('offers the map of a destination as its own pack, with its credit (ADR-0041)', async () => {
  const mapPack: OfflinePackageSummary = { ...pkg, kind: 'map_region', locale: 'mul' };
  serve(signed({ kind: 'map_region', locale: 'mul', content_license: 'ODbL-1.0' }));
  mockApi.get.mockImplementation(async (path: string) =>
    path === '/v1/destinations/d-lisbon/offline-packages'
      ? { data: [mapPack] }
      : { offline_manifest_keys: [KEY] },
  );
  const view = await renderUi(
    <OfflinePackages destination={{ id: 'd-lisbon', name: 'Lisbon' } as never} />,
  );
  expect(await screen.findByText('Offline map · 2 KB')).toBeTruthy();
  const credit = 'Map data © OpenStreetMap contributors (ODbL) · tiles by Protomaps';
  expect(screen.getByTestId('offline-map-credit-pkg-1')).toHaveTextContent(credit);
  await fireEvent.press(screen.getByTestId('offline-download-pkg-1'));
  expect(await screen.findByTestId('offline-remove-pkg-1')).toBeTruthy();
  expect((await listDownloads()).map((entry) => entry.kind)).toEqual(['map_region']);
  await view.unmount();

  await renderUi(<Downloads />);
  expect(await screen.findByTestId('download-map-credit-pkg-1')).toHaveTextContent(credit);
});
