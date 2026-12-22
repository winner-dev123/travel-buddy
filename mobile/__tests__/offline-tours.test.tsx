// req: OFF-001, OFF-002, GUIDE-005
import { ed25519 } from '@noble/curves/ed25519';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { canonicalJson, type OfflineManifest } from '@/features/offline/manifest';
import {
  downloadedTours,
  downloadPackage,
  listDownloads,
  offlineGuide,
  offlineTour,
  OfflineIntegrityError,
  type OfflinePackageSummary,
} from '@/features/offline/store';
import { i18n } from '@/i18n';

import Downloads from '../app/downloads';

const mockApi = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
  newIdempotencyKey: jest.fn(() => 'key-1'),
};
jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));
jest.mock('@/auth/session', () => ({
  APP_VERSION: '0.1.0',
  clientPlatform: () => 'ios',
  getDeviceId: async () => 'device-0001-abcd',
}));

interface NodeHash {
  update(data: string | Uint8Array): NodeHash;
  digest(): Uint8Array;
  digest(format: 'hex'): string;
}
interface NodeCrypto {
  createHash(algorithm: string): NodeHash;
}
const nodeSha = () => jest.requireActual<NodeCrypto>('crypto').createHash('sha256');
// SHA-256 of text (JSON files) and of raw bytes (narration), like expo-crypto on a device.
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, text: string) =>
    jest.requireActual<NodeCrypto>('crypto').createHash('sha256').update(text).digest('hex'),
  digest: async (_algorithm: string, data: Uint8Array) => {
    const out = jest.requireActual<NodeCrypto>('crypto').createHash('sha256').update(data).digest();
    return Uint8Array.from(out).buffer;
  },
}));
// In-memory device file system that keeps text and bytes apart.
jest.mock('expo-file-system', () => {
  const files = new Map<string, string | Uint8Array>();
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
    async write(content: string | Uint8Array) {
      files.set(this.uri, content);
    }
    async text() {
      const content = files.get(this.uri) ?? '';
      return typeof content === 'string' ? content : new TextDecoder().decode(content);
    }
  }
  return { Directory, File, Paths: { document: { uri: 'doc' } }, mockFiles: files };
});

const fs = jest.requireMock<{ mockFiles: Map<string, string | Uint8Array> }>('expo-file-system');
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const privateKey = ed25519.utils.randomPrivateKey();
const KEY = {
  key_id: 'test-1',
  alg: 'Ed25519' as const,
  public_key: base64(ed25519.getPublicKey(privateKey)),
};

const stop = (n: number) => ({
  id: `s${n}`,
  sort_order: n,
  place: { id: `p${n}`, name: `Place ${n}`, location: { lat: 38.7, lng: -9.1 } },
  title: `Stop ${n}`,
  audio: { id: `m${n}`, kind: 'audio', status: 'ready', url: null, duration_ms: 60_000 },
  transcript: `Script ${n}.`,
  trigger_radius_m: 40,
  duration_s: 60,
  audio_file: `audio-s${n}.mp3`,
});
const tour = {
  id: 't1',
  destination: { id: 'd-lisbon', name: 'Lisbon' },
  locale: 'en',
  title: 'Alfama by ear',
  description: 'A walk through the old quarter.',
  tier: 'free',
  version: 1,
  total_duration_s: 120,
  // Stop 2's narration isn't in the pack: it has no file on the device.
  stops: [stop(1), stop(2)],
  content_license: 'travelbuddy-editorial',
};
// Not a real MP3, but bytes that are not valid UTF-8, so text handling would corrupt them.
const AUDIO = Uint8Array.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x80, 0xc3, 0x28, 0xfe]);
const TEXT: Record<string, string> = {
  'index.json': JSON.stringify({
    destination: 'd-lisbon',
    locale: 'en',
    tours: [{ id: 't1', title: tour.title, file: 'tour-alfama.json' }],
  }),
  'tour-alfama.json': JSON.stringify(tour),
};

