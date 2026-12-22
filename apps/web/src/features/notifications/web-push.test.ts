import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Api } from '@travelbuddy/api-client';
import { base64UrlToBytes, disablePush, enablePush, isPushEnabled, pushAvailability, syncPush } from './web-push';

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const keyBuffer = () => base64UrlToBytes(KEY).buffer;

function fakeSubscription(applicationServerKey: ArrayBuffer | null = keyBuffer()) {
  return {
    options: { applicationServerKey },
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint: 'https://push.example/abc', expirationTime: null, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) } }),
  };
}

let subscription: ReturnType<typeof fakeSubscription> | null;
let permission: NotificationPermission;

function fakeApi() {
  return {
    me: {
      registerDevice: vi.fn(async () => ({ id: 'reg-1', provider: 'webpush', device_id: 'x', created_at: '', last_seen_at: '' })),
      unregisterDevice: vi.fn(async () => undefined),
    },
  };
}
const asApi = (api: ReturnType<typeof fakeApi>) => api as unknown as Api;

beforeEach(() => {
  localStorage.clear();
  subscription = null;
  permission = 'default';
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async () => (subscription = fakeSubscription())),
  };
  const registration = { pushManager };
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', function PushManager() {});
  // A getter, not Object.assign: the permission must be read live.
  const FakeNotification = Object.defineProperties(function Notification() {}, {
    permission: { get: () => permission },
    requestPermission: { value: vi.fn(async () => (permission = 'granted')) },
  });
  vi.stubGlobal('Notification', FakeNotification);
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: vi.fn(async () => registration),
      ready: Promise.resolve(registration),
      getRegistration: vi.fn(async () => registration),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pushAvailability', () => {
  it('needs a server key, browser support and no block', () => {
    expect(pushAvailability(null)).toBe('unavailable');
    expect(pushAvailability(KEY)).toBe('ready');
    permission = 'denied';
    expect(pushAvailability(KEY)).toBe('blocked');
  });
});

describe('base64UrlToBytes', () => {
  it('decodes an uncompressed P-256 key to 65 bytes', () => {
    const bytes = base64UrlToBytes(KEY);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
  });
});

describe('enablePush / disablePush', () => {
  it('subscribes, registers the subscription and remembers the owner', async () => {
    const api = fakeApi();
    expect(await enablePush(asApi(api), KEY, 'user-a')).toBe('granted');
    expect(api.me.registerDevice).toHaveBeenCalledWith({
      provider: 'webpush',
      device_id: expect.any(String),
      subscription: { endpoint: 'https://push.example/abc', expiration_time: null, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) } },
    });
    expect(await isPushEnabled('user-a')).toBe(true);
    expect(await isPushEnabled('user-b')).toBe(false);
  });

  it('does nothing when the person declines', async () => {
    const api = fakeApi();
    (Notification.requestPermission as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => (permission = 'denied'));
    expect(await enablePush(asApi(api), KEY, 'user-a')).toBe('denied');
    expect(api.me.registerDevice).not.toHaveBeenCalled();
  });

  it('replaces a subscription made with a rotated key', async () => {
    const stale = fakeSubscription(new Uint8Array(65).buffer);
    subscription = stale;
    await enablePush(asApi(fakeApi()), KEY, 'user-a');
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(subscription).not.toBe(stale);
  });

  it('unsubscribes and unregisters, tolerating a registration that is already gone', async () => {
    const api = fakeApi();
    await enablePush(asApi(api), KEY, 'user-a');
    const current = subscription!;
    api.me.unregisterDevice.mockRejectedValueOnce(new ApiError({ type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' }));
    await disablePush(asApi(api));
    expect(current.unsubscribe).toHaveBeenCalled();
    expect(api.me.unregisterDevice).toHaveBeenCalledWith('reg-1');
    expect(await isPushEnabled('user-a')).toBe(false);
  });
});

describe('syncPush', () => {
  it('re-registers only for the account that turned notifications on', async () => {
    await enablePush(asApi(fakeApi()), KEY, 'user-a');
    const api = fakeApi();
    await syncPush(asApi(api), KEY, 'user-b');
    expect(api.me.registerDevice).not.toHaveBeenCalled();
    await syncPush(asApi(api), KEY, 'user-a');
    expect(api.me.registerDevice).toHaveBeenCalledTimes(1);
  });

  it('drops a subscription whose key no longer matches the server', async () => {
    await enablePush(asApi(fakeApi()), KEY, 'user-a');
    subscription = fakeSubscription(new Uint8Array(65).buffer);
    const api = fakeApi();
    await syncPush(asApi(api), KEY, 'user-a');
    expect(api.me.registerDevice).not.toHaveBeenCalled();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(await isPushEnabled('user-a')).toBe(false);
  });
});
