/**
 * Content-Security-Policy builder for page responses (docs/web/08 §7), used by src/proxy.ts.
 * Nonce-based scripts on dynamic routes; `'unsafe-inline'` only on statically generated pages.
 */
export interface CspExtra {
  connect: string[];
  script?: string[];
  frame?: string[];
}

/** What Firebase Auth's popup sign-in needs on the page that starts it. */
export function firebaseCspExtra(authDomain: string): Required<CspExtra> {
  return {
    script: ['https://apis.google.com'],
    frame: [`https://${authDomain}`],
    connect: ['https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'],
  };
}

export function buildCsp(nonce: string | null, isDevLike: boolean, extra: CspExtra): string {
  const devEval = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '';
  const scriptHosts = extra.script?.length ? ` ${extra.script.join(' ')}` : '';
  const scriptSrc = nonce ? `'self' 'nonce-${nonce}'${scriptHosts}${devEval}` : `'self' 'unsafe-inline'${scriptHosts}${devEval}`;
  const connect = ["'self'", ...extra.connect, ...(process.env.NODE_ENV === 'development' ? ['ws://localhost:*', 'ws://127.0.0.1:*'] : [])];
  const frameSrc = extra.frame?.length ? extra.frame.join(' ') : "'none'";
  return [
    `default-src 'self'`,
    `script-src ${scriptSrc}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob: https:`,
    `font-src 'self' data:`,
    `connect-src ${connect.join(' ')}`,
    `worker-src 'self' blob:`,
    `media-src 'self' blob: https:`,
    `frame-src ${frameSrc}`,
    `frame-ancestors 'none'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    ...(isDevLike ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}
