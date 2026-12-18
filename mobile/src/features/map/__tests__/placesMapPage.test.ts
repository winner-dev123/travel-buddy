// req: GUIDE-001, NFR-008
import {
  buildPlacesMapPage,
  parsePlacesMapMessage,
  placesCommandScript,
  type PlacesMapPageOptions,
} from '../placesMapPage';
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
