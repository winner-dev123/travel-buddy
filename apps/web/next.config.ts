import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const here = path.dirname(fileURLToPath(import.meta.url));
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');
const isProd = process.env.APP_ENV === 'production' || process.env.APP_ENV === 'staging';

/**
 * Headers for every response. The CSP and Cross-Origin-Opener-Policy are set per page request in
 * src/proxy.ts (the Firebase login popup needs `same-origin-allow-popups` there).
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)' },
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] : []),
];

const mediaHost = process.env.NEXT_PUBLIC_MEDIA_HOST;

/**
 * Catalogue photos the platform proxies from Wikimedia Commons (destination covers fall back to
 * `GET /v1/destinations/{id}/photos/0?size=medium`, WebP, attribution in the MediaRef). Only that
 * path and that exact query are allowed, so the optimizer cannot be pointed at other API URLs.
 */
function apiPhotoPattern(): { protocol: 'https'; hostname: string; pathname: string; search: string } | null {
  try {
    const url = new URL(process.env.API_BASE_URL ?? '');
    return url.protocol === 'https:' ? { protocol: 'https', hostname: url.hostname, pathname: '/v1/destinations/**', search: '?size=medium' } : null;
  } catch {
    return null;
  }
}
const apiPhotos = apiPhotoPattern();

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(here, '../..'),
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: [
    '@travelbuddy/ui',
    '@travelbuddy/api-client',
    '@travelbuddy/domain-types',
    '@travelbuddy/validation',
    '@travelbuddy/i18n',
  ],
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [...(mediaHost ? [{ protocol: 'https' as const, hostname: mediaHost }] : []), ...(apiPhotos ? [apiPhotos] : [])],
  },
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
  // The production build type-checks app code only. Tests are checked by `npm run typecheck` and
  // CI, which have the repo-root test tooling; hosts that install only this workspace (Vercel) don't.
  typescript: { tsconfigPath: 'tsconfig.build.json' },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/api/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
    ];
  },
};

export default withNextIntl(nextConfig);
