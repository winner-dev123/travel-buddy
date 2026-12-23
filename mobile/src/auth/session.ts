import NetInfo from '@react-native-community/netinfo';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { ApiProblem, type ApiClient } from '@/api';
import { isOnlineState } from '@/offline/connectivity';

import { endDeviceSession, readCachedMe } from './deviceSession';
import { useSessionStore } from './sessionStore';
import { tokenStore } from './tokenStore';
import type { AuthResult, LegalDocuments, Me, SessionTokens, SupportContact } from './types';

/**
 * Platform session flows (ADR-0003/0020): an IdP token (Supabase or the dev IdP) is exchanged
 * ONCE for platform tokens; only those are kept (refresh token in secure storage).
 */

/** The version in app.json, sent to the API and shown in Help. */
export const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';
const DEVICE_ID_KEY = 'travelbuddy.device_id';

export type ExchangeOutcome = { kind: 'signed_in'; me: Me } | { kind: 'registration_required' };

export interface RegistrationInput {
  /** YYYY-MM-DD. Only the year is stored server-side. */
  birthDate: string;
  legal: LegalDocuments;
  locale: string;
}

export function clientPlatform(): 'ios' | 'android' {
  return Platform.OS === 'ios' ? 'ios' : 'android';
}

const DEVICE_ID_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
let cachedDeviceId: string | null = null;

/**
 * A random per-install identifier (not a hardware ID), used only to label sessions. Read and
 * written with the SAME options, and never fatal: some devices and emulators fail keystore
 * decryption, in which case a fresh ID is generated (it is a label, not a secret).
 */
export async function getDeviceId(): Promise<string> {
  if (cachedDeviceId) {
    return cachedDeviceId;
  }
  let existing: string | null = null;
  try {
    existing = await SecureStore.getItemAsync(DEVICE_ID_KEY, DEVICE_ID_OPTIONS);
  } catch {
    await SecureStore.deleteItemAsync(DEVICE_ID_KEY, DEVICE_ID_OPTIONS).catch(() => undefined);
  }
  if (!existing) {
    existing = randomUUID();
    await SecureStore.setItemAsync(DEVICE_ID_KEY, existing, DEVICE_ID_OPTIONS).catch(
      () => undefined,
    );
  }
  cachedDeviceId = existing;
  return existing;
}

async function device(): Promise<{ device_id: string; app_version: string }> {
  return { device_id: await getDeviceId(), app_version: APP_VERSION };
}

async function applyTokens(tokens: SessionTokens): Promise<void> {
  tokenStore.setAccessToken(tokens.access_token);
  await tokenStore.setRefreshToken(tokens.refresh_token);
}

/**
 * The server refused the session itself (revoked, expired, reused or invalid token). Anything
 * else (5xx, 429, a timeout) is temporary: the session is kept and the refresh is tried again.
 */
export function isSessionRefused(error: unknown): boolean {
  return error instanceof ApiProblem && (error.status === 401 || error.status === 403);
}

let rotating: { refreshToken: string; tokens: Promise<SessionTokens> } | null = null;

/**
 * `POST /v1/auth/refresh`, once per refresh token: launch restore, the API client and the
 * realtime client can all ask at the same moment, and they share one rotation.
 */
function rotate(client: ApiClient, refreshToken: string): Promise<SessionTokens> {
  if (rotating?.refreshToken === refreshToken) {
    return rotating.tokens;
  }
  const tokens = client
    .post<SessionTokens>('/v1/auth/refresh', { body: { refresh_token: refreshToken } })
    .then(async (fresh) => {
      await applyTokens(fresh);
      return fresh;
    })
    .finally(() => {
      if (rotating?.tokens === tokens) {
        rotating = null;
      }
    });
  rotating = { refreshToken, tokens };
  return tokens;
}

async function signedIn(result: AuthResult): Promise<Me> {
  await applyTokens(result.tokens);
  useSessionStore.getState().setSignedIn(result.user);
  return result.user;
}

/** `POST /v1/auth/login`. An unknown identity means the user must register first. */
export async function exchangeIdToken(
  client: ApiClient,
  idToken: string,
): Promise<ExchangeOutcome> {
  try {
    const result = await client.post<AuthResult>('/v1/auth/login', {
      body: { id_token: idToken, client: clientPlatform(), device: await device() },
    });
    return { kind: 'signed_in', me: await signedIn(result) };
  } catch (error) {
    if (error instanceof ApiProblem && error.status === 404 && error.code === 'not_found') {
      useSessionStore.getState().setPendingIdToken(idToken);
      return { kind: 'registration_required' };
    }
    throw error;
  }
}

/** `POST /v1/auth/register` with the age gate and the current legal versions (AUTH-008/009). */
export async function register(client: ApiClient, input: RegistrationInput): Promise<Me> {
  const idToken = useSessionStore.getState().pendingIdToken;
  if (!idToken) {
    throw new Error('No pending sign-in to register. Sign in again.');
  }
  const result = await client.post<AuthResult>('/v1/auth/register', {
    idempotencyKey: client.newIdempotencyKey(),
    body: {
      id_token: idToken,
      client: clientPlatform(),
      birth_date: input.birthDate,
      accepted_terms_version: input.legal.terms_version,
      accepted_privacy_version: input.legal.privacy_version,
      locale: input.locale,
      device: await device(),
    },
  });
  return signedIn(result);
}

/** Retry loading `Me` after a launch without a network, when this delay has passed. */
const RESUME_RETRY_MS = 15_000;

/**
 * Finish a session restored without a network: once a connection is back, load `Me` (the API
 * client refreshes the access token first). A refused refresh ends the session there.
 */
