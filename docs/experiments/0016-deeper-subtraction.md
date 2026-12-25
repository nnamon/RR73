# Experiment 0016: deeper subtraction

Status: accepted 2026-12-25 for a subtraction whose model has the transmission's ramps, takes the start, the frequency and its drift from the phase of the signal's symbols, averages the amplitude over the length that suits the signal, and estimates neighbours again. It replaces the rebuild of experiment 0015. Accepted next to it: in OSD messages, no `/R` on callsigns not heard with it, and no `/P` on both callsigns unless one was heard with it. Rejected: more estimates per signal, more passes, shorter and longer averages. Measured on 0.28.7, whose decoder is experiment 0015's.

## Question

Experiment 0015 left 1890 of the 44840 `jt9` references on the six public receivers unmatched, 831 of them with another signal within 50 Hz. Its oracle decoded 396 of those once every other reference was subtracted, so what the subtraction leaves of a strong signal hides the weak one beside or below it. How much does it leave, why, and how many decodes does a deeper subtraction give for the time it costs?

## Method

- `rr73-bench run` with the preset and the two `DEEP` stages on every readable recorded FT8 slot: the 1648 October slots of the six receivers, the 441 of 13 November from four of them, 350 from Singapore and the 60 public files, 2499 slots with 60288 references. The choices below were made on all of them together, so none is held out.
- Unmatched decodes are sorted as in experiments 0013 and 0015. A text decoded in another slot of the same receiver (repeat) and one with only callsigns heard there (known) count as true here, next to the matched ones, because `jt9` misses what the deeper subtraction uncovers and the references can't score it. The rest is unexplained: false decodes, and stations heard once.
- As a check on the unexplained ones, those with a locator over 2500 km from every place of the sender's prefix are counted. OSD already rejects locators beyond 6000 km (experiment 0015), and about 4 in 5 random locators inside that lie beyond 2500 km.
- Depth: `rr73-bench subtraction --preset subtract-3-osd2`, one simulated signal per slot, 40 slots per case, the power left over the signal's power.
- False decodes and sensitivity: the synthetic sets of experiment 0015, with random locators and with `--home-locators`.
- WebKit: `tools/wasm-cost/ab.mjs` in the `e2e` container, each build with its own plan (`--plan-for`), on the 184 slots that are the 100 with the most references or the 100 slowest natively, each slot's fastest of 3 runs, builds in turn. Three workers of each build ran on every eighth of them, and the variants below on every third.
- What is still missed: `rr73-bench misses --oracle` on the 1648 October slots.

## Results

### What the old subtraction leaves

A strong, steady signal kept -30 dB of itself after 0.28.7's subtraction, for four reasons that add up differently from signal to signal:

- The model started and ended at full level. A transmission rises and falls with raised-cosine ramps of 20 ms in FT8 and one symbol in FT4.
- The start came from a search on a 5 ms grid with a parabola through its peak: 2.9 ms rms off at -18 dB and 4.6 ms at -21 dB. Every step between two tones then leaves a step in phase that the amplitude's average can't follow.
- The amplitude's 0.16 s moving average follows fading, and also lets in the noise and the neighbours of the 6 Hz around each tone. A steady signal can take a longer one.
- A signal was estimated with its neighbours still in the audio, and never again once they were out.

### The steps

Each row adds to the one before it:

| Subtraction | Matched of 60288 | True | Unexplained |
| --- | --- | --- | --- |
| 0.28.7 | 57910 | 62024 | 247 |
| OSD messages without `/R` and double `/P` | 57910 | 62022 | 237 |
| Neighbours within 2 signal widths estimated again, in place of the rebuild | 58214 | 63086 | 279 |
| Average of 0.16, 0.32 or 0.64 s, whichever suits the signal | 58301 | 63665 | 288 |
| Ramps in the model, start and frequency from the phase | 58568 | 64575 | 323 |
| Search scored by the phase from symbol to symbol | 58639 | 64909 | 335 |
| Phase correction within the estimate, neighbours within 3 widths | 58669 | 65039 | 344 |
| Phase added up over 4 parts of the signal, with a drift of its frequency (final) | 58659 | 65055 | 338 |

True decodes rise by 3031, or 4.9 %, and matched ones by 749. By group:

