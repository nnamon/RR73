/**
 * How far to set the transmit level during Tune, in each radio's manual's words:
 *
 * - KX2: "While transmitting audio data, adjust MIC gain for no more than 4 to 5 bars of ALC
 *   indication" (Elecraft KX2 Owner's Manual, revision B2, Audio Data Modes, pp. 28 to 29).
 * - IC-705: "When operating in the SSB data mode, adjust the device's output level within the
 *   ALC zone" (Icom IC-705 Advanced Manual A7560-7EX-5, Data communication, p. 2-18). The ALC
 *   zone is marked on the meter's ALC scale (Basic Manual A7560D-1EX-9, Meter display, p. 3-9).
 * - FT-991A: "the ALC meter stays within the ALC zone of the meter (up to half scale deflection)",
 *   for the microphone in SSB (Yaesu FT-991A Operating Manual 2111A-KS-1, p. 61).
 * - FT-891: its manuals show an ALC meter and give no level for it (Operating Manual 1611A-BO-2,
 *   pp. 23, 35), so RR73 asks for little ALC, which leaves the audio undistorted on any radio.
 *
 * Without a connected radio RR73 cannot know which it is, and gives the manuals' levels.
 */

import type { CatRadioId } from '../cat/radios';

export function alcAdvice(radio: CatRadioId | null): string {
  switch (radio) {
    case 'kx2':
      return 'Set the level for 4 to 5 ALC bars during Tune, no more.';
    case 'ic705':
    case 'ft991a':
      return 'Set the level so the ALC meter stays within the ALC zone during Tune.';
    case 'ft891':
      return 'Set the level so the ALC meter barely moves during Tune.';
    default:
      return 'Set the level during Tune according to your radio manual: 4 to 5 ALC bars on a KX2, or within the ALC zone on an IC-705 or FT-991A.';
  }
}
