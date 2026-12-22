// req: GUIDE-001, NFR-008
import {
  buildPlacesMapPage,
  parsePlacesMapMessage,
  placesCommandScript,
  type PlacesMapPageOptions,
  localizeStyle,
  MAX_READ_BYTES,
} from '../placesMapPage';
import { PMTILES_SCRIPT } from '../vendor/pmtiles';
import { PLACE_CATEGORY_ICONS, PLACE_ICON_PATHS, placeIcon } from '../placeIcons';
import { MAP_STYLES, MAPLIBRE_SCRIPT, MAPLIBRE_STYLESHEET } from '../webMap';

const options: PlacesMapPageOptions = {
  scheme: 'dark',
  colors: {
    background: '#000000',
    primary: '#D4AF37',
    onPrimary: '#000000',
    textPrimary: '#FFFFFF',
    scrim: 'rgba(0,0,0,0.72)',
  },
  reduceMotion: false,
  interactive: true,
  bottomInset: 104,
};

describe('places map page', () => {
  const html = buildPlacesMapPage(options);

  it('loads the same pinned MapLibre build as the Companions map, checked with SRI', () => {
    expect(html).toContain(
      `src="${MAPLIBRE_SCRIPT.url}" integrity="${MAPLIBRE_SCRIPT.integrity}" crossorigin="anonymous"`,
    );
    expect(html).toContain(
      `href="${MAPLIBRE_STYLESHEET.url}" integrity="${MAPLIBRE_STYLESHEET.integrity}"`,
    );
  });

  it('reaches only the CDN and the tile server, never the device location or raw HTML', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('connect-src https://tiles.openfreemap.org;');
    expect(html).not.toMatch(/geolocation|getCurrentPosition|watchPosition/);
    expect(html).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
  });

  it('follows the theme and can be a still map', () => {
    expect(html).toContain(MAP_STYLES.dark);
    expect(buildPlacesMapPage({ ...options, scheme: 'light' })).toContain(MAP_STYLES.light);
    expect(html).toContain('"interactive":true');
    expect(buildPlacesMapPage({ ...options, interactive: false })).toContain('"interactive":false');
    expect(html).toContain('"bottomInset":104');
  });

  it('keeps the OpenStreetMap credit where a card over the map never hides it', () => {
    expect(html).toContain('attributionControl: false');
    expect(html).toContain("new maplibregl.AttributionControl({ compact: true }), 'top-right'");
  });

  it('draws the itinerary as a dashed line, not a route', () => {
    expect(html).toContain("'line-dasharray'");
    expect(html).not.toMatch(/directions|routing/i);
  });

  it('marks each place with the glyph of its category, from its own table only', () => {
    expect(html).toContain(`"library":"${PLACE_ICON_PATHS.library}"`);
    expect(html).toContain('createElementNS');
    expect(html).toContain('Object.prototype.hasOwnProperty.call(CONFIG.icons, pin.icon)');
    expect(placeIcon('museum')).toBe('library');
    expect(placeIcon('beach')).toBe('umbrella');
    expect(placeIcon('cafe')).toBe('cafe');
    expect(placeIcon('something_new')).toBe('location');
    expect(placeIcon(null)).toBe('location');
    // Every category has a distinct glyph, and every glyph has a path.
    const glyphs = Object.values(PLACE_CATEGORY_ICONS);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    for (const glyph of glyphs) expect(PLACE_ICON_PATHS[glyph]).toMatch(/^M[\d.\s,MLHVQCZ-]+$/);
  });

  it('keeps page text out of the script', () => {
    const page = buildPlacesMapPage({
      ...options,
      scheme: 'light',
      colors: { ...options.colors, background: '</script><b>' },
    });
    expect(page).toContain('"background-color","\\u003c/script\\u003e\\u003cb\\u003e"');
    expect(page).not.toContain('"background-color","</script>');
  });

  it('sends commands as JSON', () => {
    const script = placesCommandScript({ type: 'select', id: 'p1' });
    expect(script).toBe('window.tbMap&&window.tbMap.apply({"type":"select","id":"p1"});true;');
  });

  it('accepts only the messages it knows', () => {
    expect(parsePlacesMapMessage('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(parsePlacesMapMessage('{"type":"loaded"}')).toEqual({ type: 'loaded' });
    expect(parsePlacesMapMessage('{"type":"error","reason":"webgl"}')).toEqual({
      type: 'error',
      reason: 'webgl',
    });
    expect(parsePlacesMapMessage('{"type":"select","id":"p1"}')).toEqual({
      type: 'select',
      id: 'p1',
    });
    expect(parsePlacesMapMessage('{"type":"select","id":null}')).toEqual({
      type: 'select',
      id: null,
    });
    expect(parsePlacesMapMessage('{"type":"select","id":""}')).toBeNull();
    expect(parsePlacesMapMessage(`{"type":"select","id":"${'x'.repeat(65)}"}`)).toBeNull();
    expect(parsePlacesMapMessage('{"type":"open","id":"p1"}')).toBeNull();
    expect(parsePlacesMapMessage('not json')).toBeNull();
    expect(parsePlacesMapMessage('42')).toBeNull();
  });
});

describe('offline map page (ADR-0041)', () => {
  const style = {
    version: 8,
    glyphs: 'tbglyphs://{fontstack}/{range}.pbf',
    sources: { protomaps: { type: 'vector', url: 'pmtiles://region' } },
    layers: [
      { id: 'earth', type: 'fill', source: 'protomaps', 'source-layer': 'earth' },
      {
        id: 'places',
        type: 'symbol',
        source: 'protomaps',
        'source-layer': 'places',
        metadata: { 'tb:label': true },
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'] },
      },
    ],
  };
  const offline = {
    script: 'window.maplibregl = {}; // </script><b>',
    stylesheet: '.maplibregl-map { color: red } </style>',
    style,
    bounds: [-9.23, 38.69, -9.09, 38.8] as [number, number, number, number],
    language: 'pt-BR',
  };
  const html = buildPlacesMapPage({ ...options, offline });

  it('reaches no host at all: renderer, PMTiles and style are inline', () => {
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toContain('https://tiles.openfreemap.org');
    expect(html).not.toContain(MAPLIBRE_SCRIPT.url);
    expect(html).not.toMatch(/<script src=|<link /);
    expect(html).toContain(PMTILES_SCRIPT.slice(0, 200));
    expect(html).toContain("maplibregl.addProtocol('pmtiles', protocol.tile)");
    expect(html).toContain("maplibregl.addProtocol('tbglyphs'");
  });

  it("can't be broken out of by the pack's code", () => {
    expect(html).toContain('// <\\/script><b>');
    expect(html).toContain('<\\/style>');
    expect(html).not.toContain('// </script><b>');
  });

  it('keeps the map inside the region and labels it in the reader language', () => {
    expect(html).toContain('"maxBounds":[[');
    expect(html).toContain('"name:pt"');
    expect(html).not.toContain(MAP_STYLES.dark);
  });

  it('localizes only label layers', () => {
    const localized = localizeStyle(style, 'fr-CA');
    const layers = localized.layers as Record<string, unknown>[];
    expect(layers[0]).toBe(style.layers[0]);
    expect((layers[1]!.layout as Record<string, unknown>)['text-field']).toEqual([
      'coalesce',
      ['get', 'name:fr'],
      ['get', 'name'],
    ]);
    expect((layers[1]!.layout as Record<string, unknown>)['text-font']).toEqual([
      'Noto Sans Regular',
    ]);
    // The input stays as it was.
    expect(style.layers[1]!.layout!['text-field']).toEqual(['get', 'name']);
  });

  it('draws a walking route solid, with the pins', () => {
    expect(html).toContain("'tb-route'");
    const script = placesCommandScript({
      type: 'show',
      pins: [],
      lines: [],
      selectedId: null,
      fit: true,
      route: [
        [-9.2, 38.7],
        [-9.19, 38.71],
      ],
    });
    expect(script).toContain('"route":[[-9.2,38.7],[-9.19,38.71]]');
  });

  it('checks byte and glyph requests from the page', () => {
    expect(parsePlacesMapMessage('{"type":"read","id":3,"offset":0,"length":16384}')).toEqual({
      type: 'read',
      id: 3,
      offset: 0,
      length: 16384,
    });
    expect(parsePlacesMapMessage('{"type":"read","id":0,"offset":0,"length":1}')).toBeNull();
    expect(parsePlacesMapMessage('{"type":"read","id":1,"offset":-1,"length":1}')).toBeNull();
    expect(parsePlacesMapMessage('{"type":"read","id":1,"offset":0,"length":0}')).toBeNull();
    expect(
      parsePlacesMapMessage(`{"type":"read","id":1,"offset":0,"length":${MAX_READ_BYTES + 1}}`),
    ).toBeNull();
    expect(parsePlacesMapMessage('{"type":"read","id":1.5,"offset":0,"length":1}')).toBeNull();
    expect(
      parsePlacesMapMessage('{"type":"glyphs","id":2,"font":"Noto Sans Regular","range":"0-255"}'),
    ).toEqual({ type: 'glyphs', id: 2, font: 'Noto Sans Regular', range: '0-255' });
    expect(
      parsePlacesMapMessage('{"type":"glyphs","id":2,"font":"Noto","range":"../x"}'),
    ).toBeNull();
    expect(
      parsePlacesMapMessage(`{"type":"glyphs","id":2,"font":"${'x'.repeat(65)}","range":"0-255"}`),
    ).toBeNull();
  });
});
