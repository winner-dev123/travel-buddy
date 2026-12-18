/**
 * What every in-app map page shares (ADR-0030, ADR-0037): MapLibre GL JS pinned on jsDelivr and
 * checked with Subresource Integrity, OpenFreeMap vector tiles (free, keyless, OpenStreetMap
 * data), and a Content-Security-Policy that lets the page reach only those two hosts.
 */

export const MAPLIBRE_VERSION = '5.24.0';
const CDN = `https://cdn.jsdelivr.net/npm/maplibre-gl@${MAPLIBRE_VERSION}/dist`;
export const MAPLIBRE_SCRIPT = {
  url: `${CDN}/maplibre-gl.js`,
  integrity: 'sha384-5+cfbwT0iiub6VsQAdn6yz16nr6sDiQoHx6tm4O8OVYXHYOxcffFmCJBL0dgdvGp',
};
export const MAPLIBRE_STYLESHEET = {
  url: `${CDN}/maplibre-gl.css`,
  integrity: 'sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK',
};
export const TILE_HOST = 'https://tiles.openfreemap.org';
/** OpenFreeMap styles: free, keyless, OpenStreetMap data (attribution shown by the map). */
export const MAP_STYLES = {
  dark: `${TILE_HOST}/styles/dark`,
  light: `${TILE_HOST}/styles/positron`,
} as const;
/** A page reports `error` when the map hasn't drawn after this long (offline, no WebGL). */
export const LOAD_TIMEOUT_MS = 20000;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://cdn.jsdelivr.net",
  "style-src 'unsafe-inline' https://cdn.jsdelivr.net",
  `connect-src ${TILE_HOST}`,
  'img-src https: data: blob:',
  'worker-src blob:',
  'child-src blob:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** `<head>` lines every map page starts with: viewport, CSP, no referrer, MapLibre's CSS. */
export const PAGE_HEAD = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">
<meta name="referrer" content="no-referrer">
<link rel="stylesheet" href="${MAPLIBRE_STYLESHEET.url}" integrity="${MAPLIBRE_STYLESHEET.integrity}" crossorigin="anonymous">`;

/** MapLibre's script tag. */
export const MAPLIBRE_TAG = `<script src="${MAPLIBRE_SCRIPT.url}" integrity="${MAPLIBRE_SCRIPT.integrity}" crossorigin="anonymous"></script>`;

/** "r,g,b" for a #rgb or #rrggbb colour, for `rgba(var(--x-rgb), a)` in CSS. */
export function rgb(hex: string): string {
  const value = hex.replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((c) => c + c)
          .join('')
      : value;
  const n = parseInt(full.slice(0, 6), 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}

/** JSON that is safe inside an inline <script>. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/** JavaScript for `WebView.injectJavaScript`: hands one command to the page's `tbMap`. */
export function commandScript(command: unknown): string {
  return `window.tbMap&&window.tbMap.apply(${JSON.stringify(command)});true;`;
}

/** A page message as an object with a string `type`, or null for anything else. */
export function parseMessageObject(data: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const message = value as Record<string, unknown>;
  return typeof message.type === 'string' ? message : null;
}

/** A map id sent back by a page: a short non-empty string. */
export function isMapId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64;
}