| Recordings | Slots | References | Matched | More true | Unexplained |
| --- | --- | --- | --- | --- | --- |
| Six receivers, October | 1648 | 44840 | 42950 to 43562 | 3063 to 4911 | 147 to 219 |
| Four of them, November | 441 | 9940 | 9599 to 9708 | 585 to 903 | 26 to 38 |
| Singapore | 350 | 4210 | 4089 to 4112 | 229 to 303 | 23 to 27 |
| Public files | 60 | 1298 | 1272 to 1277 | 237 to 279 | 51 to 54 |

The final decoder gains 3536 true decodes and loses 516. Of the gained ones 93 % sit within 50 Hz of a stronger decode, 67 % of one at least 10 dB stronger, and half of them are between -15.9 and -6.9 dB. So the gain grows with the crowd:

| Decodes in the slot, 0.28.7 | Slots | Decodes | Gain |
| --- | --- | --- | --- |
| 0 to 9 | 636 | 2426 | 0.2 % |
| 10 to 19 | 371 | 5651 | 0.7 % |
| 20 to 29 | 509 | 12414 | 2.1 % |
| 30 to 44 | 588 | 21438 | 4.7 % |
| 45 to 59 | 364 | 18355 | 7.9 % |
| 60 and more | 31 | 1987 | 13.3 % |

Unexplained decodes rise by 91 for those 3031. Of the ones with a locator and a sender in a country with one position, 21 of 89 lay over 2500 km from it before and 24 of 130 do now, which puts most of the new ones down to stations heard once.

### How it works now

`Σ x · conj(c)` over a stretch of 16 ms, with `x` the audio and `c` the model, holds the signal's amplitude there. Everything comes from these products:

1. The search mixes the band down, matches the known tones at each start within half a symbol on a 5 ms grid, and scores a start by how steadily the match's phase runs from one symbol to the next. A wrong start turns each symbol by its own tone, which makes the peak far sharper than the energy's. The turns are added up over each quarter of the transmission and the score sums the four sizes, because a drift turns the phase faster towards one end: over the whole transmission the turns cancel from 0.5 Hz/s in FT8. How the angle changes from quarter to quarter gives the drift.
2. From one symbol to the next the phase of the products turns by an angle that a frequency error sets, one that a drift makes grow along the signal, and one in proportion to the step of the tone that an error of the start sets. Newton's method on the three finds the start to 0.1 ms rms at -5 dB, 0.2 ms at -12 dB, 0.5 ms at -18 dB and 0.7 ms at -21 dB, and the drift to 0.005 Hz/s at -18 dB (200 simulated slots each). The products are turned to match, so the model isn't computed twice.
3. For each of the three averages, every stretch is predicted from those around it, less the stretch on either side, since a neighbour's beat lasts longer than one and would seem to predict it. The average with the smallest error over the whole signal wins.
4. The amplitude at the edges of the stretches, about 790 values for an FT8 signal, is subtracted with straight lines in between and kept. To estimate a signal again, the kept amplitude goes back into the products, and only the difference is subtracted.

Decodes come out strongest first. Each new one, and each older one that got a new neighbour, is then estimated again.

Power left of a simulated signal, median of 40:

| Signal | 0.28.7 | Final |
| --- | --- | --- |
| Steady, -10 dB | -15.7 dB | -22.0 dB |
| Steady, 0 dB | -24.5 dB | -31.9 dB |
| Steady, +10 dB | -29.2 dB | -41.7 dB |
| Steady, +20 dB | -30.2 dB | -52.0 dB |
| Moderate fading, +10 dB | -29.4 dB | -32.8 dB |
| Disturbed fading, +10 dB | -25.8 dB | -28.2 dB |
| Drift of 0.2 Hz/s, +10 dB | -26.0 dB | -41.8 dB |
| Drift of 0.6 Hz/s, +10 dB | -10.3 dB | -38.8 dB |

Without the four quarters and the drift the same subtraction left -28.2 dB at 0.2 Hz/s and -4.3 dB at 0.6 Hz/s, the second more than 0.28.7 does. FT8 decodes signals that drift by up to 0.8 Hz/s, which now leave -35.5 dB in place of -7.2 dB. In FT4 a drift of 3 Hz/s leaves -29.2 dB in place of -3.6 dB.

