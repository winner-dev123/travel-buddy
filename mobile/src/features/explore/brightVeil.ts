/**
 * The light theme's fade for text on a photo: clear at the top, so the photo stays bright, and
 * the card's own surface colour along the bottom, under the name, so dark text reads on it. The
 * dark theme keeps its dark scrims; nothing here darkens a photo.
 *
 * At the darkest possible photo the text area is at least 85% surface, which keeps textPrimary
 * and textSecondary above WCAG AA (checked in contrast.test.ts).
 */
export const BRIGHT_VEIL_STOPS = [0.18, 0.5, 1] as const;

export function brightVeil(surface: string): readonly [string, string, string] {
  const hex = surface.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const at = (alpha: number) => `rgba(${r},${g},${b},${alpha})`;
  return [at(0), at(0.86), at(0.95)];
}
