/**
 * Design tokens as plain values for non-CSS consumers (React Native, charts, OG images).
 * Must stay in sync with tokens.css — a unit test compares them.
 */
export const colors = {
  light: {
    background: '#fceee4',
    surface: '#fff7f2',
    surfaceMuted: '#f6e2d6',
    foreground: '#1f1a17',
    mutedForeground: '#625650',
    slate: '#6e625b',
    border: '#f2ded2',
    primary: '#d4006e',
    primaryForeground: '#ffffff',
    secondary: '#fc8b2d',
    secondaryForeground: '#1f1a17',
    accent: '#c2410c',
    accentForeground: '#ffffff',
    danger: '#b42318',
    success: '#1d6537',
  },
  dark: {
    background: '#000000',
    surface: '#111112',
    surfaceMuted: '#1c1c1e',
    foreground: '#f7f3ea',
    mutedForeground: '#a3a09a',
    slate: '#9a9894',
    border: '#242426',
    primary: '#ff5ca8',
    primaryForeground: '#1a0508',
    secondary: '#ff8a3d',
    secondaryForeground: '#1a0508',
    accent: '#ff8a3d',
    accentForeground: '#1a0508',
    danger: '#f2857b',
    success: '#8fddb0',
  },
} as const;

/** The pin logo's colours (owner's brand, 2026-12-22): magenta → coral → orange. */
export const brand = {
  magenta: '#E6026A',
  coral: '#FA3A50',
  orange: '#FC8B2D',
  ink: '#1F1A17',
  /** Light-theme page background (peach). */
  peach: '#FCEEE4',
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