### Contest flags in OSD messages

A random payload sets the `/R` or `/P` flag of each callsign half of the time, while HF stations send `/R` hardly ever and `/P` on one side of a QSO. `standard-hf` now takes `/R` only on a callsign that an earlier decode showed with it, and `/P` on both only when one of them was heard with it. The callsigns of the QSO under way count as heard, so a QSO between two portable stations decodes as deep as any other. On the recordings this drops 10 unexplained decodes and 2 that count as true.

### False decodes and sensitivity

The three stages on 68139 synthetic slots, most of them with random locators:

| Set | 0.28.7 | Final |
| --- | --- | --- |
| Noise: 5000 FT8, 10000 FT4, 5000 LQ8, 5000 `ap-sweep` and 15000 `band-edge` slots | 0 false | 0 false |
| Stress: stages 2 and 3 at a 0 dB sync threshold on 5000 FT8 noise slots | 0 false | 0 false |
| Stress: every stage at 0 dB on 5000 FT4 noise slots | 0 false | 0 false |
| `overlap`, FT8, of 480 | 457 | 463 |
| `overlap`, FT8 with fading, of 480 | 405 | 410 |
| `overlap`, FT4, of 480 | 450 | 455 |
| `overlap` with home locators: FT8, FT8 with fading, FT4 | 458, 409, 452 | 465, 413, 455 |
| `crowded`, 40 slots of 20 overlapping signals, of 800 | 797 | 800 |

The sets with more than one signal gain 38 decodes and lose none. Every slot of `snr-sweep`, `ft4-sweep`, `ap-sweep`, `band-edge`, `late-start` and `lq8-sweep` gives the same messages as before, since one signal leaves nothing to uncover. With them come the 2 false decodes 0.28.7 also made there, one in `ft4-sweep` with fading and one in `late-start`. SNR50 is -21.6 dB in white noise and -18.8 dB with fading for FT8, -17.6 and -15.0 dB for FT4, -21.4 and -19.0 dB for LQ8.

### Time in WebKit

Three workers of each build in one session of Playwright's WebKit 26.6 on the M4, every eighth of the 184 slots, ms from the start of decoding. The workers of a build agree within 1 %, but for one of 0.28.7 whose subtraction took 115 ms a slot. The table has the middle one of each build:

| | Stage 1 ends p50, p95, max | Stage 2 ends p50, p95, max | Three stages p50, p95, max | Mean | LDPC and OSD | Subtraction |
| --- | --- | --- | --- | --- | --- | --- |
| 0.28.7 | 120, 143, 147 | 214, 280, 312 | 626, 749, 803 | 556 | 268 | 70 |
| Final | 138, 163, 165 | 260, 351, 371 | 580, 724, 869 | 552 | 253 | 88 |

The deeper subtraction costs 18 ms a slot, and LDPC and OSD give 15 ms of it back with 5 % fewer attempts. The first stage's decodes are complete 18 ms later. Over all 184 slots the final decoder ends stage 1 after 136, 162 and 173 ms (p50, p95, max) and all three stages after 538, 767 and 866 ms, with no step over 2 ms. 0.28.7 ends them after 554, 716 and 785 ms in the same session. On the A13 scale (2.2 times) the final decoder takes 1.69 s at the 95th percentile and 1.91 s for the slowest slot, inside the 2 s budget, and 0.28.7 takes 1.73 s for its slowest.

0.28.7's subtraction took 115 ms a slot in one worker of this session and in one earlier session, from the first slot to the last, against 70 ms in the others: WebKit can compile the same code worse for as long as a worker lives.

WebKit gives only the first few WebAssembly memories of a process guard pages. Workers after them check every memory access in code, and run about 35 % slower for as long as they live. These are the fast and slow workers of experiments 0014 and 0015. All figures here were taken with `JSC_useWasmFastMemory=0`, which puts every worker in the slower mode: workers of the same build then agree within 1 %. Which mode an iPhone gives the decoder is unverified.

### What it still misses

The references of the six receivers that stay unmatched, and how many of them the stages decode once every other reference is subtracted (the oracle):

