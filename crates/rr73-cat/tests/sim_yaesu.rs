//! Each request against the simulated FT-991A and FT-891 (`rr73_cat::sim_yaesu`): the answers RR73
//! reads, the sets and their read-back, transmit and receive, CAT RTS, the menu items, auto
//! information, and sets that arrive while the radio transmits.

use rr73_cat::sim_yaesu::SimYaesu;
use rr73_cat::yaesu::{Event, MenuItem, Mode, Model, Parser, Request, Split};

/// A radio whose port holds RTS high.
fn radio(model: Model) -> SimYaesu {
    let mut radio = SimYaesu::new(model);
    radio.set_lines(false, true);
    radio
}

/// Sends a request and returns the events of the radio's answer.
fn ask(radio: &mut SimYaesu, r: &Request) -> Vec<Event> {
    let bytes = radio.receive(&r.encode(radio.model).expect("encode"));
    Parser::new(radio.model).push(&bytes)
}

/// The one event that answers `r`, and that there is exactly one.
fn answer(radio: &mut SimYaesu, r: &Request) -> Event {
    let answers: Vec<Event> = ask(radio, r).into_iter().filter(|e| r.answered_by(e)).collect();
    assert_eq!(answers.len(), 1, "{r:?}: {answers:?}");
    answers[0].clone()
}

#[test]
fn reads_answer_with_the_radio_state() {
    for model in Model::ALL {
        let mut radio = radio(model);
        assert_eq!(answer(&mut radio, &Request::ReadId), Event::Id { id: model.id() });
        assert_eq!(
            answer(&mut radio, &Request::ReadFrequency),
            Event::Frequency {
                hz: 14_074_000,
                transceive: false
            }
        );
        assert_eq!(
            answer(&mut radio, &Request::ReadMode),
            Event::Mode {
                mode: Mode::Usb,
                transceive: false
            }
        );
        assert_eq!(
            answer(&mut radio, &Request::ReadTransmit),
            Event::Transmit { on: false }
        );
        assert_eq!(
            answer(&mut radio, &Request::ReadSplit),
            Event::Split { split: Split::Off }
        );
        assert_eq!(answer(&mut radio, &Request::ReadVox), Event::Vox { on: false });
        assert_eq!(
            answer(&mut radio, &Request::ReadNarrow),
            Event::Narrow { on: false }
        );
    }
}

#[test]
fn sets_are_read_back_and_accepted() {
    for model in Model::ALL {
        let mut radio = radio(model);
        let set = Request::SetFrequency { hz: 7_074_000 };
        assert!(set.accepted_by(&answer(&mut radio, &set)));
        assert_eq!(radio.hz, 7_074_000);
        let data = Request::SetMode { mode: Mode::DataUsb };
        assert!(data.accepted_by(&answer(&mut radio, &data)));
        assert_eq!(radio.mode, Mode::DataUsb);
        assert_eq!(radio.received, ["FA007074000", "FA", "MD0C", "MD0"]);
        radio.narrow = true;
        for set in [Request::SetNarrow { on: false }, Request::SetWidth { code: 17 }] {
            assert!(set.accepted_by(&answer(&mut radio, &set)), "{set:?}");
        }
        assert_eq!((radio.narrow, radio.width, radio.width_on), (false, 17, true));
    }
}

#[test]
fn a_frequency_outside_the_operating_range_keeps_the_dial() {
    // 70 MHz: within `FA`'s digits, outside the FT-991A's 3 ranges (991A OM p. 44).
    let mut radio = radio(Model::Ft991a);
    let set = Request::SetFrequency { hz: 70_154_000 };
    let e = answer(&mut radio, &set);
    assert!(set.answered_by(&e) && !set.accepted_by(&e));
    assert_eq!(radio.hz, 14_074_000);
    let two_metres = Request::SetFrequency { hz: 144_174_000 };
    assert!(two_metres.accepted_by(&answer(&mut radio, &two_metres)));
}

