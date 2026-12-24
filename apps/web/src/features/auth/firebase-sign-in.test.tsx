import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as FirebasePopup from './firebase-popup';

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string) => `${ns}.${key}`,
  useLocale: () => 'fr',
}));

const firebaseIdToken = vi.fn();
vi.mock('./firebase-popup', async (importOriginal) => ({
  ...(await importOriginal<typeof FirebasePopup>()),
  loadFirebaseAuth: vi.fn(async () => ({})),
  firebaseIdToken: (...args: unknown[]) => firebaseIdToken(...args),
}));
const postAuth = vi.fn();
vi.mock('@/lib/api-browser', () => ({ postAuth: (...args: unknown[]) => postAuth(...args) }));

const { FirebaseSignIn } = await import('./firebase-sign-in');

const config = { apiKey: 'AIza-test', authDomain: 'travel-buddy-tb.firebaseapp.com', projectId: 'travel-buddy-tb' };
const assign = vi.fn();

describe('FirebaseSignIn', () => {
  beforeEach(() => {
    firebaseIdToken.mockReset();
    postAuth.mockReset();
    assign.mockReset();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign } });
  });

  it('offers only the providers the platform enables', () => {
    render(<FirebaseSignIn config={config} providers={['google']} next="/feed" />);
    expect(screen.getByRole('button', { name: /auth\.providers\.google/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /auth\.providers\.apple/ })).toBeNull();
  });

  it('hands the ID token to the BFF and follows its redirect', async () => {
    firebaseIdToken.mockResolvedValue('firebase-id-token');
    postAuth.mockResolvedValue({ ok: true, status: 200, data: { redirect: '/fr/onboarding' } });
    render(<FirebaseSignIn config={config} providers={['google']} next="/trips" />);
    fireEvent.click(screen.getByRole('button', { name: /auth\.providers\.google/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/fr/onboarding'));
    expect(firebaseIdToken).toHaveBeenCalledWith(config, 'google', 'fr');
    expect(postAuth).toHaveBeenCalledWith('/api/auth/firebase', { id_token: 'firebase-id-token', next: '/trips', locale: 'fr' });
  });

  it('says nothing when the user closes the popup', async () => {
    firebaseIdToken.mockRejectedValue({ code: 'auth/popup-closed-by-user' });
    render(<FirebaseSignIn config={config} providers={['google']} next="/feed" />);
    fireEvent.click(screen.getByRole('button', { name: /auth\.providers\.google/ }));
    await waitFor(() => expect((screen.getByRole('button', { name: /auth\.providers\.google/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(postAuth).not.toHaveBeenCalled();
  });

  it('explains a blocked popup and a platform refusal', async () => {
    firebaseIdToken.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    render(<FirebaseSignIn config={config} providers={['google']} next="/feed" />);
    fireEvent.click(screen.getByRole('button', { name: /auth\.providers\.google/ }));
    expect(await screen.findByText('auth.errors.popupBlocked')).toBeTruthy();

    firebaseIdToken.mockResolvedValueOnce('firebase-id-token');
    postAuth.mockResolvedValueOnce({ ok: false, status: 403, data: { code: 'age_restricted' } });
    fireEvent.click(screen.getByRole('button', { name: /auth\.providers\.google/ }));
    expect(await screen.findByText('auth.errors.ageRestricted')).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});
