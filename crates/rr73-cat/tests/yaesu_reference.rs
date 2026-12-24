//! Commands and answers worked from Yaesu's CAT books: the FT-991A CAT Operation Reference Manual
//! (1711-D) and the FT-891 CAT Operation Reference Book (1909-C). Page numbers are the printed
//! numbers. Where a book prints an example, the test uses it as printed; the rest follow the
//! formats they give.

use rr73_cat::yaesu::{Event, MenuItem, Mode, Model, Parser, Request, Split};

use Model::{Ft891, Ft991a};

fn text(r: Request, model: Model) -> String {
    r.text(model).expect("text")
}

fn events(s: &str, model: Model) -> Vec<Event> {
    Parser::new(model).push(s.as_bytes())
}

/// The same command and answer on both radios.
fn both(r: Request, sent: &str, answer: &str, event: Event) {
    for model in Model::ALL {
        assert_eq!(text(r.clone(), model), sent, "{model:?}");
        assert_eq!(events(answer, model), std::slice::from_ref(&event), "{model:?}");
        assert!(r.accepted_by(&event), "{r:?}");
    }
}

#[test]
fn page_2_control_commands() {
    // "To set the VFO-A frequency to 14.250000 MHz ... FA014250000;", "FA;" reads it, and
    // "FA014250000;" is the answer.
    let vfo = Event::Frequency {
        hz: 14_250_000,
        transceive: false,
    };
    both(
        Request::SetFrequency { hz: 14_250_000 },
        "FA014250000;FA;",
        "FA014250000;",
        vfo.clone(),
    );
    both(Request::ReadFrequency, "FA;", "FA014250000;", vfo);
}

#[test]
fn page_9_frequency_ranges() {
    // P1 is 000030000 to 470000000 on the FT-991A and to 056000000 on the FT-891.
    for (model, last) in [(Ft991a, 470_000_000), (Ft891, 56_000_000)] {
        assert_eq!(model.frequencies(), 30_000..=last);
        assert!(Request::SetFrequency { hz: 30_000 }.text(model).is_ok());
        assert!(Request::SetFrequency { hz: last }.text(model).is_ok());
        assert!(Request::SetFrequency { hz: last + 1 }.text(model).is_err());
        assert!(Request::SetFrequency { hz: 29_999 }.text(model).is_err());
    }
    assert_eq!(
        text(Request::SetFrequency { hz: 50_313_000 }, Ft891),
        "FA050313000;FA;"
    );
}

#[test]
fn page_10_identification() {
    // 0670 is the FT-991A, 0650 the FT-891.
    for (model, answer, id) in [(Ft991a, "ID0670;", 670), (Ft891, "ID0650;", 650)] {
        assert_eq!(text(Request::ReadId, model), "ID;");
        assert_eq!(events(answer, model), [Event::Id { id }]);
        assert_eq!(model.id(), id);
    }
}

#[test]
fn page_11_operating_mode() {
    // The FT-991A: 1 LSB, 2 USB, 3 CW-U, 4 FM, 5 AM, 6 RTTY-LSB, 7 CW-L, 8 DATA-LSB, 9 RTTY-USB,
    // A DATA-FM, B FM-N, C DATA-USB, D AM-N, E C4FM.
    for (code, mode) in "123456789ABCDE".chars().zip([
        Mode::Lsb,
        Mode::Usb,
        Mode::CwU,
        Mode::Fm,
        Mode::Am,
        Mode::RttyLsb,
        Mode::CwL,
        Mode::DataLsb,
        Mode::RttyUsb,
        Mode::DataFm,
        Mode::FmN,
        Mode::DataUsb,
        Mode::AmN,
        Mode::C4fm,
    ]) {
        assert_eq!(text(Request::SetMode { mode }, Ft991a), format!("MD0{code};MD0;"));
        for model in Model::ALL {
            assert_eq!(
                events(&format!("MD0{code};"), model),
                [Event::Mode {
                    mode,
                    transceive: false
                }]
            );
        }
        // The FT-891's book prints no mode for A, and lists none after D.
        assert_eq!(
            Request::SetMode { mode }.text(Ft891).is_ok(),
            !matches!(code, 'A' | 'E')
        );
    }
    assert_eq!(text(Request::ReadMode, Ft891), "MD0;");
}

#[test]
fn page_10_information() {
    // Memory channel 001, 14.074 MHz, clarifier offset +0000, both clarifiers off, DATA-USB, VFO.
    let answer = "IF001014074000+000000C00000;";
    assert_eq!(answer.len(), 28);
    both(
        Request::ReadInfo,
        "IF;",
        answer,
        Event::Info {
            hz: 14_074_000,
            mode: Some(Mode::DataUsb),
            rit: false,
            xit: false,
            offset_hz: 0,
            memory: false,
        },
    );
    // The TX clarifier on at -120 Hz, on a memory channel.
    assert_eq!(
        events("IF012007074000-012001210000;", Ft991a),
        [Event::Info {
            hz: 7_074_000,
            mode: Some(Mode::Usb),
            rit: false,
            xit: true,
            offset_hz: -120,
            memory: true,
        }]
    );
    // The FT-891 names its PMS channels P1L to P9U and the emergency channel EMG.
    for channel in ["P1L", "P9U", "EMG", "501"] {
        assert!(matches!(
            events(&format!("IF{channel}014074000+000000810000;"), Ft891)[..],
            [Event::Info { hz: 14_074_000, .. }]
        ));
    }
}

