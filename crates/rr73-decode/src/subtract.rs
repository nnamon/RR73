//! Signal subtraction: rebuild each decoded signal and remove it from the slot audio, so the
//! next pass sees what lies under it.
//!
//! The model is the complex form of the transmitted GFSK waveform, `c(k) = e^{jφ(k)}`, with
//! the same phase as `rr73_ft8::synth::gfsk` (whose output is `sin φ(k)`): the frequency
//! deviation is the sum of Gaussian-smoothed rectangular pulses, one per symbol, truncated to
//! three symbols, with the first and last tones extended by one symbol (QEX 2020, section 5),
//! and the amplitude rises and falls with the transmission's ramps. A test checks the model
//! against the codec sample by sample.
//!
//! For a received real signal `x = Re{A(t) c(t)} + rest`, the product `x · conj(c)` equals
//! `A/2` plus a term at twice the carrier frequency plus everything else mixed down. A moving
//! average keeps `A/2`, so `A(t)` follows fading; `Re{A(t) c(t)}` is then subtracted. A longer
//! average lets less noise and less of the signal's neighbours through, and a shorter one follows
//! faster fading, so each signal takes the length that suits it.
//!
//! The averages stand 16 ms apart with straight lines between them, so a few hundred values say
//! what was subtracted. A decode is estimated again with its neighbours removed by putting those
//! values back into the products and subtracting the difference (experiment 0016).
//!
//! Subtraction is only as good as the model's timing and frequency. The decoder's grid puts
//! the start within a quarter symbol (40 ms for FT8) and the frequency within a quarter tone
//! spacing, so the optional refinement first searches the start on a 5 ms grid by matching the
//! known tones against the audio mixed down and decimated to 32 samples per symbol. The products
//! give what is left: from each symbol to the next their phase turns by an angle that a frequency
//! error sets, one that a drift of the frequency makes grow along the signal, and one in proportion
//! to the step of the tone that an error of the start sets. That places the start to about 0.1 ms on
//! a strong signal and 0.7 ms at -21 dB.

use std::f64::consts::{PI, TAU};
use std::sync::OnceLock;

use rr73_dsp::{Complex32, Complex64};
use rr73_ft8::Mode;

use crate::layout::FrameLayout;
use crate::report::Decode;
use crate::stages::Subtractor;

/// Sample rate of slot audio, in Hz.
const FS: f64 = 12_000.0;

/// Decimated samples per symbol used by the refinement search.
const REFINE_SAMPLES_PER_SYMBOL: usize = 32;

/// Samples per block of the model. A symbol is a whole number of blocks: 60 in FT8 and 18 in FT4.
const BLOCK: usize = 32;

/// Blocks between two values of the amplitude: 16 ms, 10 to an FT8 symbol and 3 to an FT4 symbol.
const STRETCH: usize = 6;

/// Partial sums kept side by side, so that a sum over a block vectorises.
const LANES: usize = 4;

/// Parts of a transmission over which the turns of the phase are added up apart. Over all of it they
/// cancel from a drift of 0.5 Hz/s in FT8, and signals are decoded with up to 0.8 Hz/s.
const PARTS: usize = 4;

const ZERO: Complex64 = Complex64::new(0.0, 0.0);

/// Buffers reused across subtractions. Sized on first use; the largest hold a value for each of
/// the 4740 blocks of an FT8 signal.
#[derive(Clone, Debug, Default)]
pub struct SubtractScratch {
    /// The modulation phase at the middle of each block, in radians.
    phases: Vec<f64>,
    /// The model at the middle of each block.
    factors: Vec<Complex64>,
    /// `Σ x · conj(c)` and `Σ |c|²` over each stretch, then over the stretches before each edge.
    products: Vec<(Complex64, f64)>,
    sums: Vec<(Complex64, f64)>,
    /// `Σ x · conj(c)` over each symbol.
    matches: Vec<Complex64>,
    /// How far the signal's phase runs ahead of the model's at the edges of stretches.
    ahead: Vec<Complex64>,
    /// The amplitude an estimate adds to the audio, at the same edges.
    change: Vec<Complex32>,
    /// The refinement search: the audio mixed down, one value per block, and the model there.
    mixed: Parts,
    reference: Parts,
    scores: Vec<f64>,
}

/// Complex values with their parts apart, so that loops over them vectorise.
#[derive(Clone, Debug, Default)]
struct Parts {
    re: Vec<f32>,
    im: Vec<f32>,
}

impl Parts {
    fn clear(&mut self) {
        self.re.clear();
        self.im.clear();
    }

    fn push(&mut self, v: Complex64) {
        self.re.push(v.re as f32);
        self.im.push(v.im as f32);
    }
}

/// Subtracts decodes with the complex GFSK model.
#[derive(Clone, Debug, PartialEq)]
pub struct ModelSubtract {
    /// Length of the shortest moving average that estimates the complex amplitude, in seconds.
    pub smooth_s: f32,
    /// How many longer averages are tried, each twice as long as the one before.
    pub smooth_doublings: usize,
    /// Finds each signal's start and frequency from its known tones, where the decode only comes
    /// near them.
    pub refine: bool,
}

impl Subtractor for ModelSubtract {
    fn name(&self) -> &'static str {
        "model"
    }

    fn take(
        &self,
        layout: &FrameLayout,
        audio: &mut [f32],
        decode: &Decode,
        held: &mut Held,
        scratch: &mut SubtractScratch,
    ) {
        let tones = rr73_ft8::tones::from_payload(layout.mode, &decode.payload);
        if held.amplitude.is_empty() {
            held.at = self.place(layout, &tones, audio, decode, scratch);
        }
        take(layout, &tones, audio, held, self.fit(), scratch);
    }
}

/// How [`take`] fits the model to the audio.
#[derive(Clone, Copy, Debug)]
struct Fit {
    /// The length of the shortest moving average, in samples.
    smooth: usize,
    /// How many longer ones a signal may take, each twice as long as the one before.
    doublings: usize,
    /// Corrects the start and frequency by the phase of the products.
    phase: bool,
}

impl ModelSubtract {
    fn fit(&self) -> Fit {
        Fit {
            smooth: ((f64::from(self.smooth_s) * FS).round() as usize).max(1),
            doublings: self.smooth_doublings,
            phase: self.refine,
        }
    }

    /// Where `decode` sits in `audio`: as decoded, or as a search with its `tones` finds it.
    fn place(
        &self,
        layout: &FrameLayout,
        tones: &[u8],
        audio: &[f32],
        decode: &Decode,
        scratch: &mut SubtractScratch,
    ) -> Placement {
        let coarse = Placement {
            start: ((f64::from(decode.dt_s) + f64::from(layout.start_offset_s)) * FS).round() as isize,
            freq_hz: f64::from(decode.freq_hz),
        };
        if self.refine {
            refine(layout, tones, audio, coarse, scratch)
        } else {
            coarse
        }
    }
}

/// What [`Subtractor::take`] took out of the audio: where the model sat, and its complex amplitude
/// at the edges of the stretches from the first block that reaches into the audio. Empty before the
/// first time. About 6 kB for an FT8 signal.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Held {
    at: Placement,
    amplitude: Vec<Complex32>,
}

/// Where a signal sits in the slot.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Placement {
    /// Sample of the start of symbol 0 (may be negative).
    pub start: isize,
    /// Base-tone frequency, in Hz.
    pub freq_hz: f64,
}

