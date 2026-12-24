'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Button } from '@travelbuddy/ui';
import { postAuth } from '@/lib/api-browser';
import { authErrorKey } from './auth-errors';
import { firebaseIdToken, firebasePopupError, loadFirebaseAuth, type FirebaseClientConfig, type FirebaseProvider } from './firebase-popup';
import { AppleMark, GoogleMark } from './provider-marks';

/**
 * Social sign-in through Firebase Auth (ADR-0028): the provider popup runs here, the ID token goes
 * to `POST /api/auth/firebase`, and the BFF creates the platform session (or sends a new user to
 * finish registration). Only providers the platform enables (`auth_providers`) get a button.
 */
export function FirebaseSignIn({
  config,
  providers,
  next,
}: {
  config: FirebaseClientConfig;
  providers: readonly FirebaseProvider[];
  next: string;
}) {
  const t = useTranslations('auth');
  const locale = useLocale();
  const [busy, setBusy] = useState<FirebaseProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Warm up so the click opens the popup at once (popup blockers punish a slow click handler).
    loadFirebaseAuth(config).catch(() => undefined);
  }, [config]);

  if (providers.length === 0) return <Alert tone="info">{t('errors.providerUnavailable')}</Alert>;

  const signIn = async (provider: FirebaseProvider) => {
    setError(null);
    setBusy(provider);
    let leaving = false;
    try {
      let idToken: string;
      try {
        idToken = await firebaseIdToken(config, provider, locale);
      } catch (popupError) {
        const code = firebasePopupError(popupError);
        if (code !== 'cancelled') setError(t(`errors.${code === 'popup_blocked' ? 'popupBlocked' : 'providerUnavailable'}`));
        return;
      }
      const res = await postAuth<{ redirect?: string; code?: string }>('/api/auth/firebase', { id_token: idToken, next, locale });
      if (res.ok && res.data.redirect) {
        leaving = true;
        window.location.assign(res.data.redirect);
        return;
      }
      setError(t(`errors.${authErrorKey(res.data.code)}`));
    } catch {
      setError(t('errors.providerUnavailable'));
    } finally {
      // Stay busy while the browser navigates away, so a second click cannot start another popup.
      if (!leaving) setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {providers.includes('google') ? (
        <Button type="button" variant="secondary" size="lg" loading={busy === 'google'} disabled={busy !== null} onClick={() => void signIn('google')}>
          <GoogleMark />
          {t('providers.google')}
        </Button>
      ) : null}
      {providers.includes('apple') ? (
        <Button type="button" variant="secondary" size="lg" loading={busy === 'apple'} disabled={busy !== null} onClick={() => void signIn('apple')}>
          <AppleMark />
          {t('providers.apple')}
        </Button>
      ) : null}
    </div>
  );
}
