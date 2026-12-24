//! Rig control for the app: Yaesu's text commands for the FT-991A and the FT-891, from `rr73-cat`.
//!
//! As with the KX2's exports in [`crate::cat_kx2`], the app's serial link writes the bytes
//! [`cat_yaesu_encode`] returns and pushes every chunk it reads into one [`CatYaesuParser`]. Each
//! export takes the radio's model, `"ft991a"` or `"ft891"`: the two differ in their menu items'
//! numbers, their split command, their filter width's format and their frequency range. Requests
//! and events travel as JSON objects with a `type`, in the form of `rr73_cat::yaesu::Request` and
//! `rr73_cat::yaesu::Event`:
//!
//! - in: `{"type": "read_id"}`, `{"type": "set_frequency", "hz": 14074000}`, `{"type": "set_mode",
//!   "mode": "data-usb"}`, `{"type": "set_transmit", "on": true}`, `{"type": "read_setting",
//!   "item": "data_port"}` and the rest of `Request`;
//! - out: `{"type": "id", "id": 670}`, `{"type": "frequency", "hz": 14074000, "transceive":
//!   false}`, `{"type": "transmit", "on": true}`, `{"type": "busy"}`, `{"type": "noise", "bytes":
//!   12}` and the rest of `Event`.
//!
//! The CAT books give no answer to a set, so each set request carries the read that checks it, and
//! [`cat_yaesu_accepts`] says whether the read-back shows the set taken.

use rr73_cat::sim_yaesu::SimYaesu;
use rr73_cat::yaesu::{Event, Mode, Model, Parser, Request};
use wasm_bindgen::prelude::*;

fn model(name: &str) -> Result<Model, String> {
    match name {
        "ft991a" => Ok(Model::Ft991a),
        "ft891" => Ok(Model::Ft891),
        _ => Err(format!("model: {name:?}")),
    }
}

fn request(json: &str) -> Result<Request, String> {
    serde_json::from_str(json).map_err(|e| format!("request: {e}"))
}

fn event(json: &str) -> Result<Event, String> {
    serde_json::from_str(json).map_err(|e| format!("event: {e}"))
}

/// [`cat_yaesu_encode`] without the JavaScript error type, for native callers and tests.
pub fn cat_yaesu_encode_bytes(request_json: &str, model_name: &str) -> Result<Vec<u8>, String> {
    request(request_json)?
        .encode(model(model_name)?)
        .map_err(|e| e.to_string())
}

/// The bytes of one request (JSON, as `rr73_cat::yaesu::Request`) for the model, as a `Uint8Array`
/// to write to the port. Throws for malformed JSON, another model, and a frequency, mode or menu
/// item the radio does not have.
#[wasm_bindgen]
pub fn cat_yaesu_encode(request_json: &str, model: &str) -> Result<Vec<u8>, JsError> {
    cat_yaesu_encode_bytes(request_json, model).map_err(|e| JsError::new(&e))
}

/// [`cat_yaesu_answers`] without the JavaScript error type, for native callers and tests.
pub fn cat_yaesu_answers_json(request_json: &str, event_json: &str) -> Result<bool, String> {
    Ok(request(request_json)?.answered_by(&event(event_json)?))
}

/// True when the event (JSON, as one element of [`CatYaesuParser::push`]'s array) answers the
/// request (JSON): the read of its command, `?;`, or a garbled answer of its command. Throws for
/// malformed JSON.
#[wasm_bindgen]
pub fn cat_yaesu_answers(request_json: &str, event_json: &str) -> Result<bool, JsError> {
    cat_yaesu_answers_json(request_json, event_json).map_err(|e| JsError::new(&e))
}

/// [`cat_yaesu_accepts`] without the JavaScript error type, for native callers and tests.
pub fn cat_yaesu_accepts_json(request_json: &str, event_json: &str) -> Result<bool, String> {
    Ok(request(request_json)?.accepted_by(&event(event_json)?))
}

/// True when the event answers the request and the radio did what it asked: the data for a read,
/// a read-back equal to the set for a set (VFO-A to 10 Hz). False for `?;` and garbled answers.
/// Throws for malformed JSON.
#[wasm_bindgen]
pub fn cat_yaesu_accepts(request_json: &str, event_json: &str) -> Result<bool, JsError> {
    cat_yaesu_accepts_json(request_json, event_json).map_err(|e| JsError::new(&e))
}