/// The frequency pulse of `mode` at 12 kHz, over three symbols: `p[i]` for
/// `t = i / n - 1.5` symbols, in tone spacings.
fn pulse(mode: Mode, n: usize, bt: f64) -> &'static [f64] {
    static FT8: OnceLock<Vec<f64>> = OnceLock::new();
    static FT4: OnceLock<Vec<f64>> = OnceLock::new();
    let build = || {
        let k = std::f64::consts::PI * (2.0 / std::f64::consts::LN_2).sqrt();
        (0..3 * n)
            .map(|i| {
                let t = i as f64 / n as f64 - 1.5;
                (erf(k * bt * (t + 0.5)) - erf(k * bt * (t - 0.5))) / 2.0
            })
            .collect()
    };
    match mode {
        Mode::Ft8 | Mode::Lq8 => FT8.get_or_init(build),
        Mode::Ft4 => FT4.get_or_init(build),
    }
}

/// Running sums of [`pulse`]: `cum[j]` is the sum of the first `j` values (`3n + 1` entries).
fn pulse_sums(mode: Mode, n: usize, bt: f64) -> &'static [f64] {
    static FT8: OnceLock<Vec<f64>> = OnceLock::new();
    static FT4: OnceLock<Vec<f64>> = OnceLock::new();
    let build = || {
        let p = pulse(mode, n, bt);
        let mut acc = 0.0;
        let mut out = Vec::with_capacity(p.len() + 1);
        out.push(0.0);
        for v in p {
            acc += v;
            out.push(acc);
        }
        out
    };
    match mode {
        Mode::Ft8 | Mode::Lq8 => FT8.get_or_init(build),
        Mode::Ft4 => FT4.get_or_init(build),
    }
}

/// Fills `out` with `θ(k)` at `k = d/2, d/2 + d, ...` (the centres of blocks of `d` samples)
/// for every whole block of a transmission of `tones`. Uses the pulse's running sums, so the
/// cost is one product per block and three per symbol.
fn phase_at_block_centres(layout: &FrameLayout, tones: &[u8], d: usize, out: &mut Vec<f64>) {
    out.clear();
    let n = layout.samples_per_symbol;
    let count = tones.len();
    if count == 0 || n == 0 || d == 0 {
        return;
    }
    let cum = pulse_sums(layout.mode, n, f64::from(layout.mode.params().gfsk_bt));
    let step = std::f64::consts::TAU / n as f64;
    let (s0, s1, s2) = (cum[n], cum[2 * n] - cum[n], cum[3 * n] - cum[2 * n]);
    let tone = |i: isize| f64::from(tones[i.clamp(0, count as isize - 1) as usize]);
    let blocks = count * n / d;
    let mut theta = 0.0;
    let mut k = d / 2;
    for s in 0..count {
        let (prev, here, next) = (tone(s as isize - 1), tone(s as isize), tone(s as isize + 1));
        while k < (s + 1) * n && out.len() < blocks {
            let r = k - s * n;
            let within = prev * (cum[2 * n + r] - cum[2 * n]) + here * (cum[n + r] - cum[n]) + next * cum[r];
            out.push(theta + step * within);
            k += d;
        }
        theta += step * (prev * s2 + here * s1 + next * s0);
    }
}

/// `e^{2πj · turns}`, to about 1e-11.
fn unit(turns: f64) -> Complex64 {
    let quarter = (turns * 4.0).round_ties_even();
    let x = (turns - quarter / 4.0) * TAU;
    let x2 = x * x;
    const S: [f64; 5] = [1.0 / 6.0, 1.0 / 20.0, 1.0 / 42.0, 1.0 / 72.0, 1.0 / 110.0];
    const C: [f64; 6] = [
        1.0 / 2.0,
        1.0 / 12.0,
        1.0 / 30.0,
        1.0 / 56.0,
        1.0 / 90.0,
        1.0 / 132.0,
    ];
    let series = |terms: &[f64]| terms.iter().rev().fold(1.0, |acc, t| 1.0 - x2 * t * acc);
    let (sin, cos) = (x * series(&S), series(&C));
    match (quarter as i64).rem_euclid(4) {
        0 => Complex64::new(cos, sin),
        1 => Complex64::new(-sin, cos),
        2 => Complex64::new(-cos, -sin),
        _ => Complex64::new(sin, -cos),
    }
}

/// One block of a complex signal, its parts apart so that loops over it vectorise.
#[derive(Clone, Copy, Debug)]
struct Wave {
    re: [f32; BLOCK],
    im: [f32; BLOCK],
}

/// How the phase runs over a block of a symbol, about the block's middle. Of the two symbols beside
/// it only the nearer one counts: the other's pulse has fallen to 1e-4 at most by the middle of the
/// symbol, which leaves the model out by less than 3e-5 of its amplitude.
#[derive(Clone, Debug)]
struct Shape {
    /// For a unit tone in this symbol, in radians.
    own: [f32; BLOCK],
    /// For a unit tone in the symbol before, in a block of the first half, or in the next one.
    other: [f32; BLOCK],
    /// No other symbol reaches into the block: its shape is the same as every such block's.
    alone: bool,
}

fn shapes(mode: Mode, n: usize, bt: f64) -> &'static [Shape] {
    static FT8: OnceLock<Vec<Shape>> = OnceLock::new();
    static FT4: OnceLock<Vec<Shape>> = OnceLock::new();
    let build = || {
        let cum = pulse_sums(mode, n, bt);
        let step = TAU / n as f64;
        (0..n / BLOCK)
            .map(|b| {
                // The pulse of a symbol, 0 to 2 symbols after it started, over this block.
                let of = |symbols: usize| -> [f32; BLOCK] {
                    let at = symbols * n + b * BLOCK;
                    std::array::from_fn(|r| (step * (cum[at + r] - cum[at + BLOCK / 2])) as f32)
                };
                let other = of(if 2 * b < n / BLOCK { 2 } else { 0 });
                Shape {
                    own: of(1),
                    alone: other.iter().all(|x| x.abs() < 1e-6),
                    other,
                }
            })
            .collect()
    };
    match mode {
        Mode::Ft8 | Mode::Lq8 => FT8.get_or_init(build),
        Mode::Ft4 => FT4.get_or_init(build),
    }
}

/// The complex model `c(k) = e(k) e^{j(2π f k / fs + θ(k))}`, a block at a time: a factor at the
/// block's middle, where the phase is exact, and a wave about it. The wave has at most 0.52 rad of
/// modulation, whose sine and cosine are short series, on a carrier that is the same in every
/// block. No rotation runs from block to block, so rounding cannot drift.
struct Model<'a> {
    tones: &'a [u8],
    shapes: &'static [Shape],
    /// θ at the middle of each block, in radians, and `e^{j(2π f k / fs + θ)}` there.
    phases: &'a [f64],
    factors: &'a [Complex64],
    /// The carrier about the middle of a block.
    carrier: Wave,
    /// Of each tone, the wave of a block that no other tone reaches into.
    steady: [Wave; 8],
    /// Samples over which the transmission rises at its start and falls at its end.
    rise: usize,
}

impl<'a> Model<'a> {
    fn new(
        layout: &FrameLayout,
        tones: &'a [u8],
        freq_hz: f64,
        phases: &'a mut Vec<f64>,
        factors: &'a mut Vec<Complex64>,
    ) -> Self {
        phase_at_block_centres(layout, tones, BLOCK, phases);
        let turns = freq_hz / FS;
        factors.clear();
        factors.extend(
            phases
                .iter()
                .enumerate()
                .map(|(j, theta)| unit(turns * (j * BLOCK + BLOCK / 2) as f64 + theta / TAU)),
        );
        let carrier: [Complex64; BLOCK] =
            std::array::from_fn(|r| unit(turns * (r as f64 - (BLOCK / 2) as f64)));
        let carrier = Wave {
            re: carrier.map(|c| c.re as f32),
            im: carrier.map(|c| c.im as f32),
        };
        let shapes = shapes(
            layout.mode,
            layout.samples_per_symbol,
            f64::from(layout.mode.params().gfsk_bt),
        );
        let steady = shapes.iter().find(|s| s.alone);
        Self {
            tones,
            shapes,
            phases,
            factors,
            carrier,
            steady: std::array::from_fn(|tone| {
                steady.map_or(carrier, |shape| on_carrier(&carrier, shape, tone as f32, 0.0))
            }),
            rise: match layout.mode {
                Mode::Ft8 | Mode::Lq8 => layout.samples_per_symbol / 8,
                Mode::Ft4 => layout.samples_per_symbol,
            },
        }
    }

