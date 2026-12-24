import type { Auth } from 'firebase/auth';

/** Public Firebase web config (the API key is a browser key, not a secret). */
export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
}

export type FirebaseProvider = 'google' | 'apple';

/** Outcome codes the sign-in buttons explain (see `auth-errors.ts`); `cancelled` is shown as nothing. */
export type FirebasePopupError = 'cancelled' | 'popup_blocked' | 'provider_unavailable';

const APP_NAME = 'tb-web';
let authPromise: Promise<Auth> | null = null;

/**
 * Loads Firebase Auth once, with in-memory persistence: the browser never stores a Firebase
 * session, because the ID token is handed to the BFF and Firebase is signed out straight away.
 * Call early (on mount) so that a click opens the popup without waiting for a download, which
 * popup blockers would punish.
 */
export function loadFirebaseAuth(config: FirebaseClientConfig): Promise<Auth> {
  authPromise ??= (async () => {
    const [{ getApps, initializeApp }, { browserPopupRedirectResolver, initializeAuth, inMemoryPersistence }] = await Promise.all([
      import('firebase/app'),
      import('firebase/auth'),
    ]);
    const app = getApps().find((a) => a.name === APP_NAME) ?? initializeApp(config, APP_NAME);
    return initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
  })().catch((error: unknown) => {
    authPromise = null;
    throw error;
  });
  return authPromise;
}

/** Signs in with the provider's popup and returns a fresh Firebase ID token; always signs out after. */
export async function firebaseIdToken(config: FirebaseClientConfig, provider: FirebaseProvider, locale: string): Promise<string> {
  const auth = await loadFirebaseAuth(config);
  const { GoogleAuthProvider, OAuthProvider, signInWithPopup, signOut } = await import('firebase/auth');
  auth.languageCode = locale;
  let authProvider: InstanceType<typeof GoogleAuthProvider> | InstanceType<typeof OAuthProvider>;
  if (provider === 'google') {
    authProvider = new GoogleAuthProvider();
    authProvider.setCustomParameters({ prompt: 'select_account' });
  } else {
    authProvider = new OAuthProvider('apple.com');
    authProvider.addScope('email');
    authProvider.addScope('name');
  }
  try {
    const credential = await signInWithPopup(auth, authProvider);
    return await credential.user.getIdToken();
  } finally {
    await signOut(auth).catch(() => undefined);
  }
}

/** Maps Firebase Auth error codes to what the page can say, without echoing provider messages. */
export function firebasePopupError(error: unknown): FirebasePopupError {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return 'cancelled';
  if (code === 'auth/popup-blocked') return 'popup_blocked';
  return 'provider_unavailable';
}