function signed(): OfflineManifest {
  const body = {
    package_id: 'pkg-t',
    destination_id: 'd-lisbon',
    kind: 'audio_tour' as const,
    locale: 'en',
    version: 1,
    files: [
      ...Object.entries(TEXT).map(([path, text]) => ({
        path,
        bytes: new TextEncoder().encode(text).length,
        sha256: nodeSha().update(text).digest('hex'),
        content_type: 'application/json',
      })),
      {
        path: 'audio-s1.mp3',
        bytes: AUDIO.length,
        sha256: nodeSha().update(AUDIO).digest('hex'),
        content_type: 'audio/mpeg',
      },
    ],
    total_bytes: 4096,
    sha256: 'f'.repeat(64),
    min_app_version: '1.0.0',
    content_license: 'travelbuddy-editorial',
    license_expires_at: null,
    issued_at: '2026-12-20T12:00:00+00:00',
    signature_alg: 'Ed25519' as const,
    key_id: 'test-1',
  };
  const signature = ed25519.sign(new TextEncoder().encode(canonicalJson(body)), privateKey);
  return { ...body, signature: base64(signature) };
}

const pkg: OfflinePackageSummary = {
  id: 'pkg-t',
  destination_id: 'd-lisbon',
  locale: 'en',
  kind: 'audio_tour',
  version: 1,
  total_bytes: 4096,
  tier: 'free',
  entitled: true,
  license_expires_at: null,
};

function serve(corruptAudio = false) {
  mockApi.post.mockResolvedValue({
    id: 'lic-t',
    package_id: 'pkg-t',
    manifest: signed(),
    download: { base_url: 'https://api.test/v1/offline-downloads/tok/', expires_at: 'x' },
    quota: { limit: 1, used: 1 },
  });
  mockApi.get.mockResolvedValue({ offline_manifest_keys: [KEY] });
  globalThis.fetch = jest.fn(async (url: string) => {
    const name = String(url).split('/').pop() ?? '';
    const bytes = corruptAudio ? AUDIO.slice(1) : AUDIO;
    return {
      ok: true,
      text: async () => TEXT[name],
      arrayBuffer: async () => (name in TEXT ? new ArrayBuffer(0) : bytes.slice().buffer),
    };
  }) as unknown as typeof fetch;
}

async function renderUi(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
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
  await i18n.changeLanguage('en');
});

it('downloads an audio tour pack, keeping the narration byte for byte', async () => {
  serve();
  const entry = await downloadPackage(mockApi as never, pkg, 'Lisbon');
  expect(entry.kind).toBe('audio_tour');
  expect(entry.files).toEqual(['index.json', 'tour-alfama.json', 'audio-s1.mp3']);

  const saved = fs.mockFiles.get('doc/offline/pkg-t/audio-s1.mp3');
  expect(saved).toBeInstanceOf(Uint8Array);
  expect(Array.from(saved as Uint8Array)).toEqual(Array.from(AUDIO));
  expect(typeof fs.mockFiles.get('doc/offline/pkg-t/index.json')).toBe('string');

  expect(await downloadedTours('pkg-t')).toEqual([{ id: 't1', title: 'Alfama by ear' }]);
  const local = await offlineTour<typeof tour>('t1');
  expect(local?.title).toBe('Alfama by ear');
  expect(local?.stops.map((item) => item.local_uri)).toEqual([
    'doc/offline/pkg-t/audio-s1.mp3',
    null,
  ]);
  expect(await offlineTour('t-unknown')).toBeNull();
  // A tour pack has no guides; looking for a guide doesn't trip over it.
  expect(await offlineGuide('g1')).toBeNull();
});

it('rejects narration whose bytes do not match the manifest', async () => {
  serve(true);
  await expect(downloadPackage(mockApi as never, pkg, 'Lisbon')).rejects.toBeInstanceOf(
    OfflineIntegrityError,
  );
  // Two JSON files, then the narration twice (one retry).
  expect(globalThis.fetch).toHaveBeenCalledTimes(4);
  expect(await listDownloads()).toEqual([]);
});

it('lists a downloaded tour pack on the Downloads screen and opens its tours', async () => {
  serve();
  await downloadPackage(mockApi as never, pkg, 'Lisbon');
  await renderUi(<Downloads />);
  expect(await screen.findByText('en audio tour pack · 4 KB')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('download-tour-t1'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/tours/[id]', params: { id: 't1' } });
});