/// Streaming reader for one serial link to an FT-991A or an FT-891. Push each chunk the port
/// delivers, in any sizes.
#[wasm_bindgen]
pub struct CatYaesuParser {
    parser: Parser,
}

impl CatYaesuParser {
    /// [`CatYaesuParser::new`] without the JavaScript error type, for native callers and tests.
    pub fn for_model(name: &str) -> Result<CatYaesuParser, String> {
        Ok(CatYaesuParser {
            parser: Parser::new(model(name)?),
        })
    }

    /// [`CatYaesuParser::push`] as events, for native callers and tests.
    pub fn push_events(&mut self, bytes: &[u8]) -> Vec<Event> {
        self.parser.push(bytes)
    }
}

#[wasm_bindgen]
impl CatYaesuParser {
    /// A parser for the model, `"ft991a"` or `"ft891"`, with nothing held. Throws for another.
    #[wasm_bindgen(constructor)]
    pub fn new(model: &str) -> Result<CatYaesuParser, JsError> {
        CatYaesuParser::for_model(model).map_err(|e| JsError::new(&e))
    }

    /// Reads bytes from the port and returns the events they complete as a JSON array, oldest
    /// first. Never throws for any bytes.
    pub fn push(&mut self, bytes: &[u8]) -> String {
        serde_json::to_string(&self.parser.push(bytes)).unwrap_or_else(|_| "[]".to_string())
    }

    /// Forgets an answer in progress, as after reopening the port.
    pub fn reset(&mut self) {
        self.parser.reset();
    }
}

/// The simulated radio of `rr73_cat::sim_yaesu`, for the app's unit tests: a fake serial port
/// answers the app's commands with [`CatYaesuSimForTests::receive`]. The app never uses it. Its
/// choices where the documents are silent are listed in `rr73_cat::sim_yaesu`.
#[wasm_bindgen]
pub struct CatYaesuSimForTests {
    sim: SimYaesu,
}

impl CatYaesuSimForTests {
    /// [`CatYaesuSimForTests::new`] without the JavaScript error type, for native callers and
    /// tests.
    pub fn for_model(name: &str) -> Result<CatYaesuSimForTests, String> {
        Ok(CatYaesuSimForTests {
            sim: SimYaesu::new(model(name)?),
        })
    }
}

#[wasm_bindgen]
impl CatYaesuSimForTests {
    /// The model, `"ft991a"` or `"ft891"`, on 14.074 MHz USB, receiving, with its menu as
    /// delivered. Throws for another model.
    #[wasm_bindgen(constructor)]
    pub fn new(model: &str) -> Result<CatYaesuSimForTests, JsError> {
        CatYaesuSimForTests::for_model(model).map_err(|e| JsError::new(&e))
    }

    /// Reads bytes from the app and returns the radio's answers.
    pub fn receive(&mut self, bytes: &[u8]) -> Vec<u8> {
        self.sim.receive(bytes)
    }

    /// The app sets the port's DTR and RTS lines, as opening a port and `setSignals` do.
    pub fn set_lines(&mut self, dtr: bool, rts: bool) {
        self.sim.set_lines(dtr, rts);
    }

    /// The operator turns VFO-A to `hz` (Hz). Returns what auto information sends, if anything.
    pub fn turn_dial(&mut self, hz: u32) -> Vec<u8> {
        self.sim.turn_dial(u64::from(hz))
    }

    /// The operator picks a mode (JSON string, as `"data-usb"`). Returns what auto information
    /// sends, or nothing for a mode the books do not list.
    pub fn press_mode(&mut self, mode_json: &str) -> Vec<u8> {
        match serde_json::from_str::<Mode>(mode_json) {
            Ok(m) => self.sim.press_mode(m),
            Err(_) => Vec::new(),
        }
    }

    /// The operator, VOX or the data jack keys or unkeys the radio. Returns what auto information
    /// sends, if anything.
    pub fn press_ptt(&mut self, on: bool) -> Vec<u8> {
        self.sim.press_ptt(on)
    }

    /// The number `ID` answers: another model's for a test of the wrong radio.
    pub fn set_id(&mut self, id: u16) {
        self.sim.id = id.min(9999);
    }

    /// The mode a change of band brings (JSON string), or the same mode for anything else.
    pub fn set_band_mode(&mut self, mode_json: &str) {
        self.sim.band_mode = serde_json::from_str::<Mode>(mode_json).ok();
    }