function resumeWhenOnline(client: ApiClient): void {
  // NetInfo may call the listener before `addEventListener` returns (with the current state),
  // so the unsubscribe function can still be missing on the first call.
  let resumed = false;
  let unsubscribe: (() => void) | undefined;
  unsubscribe = NetInfo.addEventListener((state) => {
    if (resumed || !isOnlineState(state)) return;
    resumed = true;
    unsubscribe?.();
    client
      .get<Me>('/v1/users/me')
      .then((me) => {
        if (useSessionStore.getState().status === 'signed_in') {
          useSessionStore.getState().setSignedIn(me);
        }
      })
      .catch((error: unknown) => {
        if (isSessionRefused(error) || useSessionStore.getState().status !== 'signed_in') {
          return;
        }
        setTimeout(() => resumeWhenOnline(client), RESUME_RETRY_MS);
      });
  });
  if (resumed) unsubscribe();
}

/**
 * At launch: rotate the stored refresh token and load `Me`. A refused or missing session means
 * signed out. Without a network (or on one too poor to answer), the traveller stays signed in
 * with what this device knows and the session is finished when a connection is back.
 */
export async function restoreSession(client: ApiClient): Promise<void> {
  const store = useSessionStore.getState();
  let refreshToken: string | null;
  try {
    refreshToken = await tokenStore.getRefreshToken();
  } catch (error) {
    // Unreadable secure storage (seen on some emulators): start signed out, drop the entry.
    if (__DEV__) {
      console.warn('[session] refresh token unreadable', error);
    }
    await tokenStore.clear().catch(() => undefined);
    endDeviceSession();
    store.setSignedOut();
    return;
  }
  if (!refreshToken) {
    endDeviceSession();
    store.setSignedOut();
    return;
  }
  // With this device's copy of `Me`, the app opens signed in at once: screens load while the
  // token is rotated (their requests wait for that same rotation), instead of after it and `Me`.
  const known = readCachedMe();
  if (known) {
    const rotation = rotate(client, refreshToken);
    store.setSignedIn(known);
    try {
      await rotation;
      const me = await client.get<Me>('/v1/users/me');
      if (useSessionStore.getState().status === 'signed_in') store.setSignedIn(me);
    } catch (error) {
      if (__DEV__) {
        console.warn('[session] restore failed', error);
      }
      if (isSessionRefused(error)) {
        await tokenStore.clear(); // revoked, expired or reused: the session is gone
        endDeviceSession();
        store.setSignedOut();
        return;
      }
      resumeWhenOnline(client);
    }
    return;
  }
  try {
    await rotate(client, refreshToken);
    store.setSignedIn(await client.get<Me>('/v1/users/me'));
  } catch (error) {
    if (__DEV__) {
      console.warn('[session] restore failed', error);
    }
    if (isSessionRefused(error)) {
      await tokenStore.clear(); // revoked, expired or reused: the session is gone
      endDeviceSession();
      store.setSignedOut();
      return;
    }
    // Network and server errors keep the refresh token: carry on with this device's copy of `Me`.
    const cached = readCachedMe();
    if (cached) {
      store.setSignedIn(cached);
      resumeWhenOnline(client);
      return;
    }
    store.setSignedOut();
  }
}

/**
 * Rotate the refresh token for a new access token (the API client calls this on
 * `401 token_expired`). A refused refresh ends the session; network and server errors keep it.
 */
export async function refreshAccessToken(client: ApiClient): Promise<boolean> {
  const refreshToken = await tokenStore.getRefreshToken().catch(() => null);
  if (!refreshToken) {
    // Nothing to refresh with (unreadable keystore, cleared storage): the session is over, so
    // the app shows sign-in instead of failing every request with an expired token.
    await tokenStore.clear().catch(() => undefined);
    endDeviceSession();
    useSessionStore.getState().setSignedOut();
    return false;
  }
  try {
    await rotate(client, refreshToken);
    return true;
  } catch (error) {
    if (isSessionRefused(error)) {
      await tokenStore.clear();
      endDeviceSession();
      useSessionStore.getState().setSignedOut();
    }
    return false;
  }
}

export async function signOut(client: ApiClient): Promise<void> {
  try {
    if (tokenStore.getAccessToken()) {
      await client.post('/v1/auth/logout', { body: {} });
    }
  } catch {
    // Signing out locally must always succeed; the server session expires anyway.
  } finally {
    await tokenStore.clear();
    endDeviceSession();
    useSessionStore.getState().setSignedOut();
  }
}

/** The parts of `GET /v1/client-config` the app uses: legal documents, the support contact, the
 * version policy (SCR-151) and the social sign-in providers. */
export interface AppInfo {
  legal: LegalDocuments;
  support: SupportContact;
  update_required: boolean;
  min_supported_version: string;
  latest_version?: string;
  /** Social sign-in providers configured in Supabase (AUTH-002, AUTH-003). */
  auth_providers?: string[];
  /** Web page running the IdP password reset (AUTH-005). */
  password_reset_url?: string | null;
  /** Server feature flags; the API refuses features whose flag is off (BL-6.10). */
  feature_flags?: Record<string, boolean>;
  /** Walking route previews have a routing provider (GUIDE-003, ADR-0041). */
  walking_routes?: boolean;
}

export const APP_INFO_KEY = ['client-config', 'app-info'] as const;

export function fetchAppInfo(client: ApiClient): Promise<AppInfo> {
  return client.get('/v1/client-config', {
    query: { platform: clientPlatform(), app_version: APP_VERSION },
  });
}

export async function fetchLegalDocuments(client: ApiClient): Promise<LegalDocuments> {
  return (await fetchAppInfo(client)).legal;
}
