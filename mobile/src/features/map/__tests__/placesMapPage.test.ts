// req: GUIDE-001, NFR-008
import {
  buildPlacesMapPage,
  parsePlacesMapMessage,
  placesCommandScript,
  type PlacesMapPageOptions,
} from '../placesMapPage';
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

  it('keeps page text out of the script', () => {
    const page = buildPlacesMapPage({
      ...options,
      colors: { ...options.colors, background: '</script><b>' },
    });
    expect(page).not.toContain('"background":"</script>');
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
