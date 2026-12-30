/**
 * The places map page (GUIDE-001, ADR-0037): MapLibre GL JS with OpenFreeMap tiles in a WebView,
 * showing places as gold pins (numbered when they are stops of a day, otherwise with the glyph of
 * their category: a museum, a beach, a café) and, for an itinerary, a
 * dashed line joining the stops in order. A tap on a pin selects it; the app shows what it is.
 *
 * Same rules as the Companions map (ADR-0030): data reaches the page only through
 * `tbMap.apply(command)` as JSON, text is set with `textContent`, never parsed as HTML, and the
 * page can reach only the CDN and the tile server.
 *
 * Over a downloaded map region (ADR-0041) the page reaches nothing: MapLibre, PMTiles and the
 * style come inline from the pack, and the page asks the app for byte ranges of the archive
 * (`read`) and for glyphs (`glyphs`); the app answers through `tbMap.bytes(id, base64)`.
 * A walking route (GUIDE-003) is drawn as a solid gold line, unlike the dashed itinerary order.
 *
 * In pick mode (a travel itinerary's "drop a pin", ADR-0043) a tap on the map moves one pin there
 * and the page says where (`point`); the app rounds it before it leaves the device.
 */

import { PLACE_ICON_PATHS } from './placeIcons';
import {
  APPLY_PAINT_JS,
  commandScript,
  isMapId,
  LOAD_TIMEOUT_MS,
  MAP_STYLES,
  MAPLIBRE_TAG,
  offlinePageParts,
  PAGE_HEAD,
  parseMessageObject,
  mapPaint,
  rgb,
  scriptJson,
  type GeoPoint,
} from './webMap';

/** One place on the map. */
export interface PlacePin {
  id: string;
  lat: number;
  lng: number;
  /** Shown under the pin while it is selected. */
  title: string;
  /** Inside the pin: a stop's number ("1"), or null for a smaller pin. */
  badge: string | null;
  /** The category glyph of a pin without a number (`placeIcon`); none: a plain gold dot. */
  icon?: string | null;
  /** Read by screen readers inside the map, e.g. "2. Belém Tower". */
  label: string;
}

export type PlacesMapCommand =
  /** Replace what the map shows; `fit` moves the camera to show every pin. */
  | {
      type: 'show';
      pins: PlacePin[];
      /** Lines joining stops in order (one per day); not walking routes. */
      lines: GeoPoint[][];
      selectedId: string | null;
      fit: boolean;
      /** A walking route as [lng, lat] pairs (GeoJSON order), drawn solid; null: none. */
      route?: [number, number][] | null;
    }
  | { type: 'select'; id: string | null };

export type PlacesMapMessage =
  | { type: 'ready' }
  | { type: 'loaded' }
  | { type: 'error'; reason: string }
  /** A pin was tapped (its id), or the map itself (null: nothing selected). */
  | { type: 'select'; id: string | null }
  /** Offline map: bytes of the region archive (answered with `tbMap.bytes`). */
  | { type: 'read'; id: number; offset: number; length: number }
  /** Offline map: one glyph range of a font (answered with `tbMap.bytes`; null: none). */
  | { type: 'glyphs'; id: number; font: string; range: string }
  /** Pick mode: the map was tapped here. */
  | { type: 'point'; lat: number; lng: number };

/** A downloaded map region the page draws instead of the online tiles (ADR-0041). */
export interface OfflineMapAssets {
  /** MapLibre GL JS and its stylesheet, from the pack. */
  script: string;
  stylesheet: string;
  /** The style for the scheme, from the pack (its source is `pmtiles://region`). */
  style: Record<string, unknown>;
  /** West, south, east, north: the map can't be moved far outside. */
  bounds: [number, number, number, number];
  /** Labels in this language when the tiles have it (`name:<lang>`), else the local name. */
  language: string;
}

/** The longest byte range the page may ask for at once (a leaf directory or a few tiles). */
export const MAX_READ_BYTES = 8 * 1024 * 1024;

