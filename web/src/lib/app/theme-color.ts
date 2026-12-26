/**
 * Keeps the browser's `<meta name="theme-color">` tags aligned with RR73's active theme and top
 * surface (opaque top bar, grouped screen background or the night display). Values match
 * `--rr-dock-solid`, `--rr-bg` and `--rr-night-bg` in `styles/tokens.css`.
 */

import type { Theme } from '../state/settings.svelte';

export type TopSurface = 'bar' | 'bg' | 'night';

export interface ThemeColourPair {
  light: string;
  dark: string;
}

const SURFACE: Record<TopSurface, { light: string; dark: string; sun: string }> = {
  bar: { light: '#F9F9F9', dark: '#1D1D1F', sun: '#F9F9F9' },
  bg: { light: '#F2F2F7', dark: '#000000', sun: '#E5E5EA' },
  night: { light: '#000000', dark: '#000000', sun: '#000000' },
};

/** The light and dark `theme-color` values for the chosen theme and top surface. */
export function themeColours(theme: Theme, surface: TopSurface): ThemeColourPair {
  const s = SURFACE[surface];
  if (theme === 'system') return { light: s.light, dark: s.dark };
  const colour = s[theme];
  return { light: colour, dark: colour };
}

/** Updates the light and dark `<meta name="theme-color">` tags in `doc`. */
export function applyThemeColour(colours: ThemeColourPair, doc: Document = document): void {
  const light = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"][media*="light"]');
  const dark = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"][media*="dark"]');
  if (light && light.content !== colours.light) light.content = colours.light;
  if (dark && dark.content !== colours.dark) dark.content = colours.dark;
}