| Cause | 0.28.7 | Oracle | Final | Oracle |
| --- | --- | --- | --- | --- |
| Every candidate fails, another signal within 50 Hz | 1144 | 447 | 619 | 244 |
| Every candidate fails, no signal that near, from -16 dB | 264 | 27 | 270 | 19 |
| Every candidate fails, no signal that near, below -16 dB | 160 | 20 | 153 | 9 |
| No candidate within 3.2 Hz and 0.09 s | 115 | 18 | 89 | 10 |
| Callsign that `jt9` resolved from an earlier slot | 115 | | 97 | |
| Another text decoded at the place | 77 | 8 | 33 | 11 |
| Outside the DT range, or decoded outside the match tolerance | 15 | | 17 | |
| All | 1890 | 520 | 1278 | 293 |

Experiment 0015 first set apart the references that only `jt9`'s a priori decoding gives (435) and those decodable at their exact position (116), which left 831 of the same 1890 misses beside another signal. Here they count where they lie.

Misses beside another signal fall by almost half. The ones that stand alone stay: 246 of the 264 strong ones and 139 of the 160 weak ones are the same references as before.

## Expected and measured

No hypothesis was recorded before the measurements; the acceptance rules of experiment 0013 apply.

| Measure | Rule | Measured |
| --- | --- | --- |
| True decodes or SNR50 | gain | 62024 to 65055 on 2499 recorded slots, matched references 57910 to 58659; SNR50 of single signals equal |
| False decodes on noise and stress sets | none added | none added |
| Time | three stages inside 2 s on the A13 scale | p95 1.69 s, slowest 1.91 s |
| LQ8 | tests, noise, sweep | the same messages in every slot |

## Decision

Accepted, in `subtract-3-osd2` and so in every stage and in the early pass:

- The model with the transmission's ramps, the start, the frequency and its drift from the phase, and the kept amplitudes. They have no options: this is how the decoder subtracts.
- `subtract.smooth_doublings=2`, `subtract.refit=1` and `subtract.refit_gap=3`.
- `validate.osd_messages=standard-hf` without `/R` on a callsign not heard with it, and without `/P` on both callsigns when neither was heard with it.

`subtract.restart` and `subtract.restart_max_decodes` of experiment 0015 are gone from the decoder and from `DEEP`.

Rejected, each against the row of the table above that it was tried on:

| Variant | True | Unexplained |
| --- | --- | --- |
| Shortest average 0.08 s | -279 | -2 |
| Longest average 1.28 s | +1 | +5 |
| All averages mixed, weighted by how well each predicts | -105 | +11 |
| 32 ms on either side left out of the prediction, where 11 ms was tried first | +11 | +20 |
| A level that depends on the tone, for multipath | -17 | +1 |
| Neighbours within 2 signal widths | -45 | +6 |
| Neighbours estimated again twice | +43 | -2 |
| 6 passes | +110 | +8 |
| Phase added up over 5 parts of the signal | -22 | +1 |
| Over 8 parts | -24 | -2 |
| Over 8 parts, without the drift | -60 | +5 |
| Over 12 parts | -61 | 0 |

The second estimate of the neighbours costs about 60 ms a slot in WebKit, and 6 passes put the first stage's decodes on screen about 70 ms later, for 0.07 and 0.17 % more decodes.

## Open risks

- Every setting was chosen on the recordings that measured it. Each group gains, from 2.2 % more true decodes at Singapore to 5.3 % on the six receivers. What recordings from other days and places would show is unverified.
- Unexplained decodes rise from 247 to 338. White noise can't make a false decode shaped by interference, so the noise sets don't rule them out. The share with a locator far from the sender's country fell from 24 to 18 %.
- The decoder keeps the amplitude of every decode until the slot is done, about 6 kB for an FT8 signal.
- Not tested on a device. The A13 figures scale the M4's WebKit times.

## Next

- Overlap is still the largest cause, with 619 misses, 244 of which the oracle decodes. The other 375 fail even then. Demodulating two overlapping signals together is untried on them.
- The strong, isolated misses: 270, 19 of which the oracle decodes. Frequency drift and fading across a transmission are not measured on them yet.
- LDPC and OSD take almost half of the time in WebKit, most of it the CQ hypothesis.