export interface PlacesMapPageOptions {
  scheme: 'light' | 'dark';
  colors: {
    background: string;
    primary: string;
    onPrimary: string;
    /** Text on `scrim`. */
    textPrimary: string;
    scrim: string;
  };
  reduceMotion: boolean;
  /** False for a still map (place detail): no panning, zooming or selecting. */
  interactive: boolean;
  /** Room kept free at the bottom when fitting pins, for a card over the map (px). */
  bottomInset: number;
  /** Draw a downloaded region instead of the online map (ADR-0041). */
  offline?: OfflineMapAssets | null;
  /** Pick mode: a tap drops the pin (starting at `initial`, if any) and posts `point`. */
  pick?: { initial: GeoPoint | null } | null;
}

export function placesCommandScript(command: PlacesMapCommand): string {
  return commandScript(command);
}

/** A message from the page, or null for anything unexpected. */
export function parsePlacesMapMessage(data: string): PlacesMapMessage | null {
  const message = parseMessageObject(data);
  if (!message) return null;
  switch (message.type) {
    case 'ready':
    case 'loaded':
      return { type: message.type };
    case 'error':
      return { type: 'error', reason: typeof message.reason === 'string' ? message.reason : '' };
    case 'select':
      if (message.id === null) return { type: 'select', id: null };
      return isMapId(message.id) ? { type: 'select', id: message.id } : null;
    case 'read': {
      const { id, offset, length } = message;
      if (
        !isRequestId(id) ||
        !Number.isSafeInteger(offset) ||
        (offset as number) < 0 ||
        !Number.isSafeInteger(length) ||
        (length as number) <= 0 ||
        (length as number) > MAX_READ_BYTES
      ) {
        return null;
      }
      return { type: 'read', id, offset: offset as number, length: length as number };
    }
    case 'glyphs': {
      const { id, font, range } = message;
      if (
        !isRequestId(id) ||
        typeof font !== 'string' ||
        font.length > 64 ||
        typeof range !== 'string' ||
        !/^\d{1,5}-\d{1,5}$/.test(range)
      ) {
        return null;
      }
      return { type: 'glyphs', id, font, range };
    }
    case 'point': {
      const { lat, lng } = message;
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
      ) {
        return null;
      }
      return { type: 'point', lat, lng };
    }
    default:
      return null;
  }
}

function isRequestId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

/** The style's label layers in the reader's language (`name:<lang>`), else the local name. */
export function localizeStyle(
  style: Record<string, unknown>,
  language: string,
): Record<string, unknown> {
  const lang = language.split('-')[0]?.toLowerCase() || 'en';
  const layers = Array.isArray(style.layers) ? (style.layers as Record<string, unknown>[]) : [];
  return {
    ...style,
    layers: layers.map((layer) => {
      const metadata = layer.metadata as Record<string, unknown> | undefined;
      if (!metadata?.['tb:label']) return layer;
      return {
        ...layer,
        layout: {
          ...(layer.layout as Record<string, unknown>),
          'text-field': ['coalesce', ['get', `name:${lang}`], ['get', 'name']],
        },
      };
    }),
  };
}

