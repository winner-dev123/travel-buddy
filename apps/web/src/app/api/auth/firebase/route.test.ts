// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@travelbuddy/api-client';

const PROJECT = 'travel-buddy-tb';
const SECRET = 's'.repeat(40);
const login = vi.fn();
const register = vi.fn();
let provider: 'firebase' | 'supabase' = 'firebase';

vi.mock('@/server/env', () => ({
  env: () => ({
    identityProvider: provider,
    firebase: provider === 'firebase' ? { apiKey: `AIza${'x'.repeat(35)}`, authDomain: `${PROJECT}.firebaseapp.com`, projectId: PROJECT } : null,
    sessionSecret: SECRET,
    secureCookies: false,
    siteUrl: 'http://localhost',
  }),
}));
vi.mock('@/server/platform', () => ({ serverApi: async () => ({ auth: { login, register } }) }));

const { POST } = await import('./route');

function idToken(claims: Record<string, unknown>): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'RS256', kid: 'k1' })}.${part(claims)}.${'sig'.repeat(40)}`;
}
const validToken = (over: Record<string, unknown> = {}) =>
  idToken({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'uid-1', exp: Math.floor(Date.now() / 1000) + 3600, ...over });

function request(body: object, csrf = 'csrf-token') {
  return new NextRequest('http://localhost/api/auth/firebase', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin: 'http://localhost', 'x-csrf-token': csrf, cookie: 'tb_csrf=csrf-token' },
  });
}

const authResult = (onboarded = true) => ({
  tokens: {
    access_token: 'platform-at',
    access_token_expires_at: new Date(Date.now() + 900_000).toISOString(),
    refresh_token: 'platform-rt',
    refresh_token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    session_id: 'sid-1',
  },
  user: { account: { id: 'user-1' }, roles: [], onboarding_completed: onboarded, preferences: { ui_locale: 'en' } },
});

describe('POST /api/auth/firebase', () => {
  beforeEach(() => {
    provider = 'firebase';
    login.mockReset();
    register.mockReset();
  });

  it('exchanges a Firebase ID token for the platform session cookie', async () => {
    login.mockResolvedValue(authResult());
    const res = await POST(request({ id_token: validToken(), next: '/trips', locale: 'en' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ redirect: '/trips' });
    expect(login).toHaveBeenCalledWith({ id_token: expect.any(String), client: 'web' });
    expect(res.cookies.get('tb_session')?.value).toBeTruthy();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('sends a new identity to finish registration, keeping the token only in a sealed cookie', async () => {
    login.mockRejectedValue(new ApiError({ type: 'about:blank', title: 'not_found', status: 404, code: 'not_found' }));
    const token = validToken();
    const res = await POST(request({ id_token: token, next: '/feed', locale: 'pt-BR' }));
    const body = (await res.json()) as { redirect: string };
    expect(body.redirect).toBe('/pt-br/complete-registration?next=%2Ffeed');
    const pending = res.cookies.get('tb_idp_pending')?.value ?? '';
    expect(pending).toBeTruthy();
    expect(pending).not.toContain(token);
    expect(res.cookies.get('tb_session')).toBeUndefined();
    expect(register).not.toHaveBeenCalled();
  });

  it('refuses tokens of another project, expired tokens and garbage before calling the platform', async () => {
    for (const token of [
      validToken({ aud: 'someone-else' }),
      validToken({ iss: 'https://securetoken.google.com/someone-else' }),
      validToken({ exp: Math.floor(Date.now() / 1000) - 10 }),
      'x'.repeat(200),
    ]) {
      const res = await POST(request({ id_token: token }));
      expect(res.status).toBe(401);
      expect(((await res.json()) as { code: string }).code).toBe('identity_rejected');
    }
    expect(login).not.toHaveBeenCalled();
  });

  it('requires the CSRF token', async () => {
    const res = await POST(request({ id_token: validToken() }, 'wrong'));
    expect(res.status).toBe(403);
    expect(login).not.toHaveBeenCalled();
  });

  it('maps platform refusals to stable codes', async () => {
    login.mockRejectedValue(new ApiError({ type: 'about:blank', title: 'suspended', status: 403, code: 'account_suspended' }));
    const res = await POST(request({ id_token: validToken() }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('account_suspended');
  });

  it('does not exist unless the Firebase adapter is active', async () => {
    provider = 'supabase';
    const res = await POST(request({ id_token: validToken() }));
    expect(res.status).toBe(404);
  });
});
