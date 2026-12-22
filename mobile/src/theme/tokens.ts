/**
 * Design tokens (docs/03 §10). Pure black backgrounds, charcoal cards with thin rose hairlines,
 * warm-white text and one accent taken from the Travel Buddy pin logo: coral pink, with the
 * logo's pink-to-orange gradient on the main action; book serif titles (Source Serif 4) over a
 * neutral sans (Inter). Light is the default theme (the owner asked for a bright app on
 * 2026-12-22): clean white surfaces with the logo's deep magenta; dark is the same system on black
 * with coral pink.
 *
 * Every colour pair that renders text or an essential UI
 * boundary is verified for WCAG 2.2 AA contrast in `__tests__/contrast.test.ts`:
 *   - text pairs: ≥ 4.5:1 (1.4.3)
 *   - non-text UI boundaries (input outlines, focus rings): ≥ 3:1 (1.4.11)
 * If you add a colour, add its pair to `contrastPairs` below.
 */

export type ColorSchemeName = 'light' | 'dark';

export interface ColorTokens {
  background: string;
  surface: string;
  surfaceRaised: string;
  textPrimary: string;
  textSecondary: string;
  primary: string;
  onPrimary: string;
  /** A quiet tint of the accent: selected chips, icon wells, badges. */
  primaryMuted: string;
  onPrimaryMuted: string;
  danger: string;
  onDanger: string;
  warningSurface: string;
  onWarningSurface: string;
  successSurface: string;
  onSuccessSurface: string;
  infoSurface: string;
  onInfoSurface: string;
  /** Decorative dividers only — not contrast-tested, never the sole affordance. */
  divider: string;
  /** The thin accent outline of cards, chips and icon buttons. Decorative, like `divider`. */
  borderAccent: string;
  /** Input outlines and other essential boundaries (≥ 3:1). */
  borderStrong: string;
  focusRing: string;
  tabBarBackground: string;
  tabBarActive: string;
  tabBarInactive: string;
}

export const colors: Record<ColorSchemeName, ColorTokens> = {
  light: {
    background: '#FCFCFD',
    surface: '#F3F3F6',
    surfaceRaised: '#FFFFFF',
    textPrimary: '#16161A',
    textSecondary: '#5C5C66',
    primary: '#C8024F',
    onPrimary: '#FFFFFF',
    primaryMuted: '#FCE3EA',
    onPrimaryMuted: '#8A0838',
    danger: '#B42318',
    onDanger: '#FFFFFF',
    warningSurface: '#FBEFD9',
    onWarningSurface: '#734700',
    successSurface: '#E4F2E9',
    onSuccessSurface: '#1D6537',
    infoSurface: '#E8ECF6',
    onInfoSurface: '#2B4375',
    divider: '#E6E6EB',
    borderAccent: '#F2B9C6',
    borderStrong: '#7E7E8A',
    focusRing: '#1D4ED8',
    tabBarBackground: '#FFFFFF',
    tabBarActive: '#C8024F',
    tabBarInactive: '#66666F',
  },
  dark: {
    background: '#000000',
    surface: '#111112',
    surfaceRaised: '#1C1C1E',
    textPrimary: '#F7F3EA',
    textSecondary: '#A3A09A',
    primary: '#FF4D63',
    onPrimary: '#1A0508',
    primaryMuted: '#2A0F16',
    onPrimaryMuted: '#FFB3BF',
    danger: '#F2857B',
    onDanger: '#2B0A07',
    warningSurface: '#33260B',
    onWarningSurface: '#F5CE85',
    successSurface: '#10291C',
    onSuccessSurface: '#8FDDB0',
    infoSurface: '#0D1117',
    onInfoSurface: '#B8C8EE',
    divider: '#242426',
    borderAccent: '#4A1C26',
    borderStrong: '#A35563',
    focusRing: '#FFD6DC',
    tabBarBackground: '#050505',
    tabBarActive: '#FF4D63',
    tabBarInactive: '#9A9894',
  },
};

/**
 * Accent gradient for the main call to action (left to right), per scheme. Text on it uses
 * `onPrimary`; both stops are contrast-tested in `__tests__/contrast.test.ts`.
 */
export const accentGradient: Record<ColorSchemeName, readonly [string, string]> = {
  light: ['#C8024F', '#C2410C'],
  dark: ['#FF3D6E', '#FF8A3D'],
};

/** Scrims over photos. Text on a photo is always `onPhoto`: photos ignore the theme. */
export const scrims = {
  /** Behind modal sheets. */
  backdrop: 'rgba(0,0,0,0.6)',
  /** Bottom of a photo, under a caption: transparent to this. */
  photo: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.72)'] as const,
  /** Top of a photo card, under the author row: this to transparent. */
  photoTop: ['rgba(0,0,0,0.55)', 'rgba(0,0,0,0)'] as const,
  /** Whole lower half of a photo card, under a headline: transparent to near black. */
  photoDeep: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.9)'] as const,
  /** A solid chip on a photo. */
  photoChip: 'rgba(0,0,0,0.6)',
  onPhoto: '#FFFFFF',
  /** Secondary text on a photo (always over a scrim). */
  onPhotoQuiet: 'rgba(255,255,255,0.8)',
  /** The accent on a photo: the place name, counts, the bookmark. */
  onPhotoAccent: '#FFB38A',
} as const;

