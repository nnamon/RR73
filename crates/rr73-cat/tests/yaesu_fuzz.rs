//! Random input against the Yaesu parser and the simulated radios, with fixed seeds. None may
//! panic, and each keeps its invariants on any input.

use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;
use rr73_cat::sim_yaesu::SimYaesu;
use rr73_cat::yaesu::{Event, MenuItem, Mode, Model, Parser, Request, WIDTH_CODES};

fn model(rng: &mut ChaCha8Rng) -> Model {
    Model::ALL[rng.random_range(0..Model::ALL.len())]
}

/// Random bytes, half of them the characters answers are made of, so answers start, end and
/// break often.
fn stream(rng: &mut ChaCha8Rng, len: usize) -> Vec<u8> {
    const TEXT: &[u8] = b"IDFAMDTXIFFTSTSHNAVXAIEX?;0123456789 +-ABCDE";
    (0..len)
        .map(|_| {
            if rng.random_bool(0.5) {
                TEXT[rng.random_range(0..TEXT.len())]
            } else {
                rng.random()
            }
        })
        .collect()
}

/// A plausible answer: a command RR73 reads, random digits and spaces, a semicolon.
fn answer_like(rng: &mut ChaCha8Rng) -> Vec<u8> {
    const NAMES: [&str; 13] = [
        "ID", "FA", "MD", "TX", "IF", "FT", "ST", "SH", "NA", "VX", "AI", "EX", "?",
    ];
    let mut out = NAMES[rng.random_range(0..NAMES.len())].as_bytes().to_vec();
    for _ in 0..rng.random_range(0..40) {
        out.push(if rng.random_bool(0.85) {
            b'0' + rng.random_range(0..10)
        } else {
            b' '
        });
    }
    out.push(b';');
    out
}

fn chunks(rng: &mut ChaCha8Rng, bytes: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let n = rng.random_range(1..=8).min(bytes.len() - i);
        out.push(bytes[i..i + n].to_vec());
        i += n;
    }
    out
}

/// The events without their noise counts, which may split differently across chunks.
fn answers(events: &[Event]) -> Vec<Event> {
    events
        .iter()
        .filter(|e| !matches!(e, Event::Noise { .. }))
        .cloned()
        .collect()
}

fn noise(events: &[Event]) -> usize {
    events
        .iter()
        .map(|e| match e {
            Event::Noise { bytes } => *bytes,
            _ => 0,
        })
        .sum()
}

#[test]
fn the_parser_takes_any_bytes_in_any_chunks() {
    let mut rng = ChaCha8Rng::seed_from_u64(991);
    for _ in 0..3000 {
        let model = model(&mut rng);
        let len = rng.random_range(0..300);
        let input = stream(&mut rng, len);
        let whole = Parser::new(model).push(&input);
        let mut p = Parser::new(model);
        let parts: Vec<Event> = chunks(&mut rng, &input).iter().flat_map(|c| p.push(c)).collect();
        assert_eq!(answers(&whole), answers(&parts));
        assert_eq!(noise(&whole), noise(&parts));
        assert!(noise(&whole) <= input.len());
    }
}

#[test]
fn answer_shaped_input_never_panics_and_parses_each_answer() {
    let mut rng = ChaCha8Rng::seed_from_u64(891);
    for _ in 0..3000 {
        let model = model(&mut rng);
        let n = rng.random_range(1..6);
        let mut input = Vec::new();
        for _ in 0..n {
            input.extend(answer_like(&mut rng));
        }
        let events = Parser::new(model).push(&input);
        assert_eq!(answers(&events).len(), n, "{}", String::from_utf8_lossy(&input));
    }
}

#[test]
fn frequencies_round_trip_through_the_format() {
    let mut rng = ChaCha8Rng::seed_from_u64(9);
    for _ in 0..3000 {
        let model = model(&mut rng);
        let hz = rng.random_range(model.frequencies());
        let text = Request::SetFrequency { hz }.text(model).expect("text");
        assert_eq!(text.len(), 2 + 9 + 1 + 3);
        let echo = text.split(';').next().expect("set").to_string() + ";";
        assert_eq!(
            Parser::new(model).push(echo.as_bytes()),
            [Event::Frequency {
                hz,
                transceive: false
            }]
        );
    }
}

fn random_request(rng: &mut ChaCha8Rng, model: Model) -> Request {
    loop {
        let r = match rng.random_range(0..15) {
            0 => Request::ReadId,
            1 => Request::ReadFrequency,
            2 => Request::SetFrequency {
                hz: rng.random_range(model.frequencies()),
            },
            3 => Request::ReadMode,
            4 => Request::SetMode {
                mode: Mode::ALL[rng.random_range(0..Mode::ALL.len())],
            },
            5 => Request::ReadTransmit,
            6 => Request::SetTransmit {
                on: rng.random_bool(0.5),
            },
            7 => Request::ReadInfo,
            8 => Request::ReadSplit,
            9 => Request::ReadWidth,
            10 => Request::ReadNarrow,
            11 => Request::ReadVox,
            12 => Request::SetWidth {
                code: rng.random_range(0..=WIDTH_CODES),
            },
            13 => Request::SetNarrow {
                on: rng.random_bool(0.5),
            },
            _ => Request::ReadSetting {
                item: MenuItem::ALL[rng.random_range(0..MenuItem::ALL.len())],
            },
        };
        if r.text(model).is_ok() {
            return r;
        }
    }
}

#[test]
fn the_simulator_answers_every_request_once_in_any_state() {
    let mut rng = ChaCha8Rng::seed_from_u64(2017);
    for model in Model::ALL {
        let mut radio = SimYaesu::new(model);
        radio.set_lines(false, true);
        let mut parser = Parser::new(model);
        for _ in 0..5000 {
            if rng.random_bool(0.05) {
                radio.press_ptt(rng.random_bool(0.3));
            }
            if rng.random_bool(0.05) {
                radio.rx_clar = rng.random_bool(0.5);
                radio.tx_clar = rng.random_bool(0.5);
                radio.offset_hz = rng.random_range(-9999..=9999);
                radio.width = rng.random_range(0..=21);
                radio.split = rng.random_range(0..=1);
            }
            let r = random_request(&mut rng, model);
            let events = parser.push(&radio.receive(&r.encode(model).expect("encode")));
            let mine = events.iter().filter(|e| r.answered_by(e)).count();
            // A set's own `?;` comes before its read-back's answer.
            let expected = if r.is_set() && events.first() == Some(&Event::Busy) {
                2
            } else {
                1
            };
            assert_eq!(mine, expected, "{r:?}: {events:?}");
            assert!(
                events
                    .iter()
                    .all(|e| !matches!(e, Event::Noise { .. } | Event::Malformed { .. })),
                "{r:?}: {events:?}"
            );
        }
    }
}

#[test]
fn the_simulator_takes_any_bytes() {
    let mut rng = ChaCha8Rng::seed_from_u64(73);
    for model in Model::ALL {
        let mut radio = SimYaesu::new(model);
        radio.set_lines(false, true);
        for _ in 0..3000 {
            let len = rng.random_range(0..200);
            let input = stream(&mut rng, len);
            let out = radio.receive(&input);
            // It answers only in its own format: every answer parses.
            let events = Parser::new(model).push(&out);
            assert!(
                events
                    .iter()
                    .all(|e| !matches!(e, Event::Noise { .. } | Event::Malformed { .. })),
                "{events:?}"
            );
        }
    }
}