    /// The wave of block `j`, built in `room` where no table has it, and the mean of `|c|²` over
    /// the block.
    fn wave<'b>(&'b self, j: usize, room: &'b mut Wave) -> (&'b Wave, f64) {
        let after = self.phases.len() - 1 - j;
        let (symbol, within) = (j / self.shapes.len(), j % self.shapes.len());
        let (shape, here) = (&self.shapes[within], self.tones[symbol]);
        let shaped = j.min(after) * BLOCK < self.rise;
        if shape.alone && !shaped {
            return (&self.steady[usize::from(here) & 7], 1.0);
        }
        let other = if 2 * within < self.shapes.len() {
            symbol.saturating_sub(1)
        } else {
            (symbol + 1).min(self.tones.len() - 1)
        };
        *room = on_carrier(
            &self.carrier,
            shape,
            f32::from(here),
            f32::from(self.tones[other]),
        );
        let power = if shaped { self.shape(j, after, room) } else { 1.0 };
        (room, power)
    }

    /// Gives block `j`, with `after` blocks after it, the raised cosine that starts or ends the
    /// transmission, and returns the mean square of what it scaled the block by.
    fn shape(&self, j: usize, after: usize, wave: &mut Wave) -> f64 {
        let mut power = 0.0;
        for r in 0..BLOCK {
            let from_end = (j * BLOCK + r).min(after * BLOCK + BLOCK - 1 - r);
            let level = if from_end < self.rise {
                0.5 - 0.5 * (PI * from_end as f64 / self.rise as f64).cos()
            } else {
                1.0
            };
            wave.re[r] *= level as f32;
            wave.im[r] *= level as f32;
            power += level * level;
        }
        power / BLOCK as f64
    }

    /// The tone the model sends at the edge before block `j`, between two tones while it steps from
    /// one to the other.
    fn tone(&self, j: usize) -> f64 {
        let j = j.clamp(1, self.phases.len() - 1);
        (self.phases[j] - self.phases[j - 1]) * self.shapes.len() as f64 / TAU
    }
}

/// The wave of a block of `shape` with the tone `own` in its symbol and `other` in the one that
/// reaches into it.
fn on_carrier(carrier: &Wave, shape: &Shape, own: f32, other: f32) -> Wave {
    let mut wave = Wave {
        re: [0.0; BLOCK],
        im: [0.0; BLOCK],
    };
    for r in 0..BLOCK {
        let x = own * shape.own[r] + other * shape.other[r];
        let x2 = x * x;
        let sin = x - x * x2 * (1.0 / 6.0 - x2 * (1.0 / 120.0));
        let cos = 1.0 - x2 * (0.5 - x2 * (1.0 / 24.0 - x2 * (1.0 / 720.0)));
        let (re, im) = (carrier.re[r], carrier.im[r]);
        wave.re[r] = re * cos - im * sin;
        wave.im[r] = re * sin + im * cos;
    }
    wave
}

/// The blocks of a signal of `tones` that starts at sample `start` which reach into `audio`.
fn blocks_within(layout: &FrameLayout, tones: &[u8], audio: &[f32], start: isize) -> std::ops::Range<usize> {
    let count = (tones.len() * layout.samples_per_symbol / BLOCK) as isize;
    let from = (-start).div_euclid(BLOCK as isize).clamp(0, count);
    let to = (audio.len() as isize - start + BLOCK as isize - 1)
        .div_euclid(BLOCK as isize)
        .clamp(from, count);
    if audio.is_empty() {
        0..0
    } else {
        from as usize..to as usize
    }
}

/// The block of `audio` that starts at sample `start`, 0 where it reaches past an end, and which of
/// its samples lie inside.
fn read(audio: &[f32], start: isize) -> ([f32; BLOCK], std::ops::Range<usize>) {
    let rest = usize::try_from(start).ok().and_then(|s| audio.get(s..));
    if let Some(whole) = rest.and_then(|rest| rest.first_chunk()) {
        return (*whole, 0..BLOCK);
    }
    let mut block = [0.0; BLOCK];
    let within = |r: usize| usize::try_from(start + r as isize).is_ok_and(|i| i < audio.len());
    let from = (0..BLOCK).find(|&r| within(r)).unwrap_or(BLOCK);
    let to = (from..BLOCK).find(|&r| !within(r)).unwrap_or(BLOCK);
    for (r, x) in block.iter_mut().enumerate().take(to).skip(from) {
        *x = audio[(start + r as isize) as usize];
    }
    (block, from..to)
}

/// Writes the samples of `inside` of a block that [`read`] gave back to `audio`.
fn write(audio: &mut [f32], start: isize, block: &[f32; BLOCK], inside: std::ops::Range<usize>) {
    let at = usize::try_from(start + inside.start as isize).unwrap_or(audio.len());
    if let Some(to) = audio.get_mut(at..at + inside.len()) {
        to.copy_from_slice(&block[inside]);
    }
}

/// `Σ x · conj(w)` over a block.
fn correlate(x: &[f32; BLOCK], w: &Wave) -> Complex64 {
    let (mut re, mut im) = ([0.0f32; LANES], [0.0f32; LANES]);
    let parts =
        w.re.as_chunks::<LANES>()
            .0
            .iter()
            .zip(w.im.as_chunks::<LANES>().0);
    for (x, (c, s)) in x.as_chunks::<LANES>().0.iter().zip(parts) {
        for l in 0..LANES {
            re[l] += x[l] * c[l];
            im[l] -= x[l] * s[l];
        }
    }
    Complex64::new(
        f64::from(re.iter().sum::<f32>()),
        f64::from(im.iter().sum::<f32>()),
    )
}

/// Adds `Re{A w}` to a block, with `A` at `from` at its first sample and changing by `by` with each.
fn add(x: &mut [f32; BLOCK], w: &Wave, from: Complex64, by: Complex64) {
    let (re, im) = (from.re as f32, from.im as f32);
    let (dre, dim) = (by.re as f32, by.im as f32);
    for (r, x) in x.iter_mut().enumerate() {
        let k = r as f32;
        *x += (re + dre * k) * w.re[r] - (im + dim * k) * w.im[r];
    }
}

fn wide(a: Complex32) -> Complex64 {
    Complex64::new(f64::from(a.re), f64::from(a.im))
}

/// The amplitude where block `n` of `count` starts and its change per sample, for [`add`], from the
/// amplitude at the `edges` of the stretches.
fn line(edges: &[Complex32], n: usize, count: usize) -> (Complex64, Complex64) {
    let i = n / STRETCH;
    let blocks = STRETCH.min(count - i * STRETCH);
    let from = wide(edges[i]);
    let by = (wide(edges[i + 1]) - from) / (blocks * BLOCK) as f64;
    (from + by * ((n - i * STRETCH) * BLOCK) as f64, by)
}