type ColorKey = keyof ColorTokens;

export interface ContrastPair {
  foreground: ColorKey;
  background: ColorKey;
  /** Minimum ratio: 4.5 for text, 3 for non-text UI boundaries. */
  minRatio: 4.5 | 3;
}

/** Pairs that must meet WCAG AA in every colour scheme. */
export const contrastPairs: readonly ContrastPair[] = [
  { foreground: 'textPrimary', background: 'background', minRatio: 4.5 },
  { foreground: 'textPrimary', background: 'surface', minRatio: 4.5 },
  { foreground: 'textPrimary', background: 'surfaceRaised', minRatio: 4.5 },
  { foreground: 'textSecondary', background: 'background', minRatio: 4.5 },
  { foreground: 'textSecondary', background: 'surface', minRatio: 4.5 },
  { foreground: 'textSecondary', background: 'surfaceRaised', minRatio: 4.5 },
  { foreground: 'onPrimary', background: 'primary', minRatio: 4.5 },
  { foreground: 'primary', background: 'background', minRatio: 4.5 },
  { foreground: 'primary', background: 'surface', minRatio: 4.5 },
  { foreground: 'primary', background: 'surfaceRaised', minRatio: 4.5 },
  { foreground: 'onPrimaryMuted', background: 'primaryMuted', minRatio: 4.5 },
  { foreground: 'textPrimary', background: 'primaryMuted', minRatio: 4.5 },
  { foreground: 'onDanger', background: 'danger', minRatio: 4.5 },
  { foreground: 'danger', background: 'background', minRatio: 4.5 },
  { foreground: 'danger', background: 'surfaceRaised', minRatio: 4.5 },
  { foreground: 'onWarningSurface', background: 'warningSurface', minRatio: 4.5 },
  { foreground: 'onSuccessSurface', background: 'successSurface', minRatio: 4.5 },
  { foreground: 'onInfoSurface', background: 'infoSurface', minRatio: 4.5 },
  { foreground: 'tabBarActive', background: 'tabBarBackground', minRatio: 4.5 },
  { foreground: 'tabBarInactive', background: 'tabBarBackground', minRatio: 4.5 },
  { foreground: 'borderStrong', background: 'background', minRatio: 3 },
  { foreground: 'borderStrong', background: 'surface', minRatio: 3 },
  { foreground: 'borderStrong', background: 'surfaceRaised', minRatio: 3 },
  { foreground: 'focusRing', background: 'background', minRatio: 3 },
];

/** 4-pt spacing grid. Use `spacing[n]` = n × 4 px. */
export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const;

export const radii = {
  sm: 6,
  md: 12,
  lg: 16,
  xl: 24,
  pill: 999,
} as const;

/**
 * Font families, registered at startup by `theme/fonts.ts` under these exact names. Each file is
 * one weight, so styles pick a family and never set `fontWeight` (Android would fake the bold).
 */
export const fontFamilies = {
  serif: 'SourceSerif4_500Medium',
  serifBold: 'SourceSerif4_600SemiBold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

/**
 * Type scale (px at 100 % system text size). React Native scales text with the
 * OS dynamic-type setting automatically; layouts must tolerate 200 %.
 */
export const typography = {
  /** Small capitals above a title ("eyebrow"). Pair with `textTransform: 'uppercase'`. */
  overline: { fontSize: 11, lineHeight: 16, fontFamily: fontFamilies.bold, letterSpacing: 1.6 },
  caption: { fontSize: 12, lineHeight: 16, fontFamily: fontFamilies.medium, letterSpacing: 0.1 },
  label: { fontSize: 14, lineHeight: 20, fontFamily: fontFamilies.semibold, letterSpacing: 0.1 },
  body: { fontSize: 16, lineHeight: 24, fontFamily: fontFamilies.regular },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontFamily: fontFamilies.semibold },
  title3: { fontSize: 18, lineHeight: 26, fontFamily: fontFamilies.bold, letterSpacing: -0.1 },
  title2: { fontSize: 22, lineHeight: 29, fontFamily: fontFamilies.serif },
  title1: { fontSize: 32, lineHeight: 40, fontFamily: fontFamilies.serif, letterSpacing: -0.3 },
  display: { fontSize: 40, lineHeight: 48, fontFamily: fontFamilies.serif, letterSpacing: -0.5 },
} as const;

/** Elevation levels: Android `elevation` + iOS shadow equivalents. */
export const elevation = {
  0: { elevation: 0, shadowOpacity: 0, shadowRadius: 0, shadowOffset: { width: 0, height: 0 } },
  1: { elevation: 1, shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  2: { elevation: 4, shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  3: { elevation: 8, shadowOpacity: 0.28, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
} as const;

/** Minimum interactive target (iOS HIG 44 pt; Android 48 dp is met via hitSlop). */
export const minTouchTarget = 44;

export interface Theme {
  scheme: ColorSchemeName;
  colors: ColorTokens;
  accentGradient: readonly [string, string];
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  fonts: typeof fontFamilies;
  elevation: typeof elevation;
  minTouchTarget: number;
}

export function buildTheme(scheme: ColorSchemeName): Theme {
  return {
    scheme,
    colors: colors[scheme],
    accentGradient: accentGradient[scheme],
    spacing,
    radii,
    typography,
    fonts: fontFamilies,
    elevation,
    minTouchTarget,
  };
}