    /// Sets a menu item by its number as `EX` writes it, with its value as `EX` gives it. Ignored
    /// for an item the simulator does not hold.
    pub fn set_menu(&mut self, number: &str, value: &str) {
        if let Some(v) = self.sim.menu.get_mut(number) {
            *v = value.to_string();
        }
    }

    /// Turns split on or off.
    pub fn set_split(&mut self, on: bool) {
        self.sim.split = u8::from(on);
    }

    /// Turns the RX and TX clarifiers on or off at `offset_hz`. The FT-891 has one clarifier, the
    /// first.
    pub fn set_clarifier(&mut self, rx: bool, tx: bool, offset_hz: i32) {
        self.sim.rx_clar = rx;
        self.sim.tx_clar = tx;
        self.sim.offset_hz = offset_hz.clamp(-9999, 9999);
    }

    /// Puts the radio on a memory channel, or back on the VFO.
    pub fn set_memory(&mut self, on: bool) {
        self.sim.memory = u8::from(on);
    }

    /// Sets the filter width's code, and WIDTH on or off, which the FT-891 has.
    pub fn set_width(&mut self, code: u8, on: bool) {
        self.sim.width = code.min(21);
        self.sim.width_on = on;
    }

    /// Turns NARROW on or off.
    pub fn set_narrow(&mut self, on: bool) {
        self.sim.narrow = on;
    }

    /// Turns VOX on or off.
    pub fn set_vox(&mut self, on: bool) {
        self.sim.vox = on;
    }

    /// Turns auto information on or off.
    pub fn set_auto_info(&mut self, on: bool) {
        self.sim.auto_info = on;
    }

    /// True while the radio transmits, by CAT or on its own PTT.
    #[wasm_bindgen(getter)]
    pub fn transmit(&self) -> bool {
        self.sim.transmitting()
    }

    /// The port's RTS line, as the app last set it.
    #[wasm_bindgen(getter)]
    pub fn rts(&self) -> bool {
        self.sim.rts
    }

    /// The port's DTR line, as the app last set it.
    #[wasm_bindgen(getter)]
    pub fn dtr(&self) -> bool {
        self.sim.dtr
    }

    /// VFO-A, Hz.
    #[wasm_bindgen(getter)]
    pub fn frequency(&self) -> u32 {
        u32::try_from(self.sim.hz).unwrap_or(u32::MAX)
    }

    /// The mode as JSON, as `"data-usb"`.
    #[wasm_bindgen(getter)]
    pub fn mode(&self) -> String {
        serde_json::to_string(&self.sim.mode).unwrap_or_default()
    }

    /// `FA` and `MD` sets that arrived while the radio transmitted.
    #[wasm_bindgen(getter)]
    pub fn sets_while_transmitting(&self) -> u32 {
        u32::try_from(self.sim.sets_while_transmitting.len()).unwrap_or(u32::MAX)
    }

