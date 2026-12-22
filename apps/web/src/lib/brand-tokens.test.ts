// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { colors } from '@travelbuddy/ui/tokens';

/**
 * The web palette (packages/ui/src/tokens.css) follows the owner's pin logo, like the mobile app.
 * Every pair that renders text must meet WCAG 2.2 AA (4.5:1); input outlines and focus rings
 * must reach 3:1 (1.4.11). tokens.ts must hold the same values as the CSS.
 */
const css = readFileSync(fileURLToPath(new URL('../../../../packages/ui/src/tokens.css', import.meta.url)), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--tb-([a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}

const themes = { light: block(':root'), dark: block(":root[data-theme='dark']") };

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const TEXT_PAIRS: [string, string][] = [
  ['foreground', 'background'],
  ['foreground', 'surface'],
  ['foreground', 'surface-muted'],
  ['muted-foreground', 'background'],
  ['muted-foreground', 'surface'],
  ['muted-foreground', 'surface-muted'],
  ['primary', 'background'],
  ['primary', 'surface'],
  ['primary-foreground', 'primary'],
  ['primary-foreground', 'primary-hover'],
  ['primary-strong', 'primary-soft'],
  ['secondary-foreground', 'secondary'],
  ['accent', 'surface'],
  ['accent-foreground', 'accent'],
  ['accent-foreground', 'gradient-from'],
  ['accent-foreground', 'gradient-to'],
  ['foreground', 'accent-soft'],
  ['foreground', 'secondary-soft'],
  ['danger-foreground', 'danger'],
  ['danger', 'surface'],
  ['success', 'surface'],
  ['warning', 'surface'],
  ['info', 'surface'],
];
const UI_PAIRS: [string, string][] = [
  ['input', 'surface'],
  ['ring', 'background'],
];

describe.each(Object.entries(themes))('%s theme', (_name, tokens) => {
  it.each(TEXT_PAIRS)('%s on %s meets 4.5:1', (fg, bg) => {
    expect(tokens[fg], fg).toBeDefined();
    expect(tokens[bg], bg).toBeDefined();
    expect(contrast(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(UI_PAIRS)('%s on %s meets 3:1', (fg, bg) => {
    expect(contrast(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(3);
  });
});

describe('tokens.ts', () => {
  const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  it.each(['light', 'dark'] as const)('matches tokens.css (%s)', (theme) => {
    for (const [key, value] of Object.entries(colors[theme])) {
      expect(themes[theme][kebab(key)], key).toBe(value);
    }
  });
});