export function buildPlacesMapPage(options: PlacesMapPageOptions): string {
  const { colors, offline } = options;
  const [west, south, east, north] = offline?.bounds ?? [0, 0, 0, 0];
  // Some room around the region, so pins at its edge can still be centred.
  const padLng = (east - west) * 0.25;
  const padLat = (north - south) * 0.25;
  const config = {
    style: offline ? localizeStyle(offline.style, offline.language) : MAP_STYLES[options.scheme],
    offline: offline
      ? {
          maxBounds: [
            [west - padLng, south - padLat],
            [east + padLng, north + padLat],
          ],
          center: [(west + east) / 2, (south + north) / 2],
        }
      : null,
    paint: offline ? [] : mapPaint(options.scheme, colors.background),
    gold: colors.primary,
    reduceMotion: options.reduceMotion,
    interactive: options.interactive,
    bottomInset: Math.max(0, Math.round(options.bottomInset)),
    loadTimeoutMs: LOAD_TIMEOUT_MS,
    icons: PLACE_ICON_PATHS,
    pick: options.pick
      ? {
          initial: options.pick.initial
            ? [Number(options.pick.initial.lng), Number(options.pick.initial.lat)]
            : null,
        }
      : null,
  };
  const parts = offline ? offlinePageParts(offline) : { head: PAGE_HEAD, scripts: MAPLIBRE_TAG };
  return `<!doctype html>
<html lang="en">
<head>
${parts.head}
<style>
:root {
  --bg: ${colors.background};
  --gold: ${colors.primary};
  --gold-rgb: ${rgb(colors.primary)};
  --on-gold: ${colors.onPrimary};
  --text: ${colors.textPrimary};
  --scrim: ${colors.scrim};
}
html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--bg); }
body { font-family: system-ui, -apple-system, Roboto, sans-serif; -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; }
.maplibregl-ctrl-attrib.maplibregl-compact { background: var(--scrim); color: var(--text); margin: 8px 8px 0 0; }
.maplibregl-ctrl-attrib-inner { font-size: 10px; line-height: 14px; }
.maplibregl-ctrl-attrib a { color: var(--text); }
.maplibregl-ctrl-attrib-button { filter: invert(1); }
.spot-root { width: 30px; height: 30px; }
.spot { position: relative; display: block; width: 30px; height: 30px; padding: 0; border: 0; background: none; cursor: pointer; }
.spot .face { position: absolute; inset: 0; border-radius: 50%; background: var(--gold); color: var(--on-gold);
  border: 2px solid var(--bg); box-shadow: 0 0 0 1px var(--gold), 0 6px 14px rgba(0,0,0,.45);
  display: flex; align-items: center; justify-content: center; font: 700 13px/1 Georgia, 'Times New Roman', serif;
  transition: transform 220ms cubic-bezier(.2,1.4,.4,1), box-shadow 220ms ease; }
.spot .face.dot::after { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--on-gold); }
.spot .name { position: absolute; top: 38px; left: 50%; transform: translateX(-50%); max-width: 160px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; padding: 3px 10px; border-radius: 999px; background: var(--scrim);
  color: var(--text); font-size: 11px; font-weight: 600; letter-spacing: .2px; display: none; }
.spot-root.plain, .spot.plain { width: 20px; height: 20px; }
.spot.plain .face { border-width: 1.5px; }
.spot.plain .face.dot::after { width: 6px; height: 6px; }
.spot.plain .name { top: 28px; }
.spot-root.glyph, .spot.glyph { width: 28px; height: 28px; }
.spot.glyph .face { border-width: 1.5px; }
.spot.glyph .face svg { width: 15px; height: 15px; fill: var(--on-gold); display: block; }
.spot.glyph .name { top: 36px; }
.spot.on { z-index: 2; }
.spot.on .face { transform: scale(1.3); box-shadow: 0 0 0 1px var(--gold), 0 0 0 5px rgba(var(--gold-rgb), .28), 0 8px 18px rgba(0,0,0,.5); }
.spot.on .name { display: block; }
.reduce .spot .face { transition: none; }
</style>
</head>
<body>
<div id="map"></div>
${parts.scripts}
<script>
(function () {
  'use strict';
  var CONFIG = ${scriptJson(config)};
  ${APPLY_PAINT_JS}
  function post(message) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
  }
  if (CONFIG.reduceMotion) document.documentElement.classList.add('reduce');
  if (!window.maplibregl) { post({ type: 'error', reason: 'script' }); return; }
  // Offline region (ADR-0041): the archive and the glyphs are read by the app, on request.
  var pending = {}, nextRequest = 1;
  function ask(message) {
    return new Promise(function (resolve, reject) {
      var id = nextRequest++;
      pending[id] = { resolve: resolve, reject: reject };
      message.id = id;
      post(message);
    });
  }
  function bytes(id, data) {
    var request = pending[id];
    if (!request) return;
    delete pending[id];
    if (typeof data !== 'string') { request.reject(new Error('unavailable')); return; }
    var binary = atob(data), out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    request.resolve(out.buffer);
  }
  if (CONFIG.offline) {
    if (!window.pmtiles) { post({ type: 'error', reason: 'script' }); return; }
    var protocol = new pmtiles.Protocol();
    protocol.add(new pmtiles.PMTiles({
      getKey: function () { return 'region'; },
      getBytes: function (offset, length) {
        return ask({ type: 'read', offset: offset, length: length }).then(function (data) { return { data: data }; });
      }
    }));
    maplibregl.addProtocol('pmtiles', protocol.tile);
    maplibregl.addProtocol('tbglyphs', function (params) {
      var match = /^tbglyphs:\\/\\/(.+)\\/(\\d+-\\d+)\\.pbf$/.exec(params.url);
      if (!match) return Promise.resolve({ data: new ArrayBuffer(0) });
      var font = match[1];
      try { font = decodeURIComponent(font); } catch (e) {}
      // A range the pack doesn't have draws nothing rather than failing the label.
      return ask({ type: 'glyphs', font: font.split(',')[0], range: match[2] })
        .then(function (data) { return { data: data }; }, function () { return { data: new ArrayBuffer(0) }; });
    });
  }
  var map;
  try {
    map = new maplibregl.Map({
      container: 'map', style: CONFIG.style,
      center: CONFIG.offline ? CONFIG.offline.center : [10, 30], zoom: CONFIG.offline ? 12 : 1.3,
      minZoom: CONFIG.offline ? 8 : 1, maxZoom: 17,
      maxBounds: CONFIG.offline ? CONFIG.offline.maxBounds : undefined,
      interactive: CONFIG.interactive, attributionControl: false,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0
    });
    if (CONFIG.interactive) { map.touchZoomRotate.disableRotation(); map.keyboard.disable(); }
    // Top right: the credit stays visible under a card at the bottom.
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
  } catch (e) { post({ type: 'error', reason: 'webgl' }); return; }

  var loaded = false, lines = [], route = null, markers = {}, selected = null, shownOnce = false;
  var timer = setTimeout(function () { if (!loaded) post({ type: 'error', reason: 'timeout' }); }, CONFIG.loadTimeoutMs);
  map.on('load', function () {
    loaded = true;
    clearTimeout(timer);
    applyPaint(map, CONFIG.paint);
    map.addSource('tb-lines', { type: 'geojson', data: lineData() });
    map.addLayer({ id: 'tb-lines', type: 'line', source: 'tb-lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CONFIG.gold, 'line-width': 2.5, 'line-opacity': .85, 'line-dasharray': [1.4, 1.6] } });
    // A walking route: solid gold over a dark casing, so it reads on both map schemes.
    map.addSource('tb-route', { type: 'geojson', data: routeData() });
    map.addLayer({ id: 'tb-route-casing', type: 'line', source: 'tb-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#000000', 'line-width': 8, 'line-opacity': .45 } });
    map.addLayer({ id: 'tb-route', type: 'line', source: 'tb-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CONFIG.gold, 'line-width': 4.5 } });
    post({ type: 'loaded' });
  });
  if (CONFIG.interactive && !CONFIG.pick) map.on('click', function () { select(null, true); });
  // Pick mode: one pin, moved by a tap; the app is told where.
  var picked = null;
  function dropPin(lngLat) {
    if (!picked) {
      var root = el('div', 'spot-root');
      var face = el('span', 'spot');
      var dot = el('span', 'face');
      face.appendChild(dot);
      root.appendChild(face);
      picked = new maplibregl.Marker({ element: root, anchor: 'center' }).setLngLat(lngLat).addTo(map);
    } else picked.setLngLat(lngLat);
  }
  if (CONFIG.pick) {
    if (CONFIG.pick.initial) { dropPin(CONFIG.pick.initial); map.jumpTo({ center: CONFIG.pick.initial, zoom: 12 }); }
    if (CONFIG.interactive) map.on('click', function (event) {
      var lngLat = event.lngLat.wrap();
      dropPin([lngLat.lng, lngLat.lat]);
      post({ type: 'point', lat: lngLat.lat, lng: lngLat.lng });
    });
  }

  function el(tag, cls) { var node = document.createElement(tag); if (cls) node.className = cls; return node; }
  // Category glyphs come from the page's own table (CONFIG.icons), never from the data.
  function icon(d) {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 512 512');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    return svg;
  }
  function lineData() {
    return { type: 'FeatureCollection', features: lines.filter(function (l) { return l.length > 1; }).map(function (l) {
      return { type: 'Feature', properties: {}, geometry: { type: 'LineString',
        coordinates: l.map(function (p) { return [Number(p.lng), Number(p.lat)]; }) } };
    }) };
  }
  function routeData() {
    var points = Array.isArray(route) ? route.filter(function (p) {
      return Array.isArray(p) && isFinite(Number(p[0])) && isFinite(Number(p[1]));
    }) : [];
    return { type: 'FeatureCollection', features: points.length > 1 ? [{ type: 'Feature', properties: {},
      geometry: { type: 'LineString', coordinates: points.map(function (p) { return [Number(p[0]), Number(p[1])]; }) } }] : [] };
  }
  function clear() { Object.keys(markers).forEach(function (id) { markers[id].marker.remove(); }); markers = {}; }
  function addPin(pin) {
    var root = el('div', 'spot-root');
    var button = el('button', 'spot');
    button.type = 'button';
    button.setAttribute('aria-label', String(pin.label || pin.title || ''));
    var face = el('span', 'face');
    var glyph = typeof pin.icon === 'string' && Object.prototype.hasOwnProperty.call(CONFIG.icons, pin.icon)
      ? CONFIG.icons[pin.icon] : null;
    if (typeof pin.badge === 'string' && pin.badge.length) face.textContent = pin.badge.slice(0, 3);
    else if (glyph) {
      face.appendChild(icon(glyph));
      root.classList.add('glyph'); button.classList.add('glyph');
    } else { face.classList.add('dot'); root.classList.add('plain'); button.classList.add('plain'); }
    var name = el('span', 'name');
    name.textContent = String(pin.title || '');
    button.appendChild(face);
    button.appendChild(name);
    if (CONFIG.interactive) {
      button.addEventListener('click', function (event) { event.stopPropagation(); select(String(pin.id), true); });
    } else {
      button.tabIndex = -1;
    }
    root.appendChild(button);
    var marker = new maplibregl.Marker({ element: root, anchor: 'center' }).setLngLat([Number(pin.lng), Number(pin.lat)]).addTo(map);
    markers[String(pin.id)] = { marker: marker, button: button, pin: pin };
  }
  function select(id, fromTap) {
    if (selected && markers[selected]) markers[selected].button.classList.remove('on');
    selected = id && markers[id] ? id : null;
    if (selected) {
      var m = markers[selected];
      m.button.classList.add('on');
      var point = [Number(m.pin.lng), Number(m.pin.lat)];
      if (!map.getBounds().contains(point)) map.easeTo({ center: point, duration: CONFIG.reduceMotion ? 0 : 500 });
    }
    if (fromTap) post({ type: 'select', id: selected });
  }
  function fit(pins) {
    var points = pins.map(function (p) { return [Number(p.lng), Number(p.lat)]; });
    routeData().features.forEach(function (f) { points = points.concat(f.geometry.coordinates); });
    if (!points.length) return;
    var animate = shownOnce && !CONFIG.reduceMotion;
    shownOnce = true;
    if (points.length === 1) {
      map.jumpTo({ center: points[0], zoom: 14.5 });
      return;
    }
    var bounds = new maplibregl.LngLatBounds(points[0], points[0]);
    points.forEach(function (p) { bounds.extend(p); });
    map.fitBounds(bounds, { padding: { top: 56, bottom: 40 + CONFIG.bottomInset, left: 84, right: 84 }, maxZoom: 15, duration: animate ? 700 : 0 });
  }
  function show(cmd) {
    clear();
    var pins = Array.isArray(cmd.pins) ? cmd.pins : [];
    pins.forEach(addPin);
    lines = Array.isArray(cmd.lines) ? cmd.lines : [];
    route = Array.isArray(cmd.route) ? cmd.route : null;
    if (loaded && map.getSource('tb-lines')) map.getSource('tb-lines').setData(lineData());
    if (loaded && map.getSource('tb-route')) map.getSource('tb-route').setData(routeData());
    if (cmd.fit) fit(pins);
    select(typeof cmd.selectedId === 'string' ? cmd.selectedId : null, false);
  }
  function apply(cmd) {
    if (!cmd || typeof cmd.type !== 'string') return;
    if (cmd.type === 'show') show(cmd);
    else if (cmd.type === 'select') select(typeof cmd.id === 'string' ? cmd.id : null, false);
  }
  window.tbMap = { apply: apply, bytes: bytes };
  post({ type: 'ready' });
})();
</script>
</body>
</html>`;
}