/// Subtracts the model of `tones` at `held.at` from `audio`, with the complex amplitude that fits
/// it best, and keeps the amplitude in `held`. A signal that is out already is estimated again, as
/// if it had been put back, and the difference is subtracted.
fn take(
    layout: &FrameLayout,
    tones: &[u8],
    audio: &mut [f32],
    held: &mut Held,
    fit: Fit,
    scratch: &mut SubtractScratch,
) {
    let blocks = blocks_within(layout, tones, audio, held.at.start);
    let (first, count) = (blocks.start, blocks.len());
    if count == 0 {
        held.amplitude.clear();
        return;
    }
    let SubtractScratch {
        phases,
        factors,
        products,
        sums,
        matches,
        ahead,
        change,
        ..
    } = scratch;
    let model = Model::new(layout, tones, held.at.freq_hz, phases, factors);
    let start = |n: usize| held.at.start + ((first + n) * BLOCK) as isize;
    let mut room = model.carrier;
    let edges = count.div_ceil(STRETCH) + 1;
    let out_already = held.amplitude.len() == edges;

    // The products, with what is out already put back.
    products.clear();
    products.resize(edges - 1, (ZERO, 0.0));
    matches.clear();
    matches.resize(tones.len(), ZERO);
    for n in 0..count {
        let j = first + n;
        let factor = model.factors[j];
        let (wave, power) = model.wave(j, &mut room);
        let (mut x, inside) = read(audio, start(n));
        if out_already {
            let (from, by) = line(&held.amplitude, n, count);
            add(&mut x, wave, from * factor, by * factor);
            x[..inside.start].fill(0.0);
            x[inside.end..].fill(0.0);
        }
        let product = correlate(&x, wave) * factor.conj();
        matches[j / model.shapes.len()] += product;
        let stretch = &mut products[n / STRETCH];
        stretch.0 += product;
        stretch.1 += power * inside.len() as f64;
    }

    // What the phase of the products says about the start and the frequency.
    let turning = if fit.phase {
        turning(layout, tones, matches)
    } else {
        Turning::default()
    };
    // How far the signal's phase runs ahead of the model's at the edge before block `j`.
    let ahead_at = |j: usize| {
        let from_middle = j as f64 / model.shapes.len() as f64 - 0.5 * tones.len() as f64;
        let turned = (turning.turn + 0.5 * turning.bend * from_middle) * from_middle;
        unit((turned + turning.lean * model.tone(j)) / TAU)
    };
    sums.clear();
    sums.push((ZERO, 0.0));
    ahead.clear();
    let mut sum = (ZERO, 0.0);
    for (i, (product, power)) in products.iter().enumerate() {
        ahead.push(ahead_at(first + i * STRETCH));
        let middle = i * STRETCH + STRETCH.min(count - i * STRETCH) / 2;
        sum.0 += product * ahead_at(first + middle).conj();
        sum.1 += power;
        sums.push(sum);
    }
    ahead.push(ahead_at(first + count));

    // The amplitude that fits, and how it differs from what is out.
    let reach = fitting_reach(sums, (fit.smooth / 2 / (STRETCH * BLOCK)).max(1), fit.doublings);
    if !out_already {
        held.amplitude.clear();
        held.amplitude.resize(edges, Complex32::new(0.0, 0.0));
    }
    change.clear();
    for (e, (ahead, out)) in ahead.iter().zip(&mut held.amplitude).enumerate() {
        let (product, power) = between(sums, e.saturating_sub(reach), (e + reach).min(edges - 1));
        let a = product * ahead * (2.0 / power.max(f64::MIN_POSITIVE));
        let a = Complex32::new(a.re as f32, a.im as f32);
        change.push(*out - a);
        *out = a;
    }
    for n in 0..count {
        let j = first + n;
        let factor = model.factors[j];
        let (wave, _) = model.wave(j, &mut room);
        let (from, by) = line(change, n, count);
        let (mut x, inside) = read(audio, start(n));
        add(&mut x, wave, from * factor, by * factor);
        write(audio, start(n), &x, inside);
    }
}

/// `Σ x · conj(c)` and `Σ |c|²` over the stretches between two edges.
fn between(sums: &[(Complex64, f64)], from: usize, to: usize) -> (Complex64, f64) {
    (sums[to].0 - sums[from].0, sums[to].1 - sums[from].1)
}

/// How many stretches either side of an edge a signal's average runs over: `shortest`, or the one
/// of its `doublings` that best predicts each stretch of the signal from those around it. The
/// stretches next to it are left out of its prediction, as a neighbour's beat lasts longer than a
/// stretch and would seem to predict it.
fn fitting_reach(sums: &[(Complex64, f64)], shortest: usize, doublings: usize) -> usize {
    let last = sums.len() - 1;
    let misfit = |reach: usize| -> f64 {
        (0..last)
            .map(|i| {
                let (lo, hi) = (i.saturating_sub(reach), (i + 1 + reach).min(last));
                let own = between(sums, i, i + 1);
                let around = between(sums, lo, hi);
                let near = between(sums, i.saturating_sub(1).max(lo), (i + 2).min(hi));
                let power = (around.1 - near.1).max(f64::MIN_POSITIVE);
                (own.0 - (around.0 - near.0) * (own.1 / power)).norm_sqr()
            })
            .sum()
    };
    let mut best = (shortest, f64::INFINITY);
    if doublings > 0 {
        for k in 0..=doublings {
            let of = misfit(shortest << k);
            if of < best.1 {
                best = (shortest << k, of);
            }
        }
    }
    best.0
}

/// `Σ x · w` of a real and a complex signal of the same length.
fn mix(x: &[f32], w: &Parts) -> Complex64 {
    let (mut re, mut im) = ([0.0f32; LANES], [0.0f32; LANES]);
    let (x, x_rest) = x.as_chunks::<LANES>();
    let (c, c_rest) = w.re.as_chunks::<LANES>();
    let (s, s_rest) = w.im.as_chunks::<LANES>();
    for (l, (x, (c, s))) in x_rest.iter().zip(c_rest.iter().zip(s_rest)).enumerate() {
        re[l] = x * c;
        im[l] = x * s;
    }
    for (x, (c, s)) in x.iter().zip(c.iter().zip(s)) {
        for l in 0..LANES {
            re[l] += x[l] * c[l];
            im[l] += x[l] * s[l];
        }
    }
    Complex64::new(
        f64::from(re.iter().sum::<f32>()),
        f64::from(im.iter().sum::<f32>()),
    )
}

/// One symbol of a [`Parts`]: `len` values from `at`, or none where it ends before them.
fn symbol(p: &Parts, at: usize, len: usize) -> Option<(&[f32], &[f32])> {
    Some((p.re.get(at..at + len)?, p.im.get(at..at + len)?))
}

/// `Σ y · r` over a symbol.
fn dot((yr, yi): (&[f32], &[f32]), (rr, ri): (&[f32], &[f32])) -> Complex64 {
    let (mut re, mut im) = ([0.0f32; LANES], [0.0f32; LANES]);
    let y = yr.as_chunks::<LANES>().0.iter().zip(yi.as_chunks::<LANES>().0);
    let r = rr.as_chunks::<LANES>().0.iter().zip(ri.as_chunks::<LANES>().0);
    for ((yr, yi), (rr, ri)) in y.zip(r) {
        for l in 0..LANES {
            re[l] += yr[l] * rr[l] - yi[l] * ri[l];
            im[l] += yr[l] * ri[l] + yi[l] * rr[l];
        }
    }
    Complex64::new(
        f64::from(re.iter().sum::<f32>()),
        f64::from(im.iter().sum::<f32>()),
    )
}

/// How the phase of a signal's match turns from each symbol to the next, in radians: by `turn` in the
/// middle of the transmission, `bend` more with each symbol from there on, and `lean` for each step
/// of the tone.
#[derive(Clone, Copy, Debug, Default)]
struct Turning {
    turn: f64,
    bend: f64,
    lean: f64,
}

/// Phase of a match for each step of the tone and each sample that a signal starts late, in radians.
fn lean_per_sample(layout: &FrameLayout) -> f64 {
    -TAU * f64::from(layout.tone_spacing_hz) / FS
}

/// `Σ z · conj(y)` over each part of a transmission, with `z` the match of a symbol and `y` that of
/// the one before, out of `count` symbols.
fn turns_by_part(matches: impl Iterator<Item = Complex64>, count: usize) -> [Complex64; PARTS] {
    let mut parts = [ZERO; PARTS];
    let mut last = ZERO;
    for (s, z) in matches.enumerate().take(count) {
        if s > 0 {
            parts[(s - 1) * PARTS / (count - 1)] += z * last.conj();
        }
        last = z;
    }
    parts
}

