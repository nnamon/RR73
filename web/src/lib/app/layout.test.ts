import { describe, expect, it } from 'vitest';
import { mapUnderOf, sizeClassOf, uprightOf } from './layout.svelte';

describe('size classes', () => {
  it('gives windows under 700 pt wide and 500 pt tall or more the phone layout', () => {
    // iPhone SE, iPhone 15, iPad Slide Over, iPad Split View up to half, a small desktop window.
    for (const [w, h] of [
      [375, 667],
      [393, 852],
      [320, 1180],
      [507, 1180],
      [694, 1024],
      [699, 1200],
      [600, 500],
    ]) {
      expect(sizeClassOf(w, h), `${w} x ${h}`).toBe('compact');
    }
  });

  it('gives a window 640 pt wide or more and under 500 pt tall compact height', () => {
    // iPhone SE, iPhone 15 and iPhone Pro Max on their side, a short desktop window.
    for (const [w, h] of [
      [667, 375],
      [640, 360],
      [852, 393],
      [932, 430],
      [700, 499],
      [1440, 480],
    ]) {
      expect(sizeClassOf(w, h), `${w} x ${h}`).toBe('compact-height');
    }
    // Wider than tall without room for two lists beside the panel: small windows on a computer, and
    // an iPad mini in two thirds of Split View.
    for (const [w, h] of [
      [667, 500],
      [748, 744],
      [800, 600],
      [959, 700],
    ]) {
      expect(sizeClassOf(w, h), `${w} x ${h}`).toBe('compact-height');
    }
    // Too narrow for the list beside the controls: an iPhone 5 on its side, a phone's keyboard up.
    for (const [w, h] of [
      [568, 320],
      [639, 375],
      [393, 420],
    ]) {
      expect(sizeClassOf(w, h), `${w} x ${h}`).toBe('compact');
    }
  });

  it('gives the rest regular width', () => {
    for (const [w, h] of [
      [960, 500],
      [700, 700],
      [795, 820],
      [820, 1180],
      [1180, 820],
      [1440, 900],
      [1920, 1080],
    ]) {
      expect(sizeClassOf(w, h), `${w} x ${h}`).toBe('regular');
    }
  });

  it('keeps the bottom bar in regular width when the window is taller than wide', () => {
    expect(uprightOf(820, 1180)).toBe(true);
    expect(uprightOf(744, 1133)).toBe(true);
    expect(uprightOf(1180, 820)).toBe(false);
    expect(uprightOf(1440, 900)).toBe(false);
    // Not regular: no transmit panel either way.
    expect(uprightOf(393, 852)).toBe(false);
    expect(uprightOf(852, 393)).toBe(false);
  });

  it('puts the map under Rx frequency where both have room', () => {
    // iPads on their side and upright, a laptop, a desktop.
    for (const [w, h] of [
      [1024, 768],
      [1133, 744],
      [1366, 645],
      [820, 1180],
      [744, 1133],
      [981, 1024],
    ]) {
      expect(mapUnderOf(w, h), `${w} x ${h}`).toBe(true);
    }
    // iPads in two thirds of Split View, a laptop with the browser's bars.
    for (const [w, h] of [
      [795, 820],
      [808, 834],
      [1366, 625],
    ]) {
      expect(mapUnderOf(w, h), `${w} x ${h}`).toBe(false);
    }
  });
});
