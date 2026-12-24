// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildCsp, firebaseCspExtra } from '@/lib/csp';
import { parseEnv } from './env-core';

const BASE = {
  APP_ENV: 'production',
  API_BASE_URL: 'https://api.example.com',
  SESSION_SECRET: 's'.repeat(40),
  NEXT_PUBLIC_MAP_STYLE_URL: 'https://tiles.example.com/style.json',
  TB_IDENTITY_PROVIDER: 'firebase',
  FIREBASE_API_KEY: `AIza${'A1b2_-'.repeat(5)}abcde`,
  FIREBASE_PROJECT_ID: 'travel-buddy-tb',
};

describe('Firebase identity adapter environment (ADR-0028)', () => {
  it('accepts the public web config and derives the auth domain', () => {
    const e = parseEnv(BASE);
    expect(e.identityProvider).toBe('firebase');
    expect(e.firebase).toEqual({ apiKey: BASE.FIREBASE_API_KEY, authDomain: 'travel-buddy-tb.firebaseapp.com', projectId: 'travel-buddy-tb' });
    expect(e.supabase).toBeNull();
  });

  it('requires the API key and project id', () => {
    expect(() => parseEnv({ ...BASE, FIREBASE_API_KEY: undefined })).toThrow(/FIREBASE_API_KEY and FIREBASE_PROJECT_ID/);
    expect(() => parseEnv({ ...BASE, FIREBASE_PROJECT_ID: '' })).toThrow(/FIREBASE_API_KEY and FIREBASE_PROJECT_ID/);
  });

  it('refuses anything that is not a browser API key (for example a service-account JSON)', () => {
    expect(() => parseEnv({ ...BASE, FIREBASE_API_KEY: '{"type":"service_account","private_key":"…"}' })).toThrow(/public Firebase web API key/);
  });

  it('refuses an auth domain that is not a bare host', () => {
    expect(() => parseEnv({ ...BASE, FIREBASE_AUTH_DOMAIN: 'https://evil.example/path' })).toThrow(/bare host name/);
    expect(parseEnv({ ...BASE, FIREBASE_AUTH_DOMAIN: 'Login.Example.com' }).firebase?.authDomain).toBe('login.example.com');
  });
});

describe('Content-Security-Policy for the Firebase popup', () => {
  it('keeps frames and third-party scripts off by default', () => {
    const csp = buildCsp('n0nce', false, { connect: [] });
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("script-src 'self' 'nonce-n0nce'");
    expect(csp).not.toContain('googleapis');
  });

  it('allows exactly the Firebase auth frame, script loader and endpoints when asked', () => {
    const extra = firebaseCspExtra('travel-buddy-tb.firebaseapp.com');
    const csp = buildCsp('n0nce', false, { ...extra, connect: ['https://tiles.example.com', ...extra.connect] });
    expect(csp).toContain('frame-src https://travel-buddy-tb.firebaseapp.com;');
    expect(csp).toContain("script-src 'self' 'nonce-n0nce' https://apis.google.com");
    expect(csp).toContain("connect-src 'self' https://tiles.example.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