/// The turning that the [`turns_by_part`] of `count` symbols show, without a lean.
fn steady_turning(parts: &[Complex64; PARTS], count: usize) -> Turning {
    let step = parts
        .windows(2)
        .map(|p| p[1] * p[0].conj())
        .sum::<Complex64>()
        .arg();
    let back = |k: usize| step * ((PARTS - 1) as f64 / 2.0 - k as f64);
    let straight: Complex64 = parts
        .iter()
        .enumerate()
        .map(|(k, p)| p * unit(back(k) / TAU))
        .sum();
    Turning {
        turn: straight.arg(),
        bend: step * PARTS as f64 / (count.max(2) - 1) as f64,
        lean: 0.0,
    }
}

/// How the phase of `matches`, `Σ x · conj(c)` over each symbol of `tones`, turns. No turning where
/// the matches show none, or a start more than 8 ms off, further than the search leaves it.
fn turning(layout: &FrameLayout, tones: &[u8], matches: &[Complex64]) -> Turning {
    let middle = 0.5 * tones.len() as f64;
    let turned: Vec<(Complex64, [f64; 3])> = matches
        .windows(2)
        .zip(tones.windows(2))
        .enumerate()
        .map(|(s, (z, tone))| {
            let step = f64::from(tone[1]) - f64::from(tone[0]);
            (z[1] * z[0].conj(), [1.0, (s + 1) as f64 - middle, step])
        })
        .collect();
    let rough = steady_turning(&turns_by_part(matches.iter().copied(), tones.len()), tones.len());
    fit_turning(&turned, rough)
        .filter(|t| (t.lean / lean_per_sample(layout)).abs() <= 0.008 * FS)
        .unwrap_or_default()
}

/// Fits `turned`, what the match of each symbol makes with the one before and how much of `turn`,
/// `bend` and `lean` it holds: Newton's method on `Σ Re(p · e^{-jφ})`, with `φ` the angle they come
/// to, from the start given. `None` when it leads to no peak.
fn fit_turning(turned: &[(Complex64, [f64; 3])], from: Turning) -> Option<Turning> {
    let mut at = [from.turn, from.bend, from.lean];
    for _ in 0..4 {
        // The sum's slope by each unknown, and its curvature.
        let (mut slope, mut curve) = ([0.0; 3], [[0.0; 3]; 3]);
        for (p, x) in turned {
            let left = p * unit(-(at[0] * x[0] + at[1] * x[1] + at[2] * x[2]) / TAU);
            for i in 0..3 {
                slope[i] += left.im * x[i];
                for j in 0..3 {
                    curve[i][j] += left.re * x[i] * x[j];
                }
            }
        }
        // Gaussian elimination. The curvature of a peak has positive pivots, clear of rounding when
        // every step of the tone is the same.
        let whole = [curve[0][0], curve[1][1], curve[2][2]];
        for i in 0..3 {
            let peak = whole[i] > 0.0 && curve[i][i] > 1e-9 * whole[i];
            if !peak {
                return None;
            }
            let above = curve[i];
            for j in i + 1..3 {
                let share = curve[j][i] / above[i];
                curve[j] = std::array::from_fn(|k| curve[j][k] - share * above[k]);
                slope[j] -= share * slope[i];
            }
        }
        for i in (0..3).rev() {
            let known: f64 = (i + 1..3).map(|k| curve[i][k] * slope[k]).sum();
            slope[i] = (slope[i] - known) / curve[i][i];
            at[i] += slope[i];
        }
    }
    let [turn, bend, lean] = at;
    Some(Turning { turn, bend, lean })
}

/// Finds the start and frequency of a signal by matching its tones against `audio`: the start to
/// about 1 ms. Returns the input when the audio does not cover the signal.
pub fn refine(
    layout: &FrameLayout,
    tones: &[u8],
    audio: &[f32],
    coarse: Placement,
    scratch: &mut SubtractScratch,
) -> Placement {
    let n = layout.samples_per_symbol;
    let d = (n / REFINE_SAMPLES_PER_SYMBOL).max(1);
    let total = tones.len() * n;
    if total == 0 || audio.is_empty() {
        return coarse;
    }
    let SubtractScratch {
        phases,
        mixed,
        reference,
        scores,
        ..
    } = scratch;
    // Mix down around the middle of the signal's tones and sum blocks of d samples.
    let centre = coarse.freq_hz + 0.5 * (layout.tones as f64 - 1.0) * f64::from(layout.tone_spacing_hz);
    let radius = (n / 2) as isize;
    let from_block = (coarse.start - radius).div_euclid(d as isize);
    let to_block = (coarse.start + total as isize + radius).div_euclid(d as isize) + 1;
    let turns = -centre / FS;
    let mut oscillator = Parts::default();
    for i in 0..d {
        oscillator.push(unit(turns * i as f64));
    }
    mixed.clear();
    let mut partial = vec![0.0f32; d];
    for b in from_block..to_block {
        let s0 = b * d as isize;
        let whole = usize::try_from(s0).ok().and_then(|s| audio.get(s..s + d));
        let block = whole.unwrap_or_else(|| {
            for (i, x) in partial.iter_mut().enumerate() {
                let at = usize::try_from(s0 + i as isize).ok();
                *x = at.and_then(|at| audio.get(at)).copied().unwrap_or(0.0);
            }
            &partial
        });
        mixed.push(mix(block, &oscillator) * unit(turns * s0 as f64));
    }
    // The model at block centres, relative to the mixing frequency, conjugated.
    let offset = (coarse.freq_hz - centre) / FS;
    phase_at_block_centres(layout, tones, d, phases);
    reference.clear();
    for (m, theta) in phases.iter().enumerate() {
        reference.push(unit(theta / TAU + offset * (m * d + d / 2) as f64).conj());
    }
    let per_symbol = (n / d).max(1);
    // The match of each symbol with the model `shift` blocks after the first mixed one. It goes
    // round once for each error of 6.25 Hz, so its turn from symbol to symbol reads the error.
    let symbols = |shift: isize| {
        let shift = usize::try_from(shift).unwrap_or(usize::MAX / 2);
        let (mixed, reference) = (&*mixed, &*reference);
        (0..phases.len() / per_symbol).map(move |s| {
            let at = s * per_symbol;
            let pair = symbol(mixed, shift + at, per_symbol).zip(symbol(reference, at, per_symbol));
            pair.map_or(ZERO, |(y, r)| dot(y, r))
        })
    };
    let nominal = coarse.start.div_euclid(d as isize) - from_block;
    let span = radius / d as isize;
    let mut best = (f64::NEG_INFINITY, nominal);
    scores.clear();
    for shift in (nominal - span)..=(nominal + span) {
        // Symbols in step with the one before them. A wrong start turns each by its own tone, so
        // the peak is far sharper than that of the energy in the symbols.
        let score = turns_by_part(symbols(shift), tones.len())
            .iter()
            .map(|p| p.norm())
            .sum();
        scores.push(score);
        if score > best.0 {
            best = (score, shift);
        }
    }
    if !best.0.is_finite() || best.0 <= 0.0 {
        return coarse;
    }
    let at = (best.1 - (nominal - span)) as usize;
    let frac = if at > 0 && at + 1 < scores.len() {
        let (a, b, c) = (scores[at - 1], scores[at], scores[at + 1]);
        let den = a - 2.0 * b + c;
        if den < 0.0 {
            (0.5 * (a - c) / den).clamp(-0.5, 0.5)
        } else {
            0.0
        }
    } else {
        0.0
    };
    // The turn per symbol is the frequency error: for a signal that drifts, the error at its middle.
    let error = steady_turning(&turns_by_part(symbols(best.1), tones.len()), tones.len()).turn;
    let start = ((from_block + best.1) as f64 + frac) * d as f64;
    Placement {
        start: start.round() as isize,
        freq_hz: coarse.freq_hz + error / (TAU * n as f64 / FS),
    }
}

