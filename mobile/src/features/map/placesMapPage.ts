/**
 * The places map page (GUIDE-001, ADR-0037): MapLibre GL JS with OpenFreeMap tiles in a WebView,
 * showing places as gold pins (numbered when they are stops of a day, otherwise with the glyph of
 * their category: a museum, a beach, a café) and, for an itinerary, a
 * dashed line joining the stops in order. A tap on a pin selects it; the app shows what it is.
 *
 * Same rules as the Companions map (ADR-0030): data reaches the page only through
 * `tbMap.apply(command)` as JSON, text is set with `textContent`, never parsed as HTML, and the
 * page can reach only the CDN and the tile server.
 */

import { PLACE_ICON_PATHS } from './placeIcons';
import {
  commandScript,
  isMapId,
  LOAD_TIMEOUT_MS,
  MAP_STYLES,
  MAPLIBRE_TAG,
  PAGE_HEAD,
  parseMessageObject,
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
    }
  | { type: 'select'; id: string | null };

export type PlacesMapMessage =
  | { type: 'ready' }
  | { type: 'loaded' }
  | { type: 'error'; reason: string }
  /** A pin was tapped (its id), or the map itself (null: nothing selected). */
  | { type: 'select'; id: string | null };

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
    default:
      return null;
  }
}

export function buildPlacesMapPage(options: PlacesMapPageOptions): string {
  const { colors } = options;
  const config = {
    styleUrl: MAP_STYLES[options.scheme],
    background: colors.background,
    gold: colors.primary,
    reduceMotion: options.reduceMotion,
    interactive: options.interactive,
    bottomInset: Math.max(0, Math.round(options.bottomInset)),
    loadTimeoutMs: LOAD_TIMEOUT_MS,
    icons: PLACE_ICON_PATHS,
  };
  return `<!doctype html>
<html lang="en">
<head>
${PAGE_HEAD}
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
${MAPLIBRE_TAG}
<script>
(function () {
  'use strict';
  var CONFIG = ${scriptJson(config)};
  function post(message) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (e) {}
  }
  if (CONFIG.reduceMotion) document.documentElement.classList.add('reduce');
  if (!window.maplibregl) { post({ type: 'error', reason: 'script' }); return; }
  var map;
  try {
    map = new maplibregl.Map({
      container: 'map', style: CONFIG.styleUrl, center: [10, 30], zoom: 1.3, minZoom: 1, maxZoom: 17,
      interactive: CONFIG.interactive, attributionControl: false,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, maxPitch: 0
    });
    if (CONFIG.interactive) { map.touchZoomRotate.disableRotation(); map.keyboard.disable(); }
    // Top right: the credit stays visible under a card at the bottom.
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
  } catch (e) { post({ type: 'error', reason: 'webgl' }); return; }

  var loaded = false, lines = [], markers = {}, selected = null, shownOnce = false;
  var timer = setTimeout(function () { if (!loaded) post({ type: 'error', reason: 'timeout' }); }, CONFIG.loadTimeoutMs);
  map.on('load', function () {
    loaded = true;
    clearTimeout(timer);
    try { if (map.getLayer('background')) map.setPaintProperty('background', 'background-color', CONFIG.background); } catch (e) {}
    map.addSource('tb-lines', { type: 'geojson', data: lineData() });
    map.addLayer({ id: 'tb-lines', type: 'line', source: 'tb-lines',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CONFIG.gold, 'line-width': 2.5, 'line-opacity': .85, 'line-dasharray': [1.4, 1.6] } });
    post({ type: 'loaded' });
  });
  if (CONFIG.interactive) map.on('click', function () { select(null, true); });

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
    if (!pins.length) return;
    var animate = shownOnce && !CONFIG.reduceMotion;
    shownOnce = true;
    if (pins.length === 1) {
      map.jumpTo({ center: [Number(pins[0].lng), Number(pins[0].lat)], zoom: 14.5 });
      return;
    }
    var bounds = new maplibregl.LngLatBounds([Number(pins[0].lng), Number(pins[0].lat)], [Number(pins[0].lng), Number(pins[0].lat)]);
    pins.forEach(function (p) { bounds.extend([Number(p.lng), Number(p.lat)]); });
    map.fitBounds(bounds, { padding: { top: 56, bottom: 40 + CONFIG.bottomInset, left: 84, right: 84 }, maxZoom: 15, duration: animate ? 700 : 0 });
  }
  function show(cmd) {
    clear();
    var pins = Array.isArray(cmd.pins) ? cmd.pins : [];
    pins.forEach(addPin);
    lines = Array.isArray(cmd.lines) ? cmd.lines : [];
    if (loaded && map.getSource('tb-lines')) map.getSource('tb-lines').setData(lineData());
    if (cmd.fit) fit(pins);
    select(typeof cmd.selectedId === 'string' ? cmd.selectedId : null, false);
  }
  function apply(cmd) {
    if (!cmd || typeof cmd.type !== 'string') return;
    if (cmd.type === 'show') show(cmd);
    else if (cmd.type === 'select') select(typeof cmd.id === 'string' ? cmd.id : null, false);
  }
  window.tbMap = { apply: apply };
  post({ type: 'ready' });
})();
</script>
</body>
</html>`;
}
