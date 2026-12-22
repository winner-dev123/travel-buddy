import type { MetadataRoute } from 'next';

/** PWA manifest (brief §1). Offline asset caching for guides arrives with the audio guides phase. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Travel Buddy',
    short_name: 'Travel Buddy',
    description: 'Discover places, plan trips and connect with travelers worldwide.',
    start_url: '/feed',
    scope: '/',
    display: 'standalone',
    background_color: '#fceee4',
    theme_color: '#d4006e',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