/// The error function, to about 1e-15 absolute (series with positive terms).
pub(crate) fn erf(x: f64) -> f64 {
    let a = x.abs();
    if a >= 6.0 {
        return x.signum();
    }
    let a2 = a * a;
    let mut term = a;
    let mut sum = a;
    let mut n = 0.0;
    while term > sum * 1e-17 {
        n += 1.0;
        term *= 2.0 * a2 / (2.0 * n + 1.0);
        sum += term;
    }
    (2.0 / std::f64::consts::PI.sqrt() * (-a2).exp() * sum).copysign(x)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pipeline::layout;

    /// One average over 0.16 s, at the place given.
    const SHORT: Fit = Fit {
        smooth: 1920,
        doublings: 0,
        phase: false,
    };
    /// The preset's averages, 0.16, 0.32 and 0.64 s, with the place corrected by the phase.
    const FITTED: Fit = Fit {
        smooth: 1920,
        doublings: 2,
        phase: true,
    };

    fn at(start: isize, freq_hz: f64) -> Held {
        Held {
            at: Placement { start, freq_hz },
            amplitude: Vec::new(),
        }
    }

    fn furthest(a: &[f32], b: &[f32]) -> f32 {
        assert_eq!(a.len(), b.len());
        a.iter().zip(b).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max)
    }

    fn tones_for(mode: Mode, text: &str) -> Vec<u8> {
        let msg = rr73_ft8::Message::parse(text).expect("parse");
        let payload = rr73_ft8::message::pack(&msg, &mut rr73_ft8::CallsignHashes::new()).expect("pack");
        rr73_ft8::tones::from_payload(mode, &payload)
    }

    /// θ at every sample of a transmission, one step after another: the reference for the model.
    fn phase_by_samples(l: &FrameLayout, tones: &[u8]) -> Vec<f64> {
        let n = l.samples_per_symbol;
        let p = pulse(l.mode, n, f64::from(l.mode.params().gfsk_bt));
        let tone = |s: isize| f64::from(tones[s.clamp(0, tones.len() as isize - 1) as usize]);
        let mut theta = 0.0;
        (0..tones.len() * n)
            .map(|k| {
                let (s, r) = ((k / n) as isize, k % n);
                let dev = tone(s - 1) * p[2 * n + r] + tone(s) * p[n + r] + tone(s + 1) * p[r];
                let here = theta;
                theta += TAU * dev / n as f64;
                here
            })
            .collect()
    }

    #[test]
    fn a_unit_vector_from_its_turns() {
        for i in -4000..4000 {
            let turns = f64::from(i) * 0.013_7;
            let want = Complex64::new((TAU * turns).cos(), (TAU * turns).sin());
            assert!((unit(turns) - want).norm() < 2e-11, "{turns}");
        }
    }

    #[test]
    fn block_centre_phase_matches_the_sample_by_sample_phase() {
        for mode in [Mode::Ft8, Mode::Ft4] {
            let l = layout(mode);
            let tones = tones_for(mode, "W9XYZ K1ABC RR73");
            let mut centres = Vec::new();
            phase_at_block_centres(l, &tones, 60, &mut centres);
            let all = phase_by_samples(l, &tones);
            assert_eq!(centres.len(), all.len() / 60);
            for (m, theta) in centres.iter().enumerate() {
                assert!((theta - all[m * 60 + 30]).abs() < 1e-9, "{mode:?} block {m}");
            }
        }
    }

    /// The amplitude of a transmission at sample `k` of `total`: 1 but for its raised cosine ends.
    fn level(l: &FrameLayout, k: usize, total: usize) -> f64 {
        let rise = if l.mode == Mode::Ft4 { 576 } else { 240 };
        let from_end = k.min(total - 1 - k);
        if from_end < rise {
            0.5 - 0.5 * (PI * from_end as f64 / rise as f64).cos()
        } else {
            1.0
        }
    }

    #[test]
    fn model_matches_the_codec_waveform_from_end_to_end() {
        for mode in [Mode::Ft8, Mode::Ft4] {
            let l = layout(mode);
            let tones = tones_for(mode, "CQ K1ABC FN42");
            let codec = rr73_ft8::synth::gfsk(mode, &tones, 1234.5, 12_000, 1.0);
            let exact = phase_by_samples(l, &tones);
            let (mut phases, mut factors) = (Vec::new(), Vec::new());
            let model = Model::new(l, &tones, 1234.5, &mut phases, &mut factors);
            let mut room = model.carrier;
            assert_eq!(model.phases.len() * BLOCK, codec.len());
            for (j, (codec, exact)) in codec.chunks(BLOCK).zip(exact.chunks(BLOCK)).enumerate() {
                let (wave, mean_power) = model.wave(j, &mut room);
                let mut power = 0.0;
                for r in 0..BLOCK {
                    let k = j * BLOCK + r;
                    let c = Complex64::new(f64::from(wave.re[r]), f64::from(wave.im[r]));
                    let c = model.factors[j] * c;
                    let want = unit(1234.5 / FS * k as f64 + exact[r] / TAU)
                        * level(l, k, tones.len() * l.samples_per_symbol);
                    assert!((c - want).norm() < 3e-5, "{mode:?} sample {k}: {c} {want}");
                    assert!((c.im - f64::from(codec[r])).abs() < 1e-4, "{mode:?} sample {k}");
                    power += want.norm_sqr() / BLOCK as f64;
                }
                assert!((mean_power - power).abs() < 1e-9, "{mode:?} block {j}");
            }
        }
    }

    fn rendered(snr_db: f64, noise: bool) -> (Vec<f32>, Vec<u8>) {
        use rr73_chansim::{Noise, Scene, SimSignal, render};
        let scene = Scene {
            mode: Mode::Ft8,
            signals: vec![SimSignal::new("CQ K1ABC FN42", 1500.3, 0.23, snr_db)],
            noise: if noise { Noise::Awgn } else { Noise::None },
        };
        (
            render(&scene, 3).expect("render").0,
            tones_for(Mode::Ft8, "CQ K1ABC FN42"),
        )
    }

    /// The rendered signal's start sample: (0.5 + 0.23) s at 12 kHz.
    const START: isize = 8760;

    fn power(x: &[f32]) -> f64 {
        x.iter().map(|&v| f64::from(v).powi(2)).sum::<f64>()
    }

    #[test]
    fn exact_placement_removes_the_signal() {
        let (mut audio, tones) = rendered(10.0, false);
        let before = power(&audio);
        take(
            layout(Mode::Ft8),
            &tones,
            &mut audio,
            &mut at(START, 1500.3),
            SHORT,
            &mut SubtractScratch::default(),
        );
        let after = power(&audio);
        assert!(10.0 * (after / before).log10() < -50.0, "{before} {after}");
    }

    #[test]
    fn a_signal_is_estimated_again_as_if_it_had_been_put_back() {
        let l = layout(Mode::Ft8);
        let mut s = SubtractScratch::default();
        let (_, others) = (0..180_000).fold((0u32, Vec::new()), |(x, mut out), _| {
            let x = x.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            out.push((f64::from(x) / f64::from(u32::MAX) - 0.5) as f32 * 0.2);
            (x, out)
        });
        for (noise, start) in [(false, START), (true, START), (true, -3000), (true, 100_000)] {
            let (audio, tones) = rendered(10.0, noise);
            let (mut residual, mut held) = (audio.clone(), at(start, 1500.3));
            take(l, &tones, &mut residual, &mut held, FITTED, &mut s);
            assert!(furthest(&residual, &audio) > 0.01, "start {start}: nothing taken");
            // The rest of the audio changes, as when a neighbour comes out.
            let add = |audio: &[f32]| -> Vec<f32> { audio.iter().zip(&others).map(|(x, o)| x + o).collect() };
            let mut again = add(&residual);
            take(l, &tones, &mut again, &mut held, FITTED, &mut s);
            let (mut want, mut fresh) = (add(&audio), at(start, 1500.3));
            take(l, &tones, &mut want, &mut fresh, FITTED, &mut s);
            let worst = furthest(&again, &want);
            assert!(worst < 2e-6, "start {start}: {worst}");
        }
    }

    /// Two signals 12.5 Hz apart, taken out once each and then once more with the other removed.
    #[test]
    fn a_second_estimate_without_its_neighbour_digs_deeper() {
        use rr73_chansim::{Noise, Scene, SimSignal, render};
        let l = layout(Mode::Ft8);
        let texts = ["CQ K1ABC FN42", "W9XYZ AB4SS EM73"];
        let scene = Scene {
            mode: Mode::Ft8,
            signals: vec![
                SimSignal::new(texts[0], 1500.0, 0.2, 0.0),
                SimSignal::new(texts[1], 1512.5, 0.6, -3.0),
            ],
            noise: Noise::None,
        };
        let mut audio = render(&scene, 3).expect("render").0;
        let before = power(&audio);
        let mut s = SubtractScratch::default();
        let mut signals = [(texts[0], 1500.0, 8400), (texts[1], 1512.5, 13_200)]
            .map(|(text, freq_hz, start)| (tones_for(Mode::Ft8, text), at(start, freq_hz)));
        let mut depth = [0.0; 2];
        for depth in &mut depth {
            for (tones, held) in &mut signals {
                take(l, tones, &mut audio, held, SHORT, &mut s);
            }
            *depth = 10.0 * (power(&audio) / before).log10();
        }
        assert!(depth[1] < depth[0] - 6.0, "{depth:?}");
    }

    #[test]
    fn the_search_and_the_phase_find_the_start_and_the_frequency() {
        use rr73_chansim::{Noise, Scene, SimSignal, render};
        let l = layout(Mode::Ft8);
        let tones = tones_for(Mode::Ft8, "CQ K1ABC FN42");
        let mut s = SubtractScratch::default();
        // SNR in dB, drift in Hz/s and how near the start comes, in samples.
        for (snr_db, drift, within) in [
            (-5.0, 0.0, 6.0),
            (-12.0, 0.0, 12.0),
            (-18.0, 0.0, 18.0),
            (-21.0, 0.0, 30.0),
            (-5.0, 0.2, 6.0),
            (-5.0, 0.5, 6.0),
            (-12.0, -0.6, 12.0),
            (-5.0, 0.8, 12.0),
        ] {
            let mut signal = SimSignal::new("CQ K1ABC FN42", 1500.3, 0.23, snr_db);
            signal.drift_hz_per_s = drift;
            let scene = Scene {
                mode: Mode::Ft8,
                signals: vec![signal],
                noise: Noise::Awgn,
            };
            for seed in 0..10 {
                let audio = render(&scene, seed).expect("render").0;
                for (dstart, dfreq) in [(400isize, 1.4), (-450, -1.5), (0, 0.0), (37, 0.7)] {
                    let coarse = at(START + dstart, 1500.3 + dfreq);
                    let mut held = Held {
                        at: refine(l, &tones, &audio, coarse.at, &mut s),
                        ..coarse.clone()
                    };
                    let name = format!(
                        "{snr_db} dB, {drift} Hz/s, seed {seed}, from {:?}: {:?}",
                        coarse.at, held.at
                    );
                    assert!((held.at.start - START).abs() <= 48, "{name}");
                    take(l, &tones, &mut audio.clone(), &mut held, FITTED, &mut s);
                    let left = turning(l, &tones, &s.matches);
                    let start = held.at.start as f64 + left.lean / lean_per_sample(l);
                    let freq_hz = held.at.freq_hz + left.turn * f64::from(l.tone_spacing_hz) / TAU;
                    let found = left.bend * f64::from(l.tone_spacing_hz).powi(2) / TAU;
                    let name = format!("{name}, {left:?} to {start} and {freq_hz}");
                    assert!((start - START as f64).abs() <= within, "{name}");
                    assert!((freq_hz - 1500.3).abs() <= 0.1, "{name}");
                    assert!((found - drift).abs() <= 0.05, "{name}: {found} Hz/s");
                }
            }
        }
    }

    #[test]
    fn a_drifting_signal_comes_out_as_deep_as_a_steady_one() {
        use rr73_chansim::{Noise, Scene, SimSignal, render};
        // Drifts in Hz/s, the last one of each mode near the most that decodes.
        for (mode, drifts) in [
            (Mode::Ft8, [0.0, 0.2, -0.5, 0.8]),
            (Mode::Ft4, [0.0, 0.5, -1.0, 2.0]),
        ] {
            let l = layout(mode);
            let tones = tones_for(mode, "CQ K1ABC FN42");
            for drift in drifts {
                let mut signal = SimSignal::new("CQ K1ABC FN42", 1500.3, 0.23, 10.0);
                signal.drift_hz_per_s = drift;
                let scene = Scene {
                    mode,
                    signals: vec![signal],
                    noise: Noise::None,
                };
                let mut audio = render(&scene, 3).expect("render").0;
                let before = power(&audio);
                let mut s = SubtractScratch::default();
                let start = ((0.23 + f64::from(l.start_offset_s)) * FS).round() as isize;
                let coarse = at(start + 100, 1500.3 + 0.6).at;
                let mut held = Held {
                    at: refine(l, &tones, &audio, coarse, &mut s),
                    ..Held::default()
                };
                take(l, &tones, &mut audio, &mut held, FITTED, &mut s);
                let left = 10.0 * (power(&audio) / before).log10();
                assert!(left < -35.0, "{mode:?} at {drift} Hz/s: {left} dB");
            }
        }
    }

    #[test]
    fn a_coarse_place_still_makes_a_deep_subtraction() {
        let l = layout(Mode::Ft8);
        let mut s = SubtractScratch::default();
        let mut depth = |search: bool, fit: Fit| {
            let (mut audio, tones) = rendered(10.0, false);
            let before = power(&audio);
            let mut held = at(START + 300, 1500.3 + 1.2);
            if search {
                held.at = refine(l, &tones, &audio, held.at, &mut s);
            }
            take(l, &tones, &mut audio, &mut held, fit, &mut s);
            10.0 * (power(&audio) / before).log10()
        };
        let as_decoded = depth(false, SHORT);
        let searched = depth(true, SHORT);
        let corrected = depth(true, Fit { phase: true, ..SHORT });
        let all = (as_decoded, searched, corrected);
        assert!(searched < as_decoded - 10.0, "{all:?}");
        assert!(corrected < searched - 10.0 && corrected < -45.0, "{all:?}");
    }

    #[test]
    fn the_turning_comes_out_of_the_pairs_or_not_at_all() {
        let steps = [3.0, -5.0, 1.0, 0.0, 7.0, -2.0, -4.0, 2.0];
        let pairs = |level: f64| -> Vec<(Complex64, [f64; 3])> {
            (-4..4)
                .map(f64::from)
                .zip(steps)
                .map(|(s, step)| {
                    let angle = 0.4 + 0.1 * s - 0.06 * step;
                    (level * unit(angle / TAU), [1.0, s, step])
                })
                .collect()
        };
        let from = Turning {
            turn: 0.2,
            ..Turning::default()
        };
        let found = fit_turning(&pairs(2.0), from).expect("peak");
        let off = [found.turn - 0.4, found.bend - 0.1, found.lean + 0.06];
        assert!(off.iter().all(|x| x.abs() < 1e-6), "{found:?}");
        // Vectors that point the other way, steps all alike, and none.
        assert!(fit_turning(&pairs(-2.0), found).is_none());
        let alike = pairs(2.0).into_iter().map(|(p, [one, s, _])| (p, [one, s, 3.0]));
        assert!(fit_turning(&alike.collect::<Vec<_>>(), from).is_none());
        assert!(fit_turning(&[], from).is_none());
    }

    /// The average each signal takes, in stretches either side of an edge.
    #[test]
    fn a_steady_signal_takes_a_long_average_and_a_fading_one_a_short_one() {
        use rr73_chansim::{Noise, Scene, SimSignal, Watterson, render};
        let l = layout(Mode::Ft8);
        let tones = tones_for(Mode::Ft8, "CQ K1ABC FN42");
        let reaches = |snr_db: f64, fading: Option<Watterson>| -> Vec<usize> {
            (0..8)
                .map(|seed| {
                    let mut signal = SimSignal::new("CQ K1ABC FN42", 1500.3, 0.0, snr_db);
                    signal.fading = fading;
                    let scene = Scene {
                        mode: Mode::Ft8,
                        signals: vec![signal],
                        noise: Noise::Awgn,
                    };
                    let mut audio = render(&scene, seed).expect("render").0;
                    let mut s = SubtractScratch::default();
                    take(l, &tones, &mut audio, &mut at(6000, 1500.3), FITTED, &mut s);
                    fitting_reach(&s.sums, 5, 2)
                })
                .collect()
        };
        assert_eq!(reaches(-10.0, None), [20; 8]);
        assert_eq!(reaches(10.0, Some(Watterson::DISTURBED)), [5; 8]);
        // With one average to take there is no choice.
        assert_eq!(fitting_reach(&[(ZERO, 0.0), (ZERO, 192.0)], 5, 0), 5);
        assert_eq!(fitting_reach(&[(ZERO, 0.0)], 1, 2), 1);
    }

    #[test]
    fn edges_and_empty_inputs_are_safe() {
        let l = layout(Mode::Ft8);
        let mut s = SubtractScratch::default();
        let tones = tones_for(Mode::Ft8, "CQ K1ABC FN42");
        for start in [-200_000isize, -100_000, -5, 170_000, 1_000_000] {
            let mut audio = vec![0.1f32; 180_000];
            let mut held = at(start, 1000.0);
            assert!(refine(l, &tones, &audio, held.at, &mut s).freq_hz.is_finite());
            take(l, &tones, &mut audio, &mut held, FITTED, &mut s);
            take(l, &tones, &mut audio, &mut held, FITTED, &mut s);
            assert!(audio.iter().all(|v| v.is_finite()));
        }
        let mut held = at(0, 1000.0);
        assert_eq!(refine(l, &tones, &[], held.at, &mut s), held.at);
        assert_eq!(refine(l, &[], &[0.1; 1000], held.at, &mut s), held.at);
        let mut audio = vec![0.1f32; 1000];
        take(l, &tones, &mut [], &mut held, FITTED, &mut s);
        take(l, &[], &mut audio, &mut held, FITTED, &mut s);
        assert!(held.amplitude.is_empty() && audio.iter().all(|&v| v == 0.1));
        // Audio of another length than the one a signal was taken from.
        take(l, &tones, &mut audio, &mut held, FITTED, &mut s);
        take(l, &tones, &mut vec![0.1; 9000], &mut held, FITTED, &mut s);
        assert!(held.amplitude.iter().all(|a| a.norm().is_finite()));
    }

    /// [`take`] with one average at the place given, sample by sample in double precision: the sum
    /// of `2 x · conj(c)` over that of `|c|²`, over the stretches within half of `smooth` of each
    /// edge between stretches, with straight lines between the edges.
    fn take_reference(l: &FrameLayout, tones: &[u8], audio: &mut [f32], at: Placement, smooth: usize) {
        let phase = phase_by_samples(l, tones);
        // Of every sample of the signal, its place in the audio and the model there.
        let model: Vec<(Option<usize>, Complex64)> = phase
            .iter()
            .enumerate()
            .map(|(k, theta)| {
                let inside = usize::try_from(at.start + k as isize)
                    .ok()
                    .filter(|&i| i < audio.len());
                let c = unit(at.freq_hz / FS * k as f64 + theta / TAU);
                (inside, c * level(l, k, phase.len()))
            })
            .collect();
        let before = audio.to_vec();
        let reach = (smooth / 2 / (STRETCH * BLOCK)).max(1);
        let covered: Vec<usize> = (0..model.len() / BLOCK)
            .filter(|j| model[j * BLOCK..(j + 1) * BLOCK].iter().any(|(i, _)| i.is_some()))
            .collect();
        let (Some(&first), Some(&last)) = (covered.first(), covered.last()) else {
            return;
        };
        let mut edges: Vec<usize> = (first..=last).step_by(STRETCH).collect();
        edges.push(last + 1);
        let amplitude = |e: usize| {
            let blocks = edges[e.saturating_sub(reach)]..edges[(e + reach).min(edges.len() - 1)];
            let samples = &model[blocks.start * BLOCK..blocks.end * BLOCK];
            let used = samples
                .iter()
                .filter_map(|(i, c)| i.map(|i| c.conj() * f64::from(before[i])));
            // A block that reaches past an end counts its mean power for each sample inside.
            let power: f64 = samples
                .chunks(BLOCK)
                .map(|block| {
                    let inside = block.iter().filter(|(i, _)| i.is_some()).count() as f64;
                    inside * block.iter().map(|(_, c)| c.norm_sqr()).sum::<f64>() / BLOCK as f64
                })
                .sum();
            used.sum::<Complex64>() * (2.0 / power)
        };
        for (e, blocks) in edges.windows(2).enumerate() {
            let (a, b) = (amplitude(e), amplitude(e + 1));
            let (from, count) = (blocks[0] * BLOCK, (blocks[1] - blocks[0]) * BLOCK);
            for (k, (inside, c)) in model[from..from + count].iter().enumerate() {
                if let Some(i) = inside {
                    let level = a + (b - a) * (k as f64 / count as f64);
                    audio[*i] = (f64::from(audio[*i]) - (level * c).re) as f32;
                }
            }
        }
    }

    #[test]
    fn take_matches_its_definition_at_any_place_and_length() {
        let mut checked = 0;
        for mode in [Mode::Ft8, Mode::Ft4] {
            let l = layout(mode);
            let tones = tones_for(mode, "CQ K1ABC FN42");
            let slot = l.slot_samples();
            let total = (tones.len() * l.samples_per_symbol) as isize;
            let base: Vec<f32> = crate::testsig::noise(slot, 7)
                .iter()
                .enumerate()
                .map(|(i, x)| x + 0.5 * (i as f32 * 0.071).sin())
                .collect();
            let mut scratch = SubtractScratch::default();
            for (start, len) in [
                (6000isize, slot),
                (0, slot),
                (-5000, slot),
                (-total + 10, slot),
                (slot as isize - 3000, slot),
                (1234, 100_000.min(slot)),
                // Shorter than the average, at the end and at the start.
                (slot as isize - 1925, slot),
                (-total + 1924, slot),
                (2000, 500),
                (2000, 2001),
                (-total - 5, slot),
                (slot as isize + 5, slot),
            ] {
                for (freq_hz, smooth) in [(1234.56, 1920usize), (377.0, 1), (2950.25, 4000)] {
                    let mut want = base[..len].to_vec();
                    take_reference(l, &tones, &mut want, Placement { start, freq_hz }, smooth);
                    let mut got = base[..len].to_vec();
                    let fit = Fit { smooth, ..SHORT };
                    take(l, &tones, &mut got, &mut at(start, freq_hz), fit, &mut scratch);
                    let worst = furthest(&want, &got);
                    assert!(
                        worst < 1e-5,
                        "{mode:?} start {start} length {len} smooth {smooth}: {worst}"
                    );
                    checked += 1;
                }
            }
        }
        assert_eq!(checked, 72);
    }
}
