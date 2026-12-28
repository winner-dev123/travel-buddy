// req: AUTH-001, AUTH-002, AUTH-003, AUTH-005
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { i18n } from '@/i18n';

import SignIn from '../app/(auth)/sign-in';

const mockApi = { get: jest.fn(), post: jest.fn(), newIdempotencyKey: jest.fn(() => 'k1') };
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
const mockOpenBrowser = jest.fn();
const mockExchange = jest.fn();
const mockFetch = jest.fn();
let mockGoogleClientId: string | null = null;
const mockGoogle = {
  configure: jest.fn(),
  hasPlayServices: jest.fn(async () => true),
  signIn: jest.fn(),
  signOut: jest.fn(async () => null),
};

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), getApiClient: () => mockApi }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('@/config/env', () => ({
  ...jest.requireActual('@/config/env'),
  getIdentityProviderKind: () => 'firebase',
  getFirebaseConfig: () => ({ apiKey: 'AIzaSyA-test_key_0123456789abcdefghijkl' }),
  getGoogleWebClientId: () => mockGoogleClientId,
  // Tests run as iOS: the iPhone client is set whenever the web client is.
  getGoogleIosClientId: () =>
    mockGoogleClientId && '1234567890-iosclient.apps.googleusercontent.com',
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: mockGoogle,
  isSuccessResponse: (response: { type: string }) => response.type === 'success',
  isErrorWithCode: () => false,
  statusCodes: { SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED' },
}));
jest.mock('expo-apple-authentication', () => ({
  isAvailableAsync: async () => false,
  signInAsync: jest.fn(),
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
}));
jest.mock('@/auth/session', () => ({
  ...jest.requireActual('@/auth/session'),
  exchangeIdToken: (...args: unknown[]) => mockExchange(...args),
}));
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(),
  openBrowserAsync: (...args: unknown[]) => mockOpenBrowser(...args),
}));

