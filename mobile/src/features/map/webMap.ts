/**
 * What every in-app map page shares (ADR-0030, ADR-0037): MapLibre GL JS pinned on jsDelivr and
 * checked with Subresource Integrity, OpenFreeMap vector tiles (free, keyless, OpenStreetMap
 * data), and a Content-Security-Policy that lets the page reach only those two hosts. A page over
 * a downloaded map region (ADR-0041) instead carries MapLibre, PMTiles and the style inline and
 * reaches no host at all.
 */

import { PMTILES_SCRIPT } from './vendor/pmtiles';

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
/** One paint override for a layer of the OpenFreeMap style: [layer id, property, value]. */
export type PaintOverride = [string, string, string | number];

const DARK_LAND = '#22232a';
const DARK_WATER = '#132a3b';
const DARK_GREEN = '#1d2b23';
const DARK_ROAD = '#3a3b44';
const DARK_ROAD_MAJOR = '#4a4b55';
const DARK_LABEL = '#c9cad2';
const DARK_HALO = '#111216';

/**
 * Colours over the map style. OpenFreeMap's dark style is near-black land on near-black water
 * with dim labels, hard to read on a phone: the dark scheme gets charcoal land, deep-blue water,
 * green parks, lighter roads and borders and bright labels, still dark enough for the gold pins
 * to stand out. The light scheme only takes the app's background as land.
 */
export function mapPaint(scheme: 'light' | 'dark', background: string): PaintOverride[] {
  if (scheme === 'light') return [['background', 'background-color', background]];
  const fills: [string, string][] = [
    ['background', DARK_LAND],
    ['landcover_ice_shelf', DARK_LAND],
    ['landcover_glacier', '#2a2c33'],
    ['landuse_residential', '#25262d'],
    ['landcover_wood', DARK_GREEN],
    ['landuse_park', DARK_GREEN],
    ['water', DARK_WATER],
    ['building', '#2b2c34'],
    ['aeroway-area', '#2b2c34'],
    ['road_area_pier', DARK_LAND],
  ];
  const lines: [string, string][] = [
    ['waterway', DARK_WATER],
    ['road_pier', DARK_LAND],
    ['aeroway-taxiway', DARK_ROAD],
    ['aeroway-runway', DARK_ROAD],
    ['highway_path', '#33343c'],
    ['highway_minor', DARK_ROAD],
    ['highway_major_inner', DARK_ROAD_MAJOR],
    ['highway_major_subtle', DARK_ROAD_MAJOR],
    ['highway_motorway_inner', '#565761'],
    ['highway_motorway_subtle', DARK_ROAD_MAJOR],
    ['highway_major_casing', 'rgba(95,96,108,0.8)'],
    ['highway_motorway_casing', 'rgba(95,96,108,0.8)'],
    ['aeroway-runway-casing', 'rgba(95,96,108,0.8)'],
    ['railway', '#41424b'],
    ['railway_minor', '#41424b'],
    ['railway_transit', '#41424b'],
    ['railway_dashline', DARK_LAND],
    ['railway_minor_dashline', DARK_LAND],
    ['railway_transit_dashline', DARK_LAND],
    ['boundary_state', '#3f4049'],
    ['boundary_country_z0-4', '#7d7e8a'],
    ['boundary_country_z5-', '#7d7e8a'],
  ];
  const places = ['other', 'suburb', 'village', 'town', 'city', 'city_large', 'state'];
  const countries = ['other', 'minor', 'major'];
  const labels: PaintOverride[] = [
    ...places.map((p): PaintOverride => [`place_${p}`, 'text-color', DARK_LABEL]),
    ...countries.map((c): PaintOverride => [`place_country_${c}`, 'text-color', '#ddd6bd']),
    ['highway_name_other', 'text-color', '#8f909b'],
    ['highway_name_motorway', 'text-color', '#a0a1ab'],
    ['water_name', 'text-color', '#7fa3bd'],
  ];
  const halos: PaintOverride[] = labels.flatMap(([id]): PaintOverride[] => [
    [id, 'text-halo-color', DARK_HALO],
    [id, 'text-halo-width', 1.2],
  ]);
  return [
    ...fills.map(([id, color]): PaintOverride => [
      id,
      id === 'background' ? 'background-color' : 'fill-color',
      color,
    ]),
    ...lines.map(([id, color]): PaintOverride => [id, 'line-color', color]),
    ...labels,
    ...halos,
  ];
}

/** Page script: applies `CONFIG.paint` once the style has loaded (unknown layers are skipped). */
export const APPLY_PAINT_JS = `function applyPaint(map, paint) {
    (paint || []).forEach(function (o) {
      try { if (map.getLayer(o[0])) map.setPaintProperty(o[0], o[1], o[2]); } catch (e) {}
    });
  }`;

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

/**
 * The CSP of a page drawing a downloaded map region (ADR-0041): everything is inline, from the
 * signed pack and the app, and the page can't reach any host at all. Tiles and glyphs come from
 * the app over the WebView bridge.
 */
export const OFFLINE_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "connect-src 'none'",
  'img-src data: blob:',
  'worker-src blob:',
  'child-src blob:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** Inline text that can't end its <script> or <style> element early. */
export function inlineCode(code: string, tag: 'script' | 'style'): string {
  return code.replace(new RegExp(`</${tag}`, 'gi'), `<\\/${tag}`);
}

/**
 * The renderer and its stylesheet from a downloaded map pack, inline: `<head>` lines of an
 * offline page and the script tags that load MapLibre and PMTiles (ADR-0041).
 */
export function offlinePageParts(renderer: { script: string; stylesheet: string }): {
  head: string;
  scripts: string;
} {
  return {
    head: `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="${OFFLINE_CONTENT_SECURITY_POLICY}">
<meta name="referrer" content="no-referrer">
<style>${inlineCode(renderer.stylesheet, 'style')}</style>`,
    scripts: `<script>${inlineCode(renderer.script, 'script')}</script>
<script>${inlineCode(PMTILES_SCRIPT, 'script')}</script>`,
  };
}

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
