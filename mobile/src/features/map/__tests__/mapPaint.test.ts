// req: NFR-008
import { mapPaint } from '../webMap';

describe('map colours', () => {
  const colorOf = (paint: ReturnType<typeof mapPaint>, id: string, property: string) =>
    paint.find(([layer, prop]) => layer === id && prop === property)?.[2];

  it('keeps land, water and labels apart on the dark map', () => {
    const paint = mapPaint('dark', '#000000');
    const land = colorOf(paint, 'background', 'background-color');
    const water = colorOf(paint, 'water', 'fill-color');
    // Land is no longer the app's black, and the sea is a colour of its own.
    expect(land).not.toBe('#000000');
    expect(water).not.toBe(land);
    expect(colorOf(paint, 'landuse_park', 'fill-color')).not.toBe(land);
    expect(colorOf(paint, 'place_city', 'text-color')).toMatch(/^#[c-f]/i);
    expect(colorOf(paint, 'place_city', 'text-halo-width')).toBeGreaterThan(0);
    for (const [, property] of paint) {
      expect(property).toMatch(/^(background|fill|line|text)-(color|halo-color|halo-width)$/);
    }
  });

  it('leaves the light map as drawn, on the app background', () => {
    expect(mapPaint('light', '#F5F1E8')).toEqual([['background', 'background-color', '#F5F1E8']]);
  });
});