#[test]
fn transmit_and_receive_read_back() {
    for model in Model::ALL {
        let mut radio = radio(model);
        let on = Request::SetTransmit { on: true };
        let off = Request::SetTransmit { on: false };
        assert!(on.accepted_by(&answer(&mut radio, &on)));
        assert!(radio.transmitting());
        assert!(off.accepted_by(&answer(&mut radio, &off)));
        assert!(!radio.transmitting());
        assert_eq!(radio.received, ["TX1", "TX", "TX0", "TX"]);
        // The radio's own PTT outlasts TX0 and reads TX2.
        radio.press_ptt(true);
        assert!(!off.accepted_by(&answer(&mut radio, &off)));
        assert_eq!(radio.receive(b"TX;"), b"TX2;");
        radio.press_ptt(false);
        assert!(off.accepted_by(&answer(&mut radio, &off)));
    }
}

#[test]
fn with_cat_rts_enabled_the_radio_sends_only_while_rts_is_high() {
    for (model, item) in [(Model::Ft991a, "033"), (Model::Ft891, "0508")] {
        let mut radio = SimYaesu::new(model);
        assert!(radio.receive(b"ID;").is_empty());
        // DTR alone does not do.
        radio.set_lines(true, false);
        assert!(radio.receive(b"ID;").is_empty());
        radio.set_lines(false, true);
        assert_eq!(answer(&mut radio, &Request::ReadId), Event::Id { id: model.id() });
        // Commands are carried out all the same.
        radio.set_lines(false, false);
        assert!(radio.receive(b"TX1;TX;").is_empty());
        assert!(radio.transmitting());
        // With CAT RTS at DISABLE the line does not matter.
        radio.menu.insert(item, "0".to_string());
        assert_eq!(radio.receive(b"TX0;TX;"), b"TX0;");
    }
}

#[test]
fn menu_items_read_their_defaults() {
    let read = |radio: &mut SimYaesu, item| match answer(radio, &Request::ReadSetting { item }) {
        Event::Setting { item: got, value } if got == item => value,
        e => panic!("{item:?}: {e:?}"),
    };
    let mut ft991a = radio(Model::Ft991a);
    let mut ft891 = radio(Model::Ft891);
    // TX TOT off, REAR, the RTTY/DATA jack, MIC, RX, PSK, 0 Hz, 10 ms (991A OM pp. 125 to 127).
    assert_eq!(read(&mut ft991a, MenuItem::TimeOutTimer), 0);
    assert_eq!(read(&mut ft991a, MenuItem::DataIn), 1);
    for item in [
        MenuItem::DataPort,
        MenuItem::VoxSelect,
        MenuItem::ClarSelect,
        MenuItem::DataScheme,
        MenuItem::OtherDisp,
        MenuItem::OtherShift,
        MenuItem::CatTot,
    ] {
        assert_eq!(read(&mut ft991a, item), 0, "{item:?}");
    }
    // The FT-891's DATA BFO is LSB as delivered (891 AM p. 71).
    assert_eq!(read(&mut ft891, MenuItem::DataBfo), 1);
    assert_eq!(read(&mut ft891, MenuItem::TimeOutTimer), 0);
    ft891.menu.insert("0514", "10".to_string());
    assert_eq!(read(&mut ft891, MenuItem::TimeOutTimer), 10);
}

#[test]
fn information_carries_the_clarifier_and_the_memory() {
    let mut radio = radio(Model::Ft991a);
    radio.tx_clar = true;
    radio.offset_hz = -250;
    radio.mode = Mode::DataUsb;
    let info = |hz, xit, memory| Event::Info {
        hz,
        mode: Some(Mode::DataUsb),
        rit: false,
        xit,
        offset_hz: -250,
        memory,
    };
    assert_eq!(
        answer(&mut radio, &Request::ReadInfo),
        info(14_074_000, true, false)
    );
    radio.memory = 1;
    assert_eq!(
        answer(&mut radio, &Request::ReadInfo),
        info(14_074_000, true, true)
    );
    // The FT-891's second clarifier digit is fixed at 0 (891 CAT p. 10).
    radio.model = Model::Ft891;
    assert_eq!(
        answer(&mut radio, &Request::ReadInfo),
        info(14_074_000, false, true)
    );
}

