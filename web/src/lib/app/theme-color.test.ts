import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyThemeColour, themeColours } from './theme-color';

describe('themeColours', () => {
  it('follows the system scheme when theme is system', () => {
    expect(themeColours('system', 'bar')).toEqual({ light: '#F9F9F9', dark: '#1D1D1F' });
    expect(themeColours('system', 'bg')).toEqual({ light: '#F2F2F7', dark: '#000000' });
  });

  it('pins both media tags when theme is fixed', () => {
    expect(themeColours('dark', 'bar')).toEqual({ light: '#1D1D1F', dark: '#1D1D1F' });
    expect(themeColours('light', 'bg')).toEqual({ light: '#F2F2F7', dark: '#F2F2F7' });
    expect(themeColours('sun', 'bg')).toEqual({ light: '#E5E5EA', dark: '#E5E5EA' });
    expect(themeColours('sun', 'bar')).toEqual({ light: '#F9F9F9', dark: '#F9F9F9' });
  });

  it('uses black for the night display in every theme', () => {
    expect(themeColours('light', 'night')).toEqual({ light: '#000000', dark: '#000000' });
    expect(themeColours('sun', 'night')).toEqual({ light: '#000000', dark: '#000000' });
  });

  it('matches the opaque surface tokens in tokens.css', () => {
    const css = readFileSync(join(__dirname, '../../styles/tokens.css'), 'utf8');
    expect(css).toContain('--rr-dock-solid: light-dark(#F9F9F9, #1D1D1F);');
    expect(css).toContain('--rr-bg: light-dark(#F2F2F7, #000000);');
    expect(css).toContain('--rr-night-bg: #000000;');
  });
});

describe('applyThemeColour', () => {
  it('updates both theme-color meta tags in place', () => {
    const light = { content: '#F9F9F9' };
    const dark = { content: '#1D1D1F' };
    const doc = {
      querySelector: (sel: string) => (sel.includes('light') ? light : sel.includes('dark') ? dark : null),
    } as unknown as Document;
    applyThemeColour({ light: '#000000', dark: '#000000' }, doc);
    expect(light.content).toBe('#000000');
    expect(dark.content).toBe('#000000');
  });
});
