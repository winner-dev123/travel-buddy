/**
 * Design tokens as plain values for non-CSS consumers (React Native, charts, OG images).
 * Must stay in sync with tokens.css — a unit test compares them.
 */
export const colors = {
  light: {
    background: '#e4e0db',
    surface: '#efebe6',
    surfaceMuted: '#e9e2d8',
    foreground: '#1c1714',
    mutedForeground: '#5c524a',
    slate: '#665d55',
    border: '#d6cec4',
    primary: '#7a4423',
    primaryForeground: '#ffffff',
    secondary: '#c29467',
    secondaryForeground: '#1c1714',
    accent: '#8b5030',
    accentForeground: '#ffffff',
    danger: '#b42318',
    success: '#1d6537',
  },
  dark: {
    background: '#14110f',
    surface: '#1e1a17',
    surfaceMuted: '#2a2420',
    foreground: '#efe9e1',
    mutedForeground: '#b3a89c',
    slate: '#a0968b',
    border: '#2e2722',
    primary: '#d2a27a',
    primaryForeground: '#1a120c',
    secondary: '#b07a50',
    secondaryForeground: '#1a120c',
    accent: '#d9ae86',
    accentForeground: '#1a120c',
    danger: '#f2857b',
    success: '#8fddb0',
  },
} as const;

/** The pin logo's colours (owner's reference palette, 2026-12-22): rust at the tip, camel at the top. */
export const brand = {
  rust: '#6B3A1E',
  cinnamon: '#7A4423',
  camel: '#C29467',
  ink: '#1C1714',
  /** Light-theme page background (stone). */
  stone: '#E4E0DB',
  /** Accent on photos, always over a scrim. */
  onPhotoAccent: '#E9D3B8',
  white: '#FFFFFF',
} as const;

export const spacing = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64, 20: 80, 24: 96 } as const;
export const radii = { sm: 6, md: 10, lg: 14, card: 20, pill: 999 } as const;
export const breakpoints = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 } as const;
export const motion = {
  durationFast: 120,
  durationBase: 200,
  durationSlow: 320,
  easeTravel: 'cubic-bezier(0.22, 1, 0.36, 1)',
} as const;
export const typography = {
  display: 'Fraunces',
  sans: 'Plus Jakarta Sans',
} as const;