#[test]
fn the_filter_width_reads_in_each_radio_s_format() {
    for (model, bytes) in [(Model::Ft991a, &b"SH017;"[..]), (Model::Ft891, &b"SH0117;"[..])] {
        let mut radio = radio(model);
        radio.width = 17;
        radio.width_on = true;
        assert_eq!(radio.receive(b"SH0;"), bytes);
        assert_eq!(
            answer(&mut radio, &Request::ReadWidth),
            Event::Width { code: 17, on: true }
        );
    }
}

#[test]
fn sets_while_transmitting_are_refused_and_kept() {
    for model in Model::ALL {
        let mut radio = radio(model);
        radio.receive(b"TX1;");
        for r in [
            Request::SetFrequency { hz: 14_076_000 },
            Request::SetMode { mode: Mode::DataUsb },
            Request::SetNarrow { on: true },
        ] {
            assert_eq!(ask(&mut radio, &r)[0], Event::Busy, "{r:?}");
        }
        assert_eq!(radio.sets_while_transmitting, ["FA014076000", "MD0C", "NA01"]);
        assert_eq!((radio.hz, radio.mode), (14_074_000, Mode::Usb));
        // Reads still answer.
        assert_eq!(
            answer(&mut radio, &Request::ReadTransmit),
            Event::Transmit { on: true }
        );
    }
}

#[test]
fn a_band_change_may_bring_another_mode() {
    let mut radio = radio(Model::Ft891);
    radio.mode = Mode::DataUsb;
    radio.band_mode = Some(Mode::Lsb);
    radio.receive(b"FA014076000;");
    assert_eq!(radio.mode, Mode::DataUsb);
    radio.receive(b"FA007074000;");
    assert_eq!(radio.mode, Mode::Lsb);
}

#[test]
fn a_change_from_cw_moves_the_dial_by_the_pitch() {
    for (cw, shown) in [(Mode::CwU, 14_074_700), (Mode::CwL, 14_073_300)] {
        let mut radio = radio(Model::Ft991a);
        radio.press_mode(cw);
        assert_eq!(radio.hz, shown);
        radio.receive(b"FA007074000;MD0C;");
        assert_eq!(radio.hz, if cw == Mode::CwU { 7_073_300 } else { 7_074_700 });
        // Between other modes the dial stays.
        radio.receive(b"FA007074000;MD02;MD0C;");
        assert_eq!(radio.hz, 7_074_000);
    }
}

#[test]
fn auto_information_reports_the_operators_changes() {
    let mut radio = radio(Model::Ft991a);
    assert!(radio.turn_dial(14_075_000).is_empty());
    radio.auto_info = true;
    assert_eq!(radio.turn_dial(14_076_000), b"FA014076000;");
    assert_eq!(radio.press_mode(Mode::DataUsb), b"MD0C;");
    assert_eq!(radio.press_ptt(true), b"TX2;");
    assert!(radio.turn_dial(500_000_000).is_empty());
}

#[test]
fn commands_in_lower_case_and_unknown_commands() {
    let mut radio = radio(Model::Ft991a);
    assert_eq!(radio.receive(b"fa;"), b"FA014074000;");
    for bad in ["ZZ;", "ST;", "FA14074000;", "MD0F;", "EX999;", "TX2;", ";"] {
        assert_eq!(radio.receive(bad.as_bytes()), b"?;", "{bad}");
    }
    // Non-ASCII bytes never panic.
    assert_eq!(radio.receive("é;FAé;".as_bytes()), b"?;?;");
}