function token(emailVerified: boolean): string {
  const part = (value: unknown) => globalThis.btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${part({ alg: 'RS256' })}.${part({ sub: 'u1', email_verified: emailVerified })}.sig`;
}

function firebase(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** The Identity Toolkit methods the screen called, in order. */
function methods(): string[] {
  return mockFetch.mock.calls.map(
    ([url]) =>
      String(url)
        .split(/\/v[12]\//)[1]
        ?.split('?')[0] ?? '',
  );
}

async function renderSignIn() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <SignIn />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockGoogleClientId = null;
  await i18n.changeLanguage('en');
  globalThis.fetch = mockFetch as unknown as typeof fetch;
  mockApi.get.mockResolvedValue({
    legal: {},
    support: { email: 'support@travelbuddy.app', url: null },
    update_required: false,
    min_supported_version: '1.0.0',
    auth_providers: ['google', 'apple'],
    password_reset_url: 'https://travelbuddy.app/forgot-password',
  });
});

it('signs in with Firebase and exchanges the ID token', async () => {
  const idToken = token(true);
  mockFetch.mockResolvedValueOnce(firebase(200, { idToken }));
  mockExchange.mockResolvedValue({ kind: 'signed_in', me: { onboarding_completed: true } });
  await renderSignIn();
  await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'ana@example.com');
  await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'secret-pw');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));

  await waitFor(() => expect(mockExchange).toHaveBeenCalledWith(mockApi, idToken));
  expect(methods()).toEqual(['accounts:signInWithPassword']);
  expect(mockRouter.replace).toHaveBeenCalled();
  // No Google client ID in this build and no Apple on the device: no social buttons, whatever
  // the API lists.
  expect(screen.queryByTestId('sign-in-google')).toBeNull();
  expect(screen.queryByTestId('sign-in-apple')).toBeNull();
});

it('offers to resend the confirmation for an unconfirmed email', async () => {
  mockFetch
    .mockResolvedValueOnce(firebase(200, { idToken: token(false) }))
    .mockResolvedValueOnce(firebase(200, { idToken: token(false) }))
    .mockResolvedValueOnce(firebase(200, {}));
  await renderSignIn();
  await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'ana@example.com');
  await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'secret-pw');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));

  expect(await screen.findByText('Confirm your email first. We sent you a link.')).toBeTruthy();
  expect(mockExchange).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('sign-in-resend'));
  expect(await screen.findByTestId('sign-in-info')).toBeTruthy();
  expect(methods()).toEqual([
    'accounts:signInWithPassword',
    'accounts:signInWithPassword',
    'accounts:sendOobCode',
  ]);
});

it('sends the password reset email from the app instead of opening the web page', async () => {
  mockFetch.mockResolvedValueOnce(firebase(200, { email: 'ana@example.com' }));
  await renderSignIn();
  await fireEvent.press(screen.getByTestId('sign-in-forgot-password'));
  expect(screen.getByText('Enter your email first.')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'ana@example.com');
  await fireEvent.press(screen.getByTestId('sign-in-forgot-password'));
  expect(
    await screen.findByText(
      'If an account exists for this email, we sent a link to reset your password.',
    ),
  ).toBeTruthy();
  expect(methods()).toEqual(['accounts:sendOobCode']);
  expect(JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body))).toEqual({
    requestType: 'PASSWORD_RESET',
    email: 'ana@example.com',
  });
  expect(mockOpenBrowser).not.toHaveBeenCalled();
});

it('creates an account and asks to confirm the email', async () => {
  mockFetch
    .mockResolvedValueOnce(firebase(200, { idToken: token(false) }))
    .mockResolvedValueOnce(firebase(200, {}));
  await renderSignIn();
  await fireEvent.press(screen.getByTestId('sign-in-switch-mode'));
  await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'new@example.com');
  await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'short');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));
  expect(screen.getByText('Choose a stronger password.')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'long-enough-pw');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));
  expect(await screen.findByTestId('sign-in-info')).toBeTruthy();
  expect(methods()).toEqual(['accounts:signUp', 'accounts:sendOobCode']);
  expect(screen.getByTestId('sign-in-resend')).toBeTruthy();
});

it('continues with Google through Firebase when the build supports it', async () => {
  mockGoogleClientId = '1234567890-abcdef.apps.googleusercontent.com';
  const idToken = token(true);
  mockGoogle.signIn.mockResolvedValue({ type: 'success', data: { idToken: 'google-jwt' } });
  mockFetch.mockResolvedValueOnce(firebase(200, { idToken }));
  mockExchange.mockResolvedValue({ kind: 'signed_in', me: { onboarding_completed: true } });
  await renderSignIn();

  await fireEvent.press(await screen.findByTestId('sign-in-google'));
  await waitFor(() => expect(mockExchange).toHaveBeenCalledWith(mockApi, idToken));
  expect(methods()).toEqual(['accounts:signInWithIdp']);
  expect(screen.queryByTestId('sign-in-apple')).toBeNull(); // not available on this device
});

it('explains when the Google email already signs in another way', async () => {
  mockGoogleClientId = '1234567890-abcdef.apps.googleusercontent.com';
  mockGoogle.signIn.mockResolvedValue({ type: 'success', data: { idToken: 'google-jwt' } });
  mockFetch.mockResolvedValueOnce(firebase(200, { needConfirmation: true }));
  await renderSignIn();

  await fireEvent.press(await screen.findByTestId('sign-in-google'));
  expect(
    await screen.findByText('This email already signs in another way. Use that method.'),
  ).toBeTruthy();
  expect(mockExchange).not.toHaveBeenCalled();
});

const CHALLENGE = {
  mfaPendingCredential: 'pending-1',
  mfaInfo: [{ mfaEnrollmentId: 'totp-1', displayName: 'Phone', totpInfo: {} }],
};

it('asks for the authenticator code when the account uses two-step verification', async () => {
  const idToken = token(true);
  mockFetch
    .mockResolvedValueOnce(firebase(200, CHALLENGE))
    .mockResolvedValueOnce(firebase(400, { error: { code: 400, message: 'INVALID_CODE' } }))
    .mockResolvedValueOnce(firebase(200, { idToken }));
  mockExchange.mockResolvedValue({ kind: 'signed_in', me: { onboarding_completed: true } });
  await renderSignIn();
  await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'owner@example.com');
  await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'new-password');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));

  expect(await screen.findByTestId('sign-in-second-factor')).toBeTruthy();
  expect(screen.getByText('Two-step verification')).toBeTruthy();
  expect(screen.queryByTestId('sign-in-error')).toBeNull();
  expect(screen.queryByTestId('sign-in-password')).toBeNull();

  // Too short: checked before asking Firebase.
  await fireEvent.changeText(screen.getByTestId('sign-in-code'), '123');
  await fireEvent.press(screen.getByTestId('sign-in-verify-code'));
  expect(await screen.findByTestId('sign-in-error')).toHaveTextContent(/That code didn't work/);
  expect(mockFetch).toHaveBeenCalledTimes(1);

  // Wrong code: stay on the code step.
  await fireEvent.changeText(screen.getByTestId('sign-in-code'), '111 111');
  await fireEvent.press(screen.getByTestId('sign-in-verify-code'));
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  expect(await screen.findByTestId('sign-in-error')).toHaveTextContent(/That code didn't work/);
  expect(screen.getByTestId('sign-in-second-factor')).toBeTruthy();

  await fireEvent.changeText(screen.getByTestId('sign-in-code'), '654321');
  await fireEvent.press(screen.getByTestId('sign-in-verify-code'));
  await waitFor(() => expect(mockExchange).toHaveBeenCalledWith(mockApi, idToken));
  expect(methods()).toEqual([
    'accounts:signInWithPassword',
    'accounts/mfaSignIn:finalize',
    'accounts/mfaSignIn:finalize',
  ]);
  expect(String(mockFetch.mock.calls[2]?.[0])).toContain(
    'https://identitytoolkit.googleapis.com/v2/accounts/mfaSignIn:finalize?key=',
  );
  expect(JSON.parse(String(mockFetch.mock.calls[2]?.[1]?.body))).toEqual({
    mfaPendingCredential: 'pending-1',
    mfaEnrollmentId: 'totp-1',
    totpVerificationInfo: { verificationCode: '654321' },
  });
  expect(mockRouter.replace).toHaveBeenCalled();
});

it('starts over when the two-step challenge has expired', async () => {
  mockFetch
    .mockResolvedValueOnce(firebase(200, CHALLENGE))
    .mockResolvedValueOnce(
      firebase(400, { error: { code: 400, message: 'INVALID_MFA_PENDING_CREDENTIAL' } }),
    );
  await renderSignIn();
  await fireEvent.changeText(screen.getByTestId('sign-in-email'), 'owner@example.com');
  await fireEvent.changeText(screen.getByTestId('sign-in-password'), 'new-password');
  await fireEvent.press(screen.getByTestId('sign-in-submit'));
  await fireEvent.changeText(await screen.findByTestId('sign-in-code'), '654321');
  await fireEvent.press(screen.getByTestId('sign-in-verify-code'));

  expect(await screen.findByText('That took too long. Sign in again.')).toBeTruthy();
  expect(screen.queryByTestId('sign-in-second-factor')).toBeNull();
  expect(screen.getByTestId('sign-in-password')).toBeTruthy();
  expect(mockExchange).not.toHaveBeenCalled();
});

it('asks for the authenticator code after Google too', async () => {
  mockGoogleClientId = '1234567890-abcdef.apps.googleusercontent.com';
  const idToken = token(true);
  mockGoogle.signIn.mockResolvedValue({ type: 'success', data: { idToken: 'google-jwt' } });
  mockFetch
    .mockResolvedValueOnce(firebase(200, CHALLENGE))
    .mockResolvedValueOnce(firebase(200, { idToken }));
  mockExchange.mockResolvedValue({ kind: 'signed_in', me: { onboarding_completed: true } });
  await renderSignIn();

  await fireEvent.press(await screen.findByTestId('sign-in-google'));
  await fireEvent.changeText(await screen.findByTestId('sign-in-code'), '654321');
  await fireEvent.press(screen.getByTestId('sign-in-verify-code'));
  await waitFor(() => expect(mockExchange).toHaveBeenCalledWith(mockApi, idToken));
  expect(methods()).toEqual(['accounts:signInWithIdp', 'accounts/mfaSignIn:finalize']);
});