#[test]
fn transmit_and_receive() {
    // 991A p. 17, 891 p. 18: 0 receive, 1 CAT TX on, 2 the radio's own TX on (answer only).
    both(
        Request::SetTransmit { on: true },
        "TX1;TX;",
        "TX1;",
        Event::Transmit { on: true },
    );
    both(
        Request::SetTransmit { on: false },
        "TX0;TX;",
        "TX0;",
        Event::Transmit { on: false },
    );
    both(Request::ReadTransmit, "TX;", "TX2;", Event::Transmit { on: true });
}

#[test]
fn split() {
    // 991A p. 9: FT answers 0 for VFO-A's transmitter and 1 for VFO-B's. 891 p. 17: ST answers 0
    // off, 1 on, 2 on and 5 kHz up.
    assert_eq!(text(Request::ReadSplit, Ft991a), "FT;");
    assert_eq!(text(Request::ReadSplit, Ft891), "ST;");
    for (answer, model, split) in [
        ("FT0;", Ft991a, Split::Off),
        ("FT1;", Ft991a, Split::On),
        ("ST0;", Ft891, Split::Off),
        ("ST1;", Ft891, Split::On),
        ("ST2;", Ft891, Split::On),
    ] {
        assert_eq!(events(answer, model), [Event::Split { split }], "{answer}");
    }
}

#[test]
fn width_and_narrow() {
    // 991A p. 16: SH, a fixed 0 and 2 digits. 891 pp. 16 and 17: an off or on digit between them.
    for (model, answer) in [(Ft991a, "SH017;"), (Ft891, "SH0117;")] {
        assert_eq!(text(Request::ReadWidth, model), "SH0;");
        assert_eq!(events(answer, model), [Event::Width { code: 17, on: true }]);
        let set = Request::SetWidth { code: 17 };
        assert_eq!(text(set, model), format!("{answer}SH0;"));
    }
    // p. 13 of both books.
    both(Request::ReadNarrow, "NA0;", "NA01;", Event::Narrow { on: true });
    let wide = Request::SetNarrow { on: false };
    both(wide, "NA00;NA0;", "NA00;", Event::Narrow { on: false });
}

#[test]
fn vox() {
    // p. 18 of both books.
    both(Request::ReadVox, "VX;", "VX1;", Event::Vox { on: true });
}

#[test]
fn pages_7_to_9_menu_items() {
    // The items' numbers in each book, and an answer with the number of digits it gives.
    for (item, on_991a, on_891) in [
        (
            MenuItem::TimeOutTimer,
            Some(("036", "EX03610;", 10)),
            Some(("0514", "EX051410;", 10)),
        ),
        (
            MenuItem::DataIn,
            Some(("070", "EX0701;", 1)),
            Some(("0809", "EX08091;", 1)),
        ),
        // 991A p. 8 prints "1: DATA 2: USB" here, and "0: DATA 1: USB" for 048 and 109.
        (MenuItem::DataPort, Some(("072", "EX0721;", 1)), None),
        (MenuItem::DataBfo, None, Some(("0812", "EX08121;", 1))),
        (
            MenuItem::VoxSelect,
            Some(("142", "EX1421;", 1)),
            Some(("1616", "EX16161;", 1)),
        ),
        (
            MenuItem::ClarSelect,
            Some(("040", "EX0402;", 2)),
            Some(("0518", "EX05182;", 2)),
        ),
        (
            MenuItem::DataScheme,
            Some(("062", "EX0621;", 1)),
            Some(("0801", "EX08011;", 1)),
        ),
        (
            MenuItem::OtherDisp,
            Some(("064", "EX064+1500;", 1500)),
            Some(("0803", "EX0803-0000;", 0)),
        ),
        (
            MenuItem::OtherShift,
            Some(("065", "EX065-3000;", -3000)),
            Some(("0804", "EX0804+1500;", 1500)),
        ),
        (
            MenuItem::CatTot,
            Some(("032", "EX0323;", 3)),
            Some(("0507", "EX05072;", 2)),
        ),
    ] {
        for (model, facts) in [(Ft991a, on_991a), (Ft891, on_891)] {
            let r = Request::ReadSetting { item };
            assert_eq!(item.number(model), facts.map(|f| f.0));
            match facts {
                Some((number, answer, value)) => {
                    assert_eq!(text(r.clone(), model), format!("EX{number};"));
                    assert_eq!(events(answer, model), [Event::Setting { item, value }]);
                }
                None => assert!(r.text(model).is_err()),
            }
        }
    }
}
