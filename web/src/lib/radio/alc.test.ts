import { describe, expect, it } from 'vitest';
import { alcAdvice } from './alc';

describe('alcAdvice', () => {
  it('words the ALC level from the connected radio’s manual, and gives the manuals’ levels without one', () => {
    expect(alcAdvice('kx2')).toBe('Set the level for 4 to 5 ALC bars during Tune, no more.');
    expect(alcAdvice('ic705')).toBe('Set the level so the ALC meter stays within the ALC zone during Tune.');
    expect(alcAdvice('ft991a')).toBe('Set the level so the ALC meter stays within the ALC zone during Tune.');
    expect(alcAdvice('ft891')).toBe('Set the level so the ALC meter barely moves during Tune.');
    expect(alcAdvice(null)).toBe('Set the level during Tune according to your radio manual: 4 to 5 ALC bars on a KX2, or within the ALC zone on an IC-705 or FT-991A.');
  });
});
