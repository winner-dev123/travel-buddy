import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { env } from '@/server/env';
import {
  completeIdpSignIn,
  firebaseTokenExpiry,
  guardPost,
  jsonRedirect,
  noStore,
  platformProblem,
  problem,
} from '@/server/platform-signin';
import { safeNextPath } from '@/server/safe-redirect';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  id_token: z.string().min(100).max(8192),
  next: z.string().max(2048).optional(),
  locale: z.string().max(10).optional(),
});

/**
 * Firebase Auth hand-off (ADR-0028). The login/register pages sign in with Google or Apple in a
 * Firebase popup, sign straight back out of Firebase in the browser, and post the ID token here
 * (same-origin, double-submit CSRF). The token is exchanged for a platform session
 * (`POST /v1/auth/login`, which verifies it), or kept for the finish-registration step when the
 * identity is new. Only the platform session cookie reaches the browser.
 */
export async function POST(request: NextRequest) {
  const e = env();
  if (e.identityProvider !== 'firebase' || !e.firebase) return noStore(new NextResponse(null, { status: 404 }));
  const guard = await guardPost(request, bodySchema);
  if ('response' in guard) return guard.response;
  const { id_token: idToken, next, locale } = guard.body;

  const expiresAt = firebaseTokenExpiry(idToken, e.firebase.projectId);
  if (expiresAt === null) return problem(401, 'identity_rejected');

  try {
    return await completeIdpSignIn(
      request,
      null,
      { accessToken: idToken, expiresAt },
      { next: safeNextPath(next), locale: locale ?? 'en' },
      jsonRedirect,
    );
  } catch (error) {
    return platformProblem(error);
  }
}