    /// Every command received, as text without semicolons, joined by `;`.
    #[wasm_bindgen(getter)]
    pub fn received(&self) -> String {
        self.sim.received.join(";")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_encode_from_json_for_each_model() {
        for model in ["ft991a", "ft891"] {
            assert_eq!(
                cat_yaesu_encode_bytes(r#"{"type":"read_id"}"#, model),
                Ok(b"ID;".to_vec())
            );
            assert_eq!(
                cat_yaesu_encode_bytes(r#"{"type":"set_frequency","hz":14074000}"#, model),
                Ok(b"FA014074000;FA;".to_vec())
            );
            assert_eq!(
                cat_yaesu_encode_bytes(r#"{"type":"set_mode","mode":"data-usb"}"#, model),
                Ok(b"MD0C;MD0;".to_vec())
            );
            assert_eq!(
                cat_yaesu_encode_bytes(r#"{"type":"set_transmit","on":true}"#, model),
                Ok(b"TX1;TX;".to_vec())
            );
        }
        let timer = r#"{"type":"read_setting","item":"time_out_timer"}"#;
        assert_eq!(cat_yaesu_encode_bytes(timer, "ft991a"), Ok(b"EX036;".to_vec()));
        assert_eq!(cat_yaesu_encode_bytes(timer, "ft891"), Ok(b"EX0514;".to_vec()));
        let two_metres = r#"{"type":"set_frequency","hz":144174000}"#;
        assert!(cat_yaesu_encode_bytes(two_metres, "ft991a").is_ok());
        assert!(cat_yaesu_encode_bytes(two_metres, "ft891").is_err());
        assert!(cat_yaesu_encode_bytes(r#"{"type":"set_mode","mode":"data"}"#, "ft991a").is_err());
        assert!(cat_yaesu_encode_bytes(r#"{"type":"read_id"}"#, "ft710").is_err());
        assert!(cat_yaesu_encode_bytes("{", "ft991a").is_err());
        assert!(CatYaesuParser::for_model("ic705").is_err());
        assert!(CatYaesuSimForTests::for_model("").is_err());
    }

    #[test]
    fn the_parser_returns_events_as_json_and_answers_are_matched() {
        let mut radio = CatYaesuSimForTests::for_model("ft991a").expect("model");
        radio.set_lines(false, true);
        let mut parser = CatYaesuParser::for_model("ft991a").expect("model");
        let reply = radio.receive(b"TX1;TX;");
        let (a, b) = reply.split_at(2);
        assert_eq!(parser.push(a), "[]");
        assert_eq!(parser.push(b), r#"[{"type":"transmit","on":true}]"#);
        let on = r#"{"type":"set_transmit","on":true}"#;
        let off = r#"{"type":"set_transmit","on":false}"#;
        let tx1 = r#"{"type":"transmit","on":true}"#;
        assert_eq!(cat_yaesu_answers_json(on, tx1), Ok(true));
        assert_eq!(cat_yaesu_accepts_json(on, tx1), Ok(true));
        assert_eq!(cat_yaesu_answers_json(off, tx1), Ok(true));
        assert_eq!(cat_yaesu_accepts_json(off, tx1), Ok(false));
        assert_eq!(cat_yaesu_accepts_json(on, r#"{"type":"busy"}"#), Ok(false));
        assert_eq!(cat_yaesu_answers_json(r#"{"type":"read_mode"}"#, tx1), Ok(false));
        assert!(cat_yaesu_answers_json(on, "{}").is_err());
        assert_eq!(parser.push(&[0x80, 0x81]), r#"[{"type":"noise","bytes":2}]"#);
        parser.push(b"FA0140");
        parser.reset();
        assert_eq!(parser.push(b"74000;"), r#"[{"type":"noise","bytes":6}]"#);
        // The model decides the filter width's format.
        let mut ft891 = CatYaesuParser::for_model("ft891").expect("model");
        let width = r#"[{"type":"width","code":17,"on":true}]"#;
        assert_eq!(parser.push(b"SH017;"), width);
        assert_eq!(ft891.push(b"SH0117;"), width);
    }

    #[test]
    fn the_test_simulator_answers_like_the_crate_simulator() {
        let mut radio = CatYaesuSimForTests::for_model("ft891").expect("model");
        assert_eq!(radio.frequency(), 14_074_000);
        assert_eq!(radio.mode(), r#""usb""#);
        // CAT RTS is at ENABLE as delivered: nothing comes back until RTS is high.
        assert!(radio.receive(b"ID;").is_empty());
        radio.set_lines(false, true);
        assert!(radio.rts() && !radio.dtr());
        assert_eq!(radio.receive(b"ID;"), b"ID0650;");
        radio.set_id(670);
        assert_eq!(radio.receive(b"ID;"), b"ID0670;");
        assert_eq!(radio.receive(b"MD0C;MD0;"), b"MD0C;");
        radio.set_band_mode(r#""lsb""#);
        assert_eq!(radio.receive(b"FA007074000;MD0;"), b"MD01;");
        radio.set_menu("0812", "0");
        radio.set_menu("999", "0");
        assert_eq!(radio.receive(b"EX0812;"), b"EX08120;");
        radio.set_split(true);
        radio.set_clarifier(true, false, -120);
        radio.set_memory(true);
        radio.set_width(17, true);
        radio.set_narrow(true);
        radio.set_vox(true);
        assert_eq!(
            radio.receive(b"ST;IF;SH0;NA0;VX;"),
            b"ST1;IF001007074000-012010110000;SH0117;NA01;VX1;"
        );
        radio.set_auto_info(true);
        assert_eq!(radio.turn_dial(14_074_000), b"FA014074000;");
        assert_eq!(radio.press_mode(r#""usb""#), b"MD02;");
        assert!(radio.press_mode(r#""wfm""#).is_empty());
        assert_eq!(radio.press_ptt(true), b"TX2;");
        assert!(radio.transmit());
        assert_eq!(radio.receive(b"FA007074000;"), b"?;");
        assert_eq!(radio.sets_while_transmitting(), 1);
        assert!(radio.received().ends_with("VX;FA007074000"));
    }
}
