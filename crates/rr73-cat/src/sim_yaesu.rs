//! A simulated Yaesu FT-991A or FT-891 on its Enhanced COM port, for tests. It reads the text
//! commands of [`crate::yaesu`] and answers the reads in the formats of the CAT books.
//!
//! The books give formats, not every behaviour. Where they are silent the simulator makes a
//! choice, and these choices are not facts about the radio:
//!
//! - With CAT RTS at ENABLE and the port's RTS line low, it takes commands and sends nothing. The
//!   manuals say the item "monitors the computer status using the RTS signal" (991A OM p. 131, 891
//!   AM p. 79).
//! - It answers `?;` to commands it does not model, to parameters the book does not list, and to
//!   `FA`, `MD`, `SH` and `NA` sets while it transmits. Those sets it does not apply, and keeps in
//!   [`SimYaesu::sets_while_transmitting`] for tests that check none arrive.
//! - It keeps one filter width and one NARROW for every mode, and takes any width code the table
//!   lists for some mode.
//! - It keeps its dial for a frequency outside its operating range, as the FT-991A does for one
//!   entered at its keys (991A OM p. 44).
//! - `TX` says transmit at once after `TX1`, and receive at once after `TX0`. `TX0` does not end a
//!   transmission on the radio's own PTT, which reads `TX2`.
//! - A band change can bring another mode ([`SimYaesu::band_mode`]): both manuals say the radio
//!   keeps a mode for each band (991A OM p. 39, 891 OM p. 29).
//! - A change of mode to CW-U moves the dial up by the CW pitch, [`CW_PITCH_HZ`], to CW-L down, and
//!   from them back: CW FREQ DISPLAY as delivered shows the frequency "with the pitch offset added"
//!   (991A OM p. 133, 891 AM p. 84). The manuals give this for a change between SSB and CW.
//! - With auto information on it reports `FA`, `MD0` and `TX` by itself at once.
//! - The Standard COM port is not modelled: a port that takes bytes and answers none.

use std::collections::BTreeMap;

use crate::yaesu::{Mode, Model, TERMINATOR, WIDTH_CODES};

/// The CW pitch, Hz.
pub const CW_PITCH_HZ: u64 = 700;

/// The amateur bands the simulator tells apart, Hz, to know when a frequency set changes band.
const BANDS: [(u64, u64); 13] = [
    (1_800_000, 2_000_000),
    (3_500_000, 4_000_000),
    (5_250_000, 5_450_000),
    (7_000_000, 7_300_000),
    (10_100_000, 10_150_000),
    (14_000_000, 14_350_000),
    (18_068_000, 18_168_000),
    (21_000_000, 21_450_000),
    (24_890_000, 24_990_000),
    (28_000_000, 29_700_000),
    (50_000_000, 54_000_000),
    (144_000_000, 148_000_000),
    (430_000_000, 450_000_000),
];

fn band_of(hz: u64) -> Option<usize> {
    BANDS.iter().position(|&(lo, hi)| (lo..=hi).contains(&hz))
}

/// True inside the radio's operating range, Hz (991A OM p. 44; 891 CAT p. 9).
pub fn in_range(model: Model, hz: u64) -> bool {
    let hf = (30_000..=56_000_000).contains(&hz);
    match model {
        Model::Ft991a => {
            hf || (118_000_000..=164_000_000).contains(&hz) || (420_000_000..=470_000_000).contains(&hz)
        }
        Model::Ft891 => hf,
    }
}

/// The menu items the simulator holds, by number, at their defaults (991A OM pp. 125 to 127, 891 AM
/// pp. 70 to 72). TX TOT is OFF outside Europe.
fn menu_defaults(model: Model) -> BTreeMap<&'static str, String> {
    let items: &[(&str, &str)] = match model {
        // CAT TOT, CAT RTS, TX TOT, CLAR MODE SELECT, DATA MODE, OTHER DISP, OTHER SHIFT, DATA IN,
        // DATA PTT, DATA PORT, VOX SELECT.
        Model::Ft991a => &[
            ("032", "0"),
            ("033", "1"),
            ("036", "00"),
            ("040", "0"),
            ("062", "0"),
            ("064", "+0000"),
            ("065", "+0000"),
            ("070", "1"),
            ("071", "0"),
            ("072", "0"),
            ("142", "0"),
        ],
        // The same without DATA PORT, and DATA BFO on LSB.
        Model::Ft891 => &[
            ("0507", "0"),
            ("0508", "1"),
            ("0514", "00"),
            ("0518", "0"),
            ("0801", "0"),
            ("0803", "+0000"),
            ("0804", "+0000"),
            ("0809", "1"),
            ("0810", "0"),
            ("0812", "1"),
            ("1616", "0"),
        ],
    };
    items.iter().map(|&(n, v)| (n, v.to_string())).collect()
}

/// The simulated radio.
#[derive(Debug, Clone)]
pub struct SimYaesu {
    /// The model.
    pub model: Model,
    /// The number `ID` answers, the model's own at first.
    pub id: u16,
    /// VFO-A, Hz.
    pub hz: u64,
    /// The mode.
    pub mode: Mode,
    /// The mode a change of band brings; `None` keeps the mode.
    pub band_mode: Option<Mode>,
    /// Transmitting by CAT, on `TX1`.
    pub cat_tx: bool,
    /// Transmitting on the radio's own PTT or VOX.
    pub own_tx: bool,
    /// The port's DTR line, as the controller set it. Nothing on the Enhanced port uses it.
    pub dtr: bool,
    /// The port's RTS line, as the controller set it.
    pub rts: bool,
    /// Split as the radio reads it: 0 off, 1 on, and on the FT-891 2 for on and 5 kHz up.
    pub split: u8,
    /// The RX clarifier on; on the FT-891 the clarifier on.
    pub rx_clar: bool,
    /// The TX clarifier on. The FT-891 always reports 0.
    pub tx_clar: bool,
    /// The clarifier's offset, Hz.
    pub offset_hz: i32,
    /// VFO or memory as `IF` codes it: 0 VFO, 1 memory, 2 memory tune.
    pub memory: u8,
    /// The filter width's code. 0 at first, the mode's default.
    pub width: u8,
    /// WIDTH on. The FT-891's.
    pub width_on: bool,
    /// NARROW on.
    pub narrow: bool,
    /// VOX on.
    pub vox: bool,
    /// Auto information on.
    pub auto_info: bool,
    /// Menu items by their number, as `EX` writes it, with their values as `EX` gives them.
    pub menu: BTreeMap<&'static str, String>,
    /// Every command received, oldest first, as text without its semicolon.
    pub received: Vec<String>,
    /// `FA`, `MD`, `SH` and `NA` sets that arrived while transmitting, oldest first.
    pub sets_while_transmitting: Vec<String>,
    input: Vec<u8>,
}

impl SimYaesu {
    /// A radio of `model` on 14.074 MHz USB, receiving, with the menu at its defaults and the
    /// port's lines low.
    pub fn new(model: Model) -> Self {
        Self {
            model,
            id: model.id(),
            hz: 14_074_000,
            mode: Mode::Usb,
            band_mode: None,
            cat_tx: false,
            own_tx: false,
            dtr: false,
            rts: false,
            split: 0,
            rx_clar: false,
            tx_clar: false,
            offset_hz: 0,
            memory: 0,
            width: 0,
            width_on: false,
            narrow: false,
            vox: false,
            auto_info: false,
            menu: menu_defaults(model),
            received: Vec::new(),
            sets_while_transmitting: Vec::new(),
            input: Vec::new(),
        }
    }

    /// The controller sets the port's DTR and RTS lines, as opening a port and `setSignals` do.
    pub fn set_lines(&mut self, dtr: bool, rts: bool) {
        self.dtr = dtr;
        self.rts = rts;
    }

    /// True while transmitting, by CAT or on the radio's own PTT.
    pub fn transmitting(&self) -> bool {
        self.cat_tx || self.own_tx
    }

    /// True when the radio sends what it has to say: RTS high, or CAT RTS at DISABLE.
    pub fn sends(&self) -> bool {
        let item = match self.model {
            Model::Ft991a => "033",
            Model::Ft891 => "0508",
        };
        self.rts || self.menu.get(item).is_some_and(|v| v == "0")
    }

    /// The `IF` answer for the present state (p. 10 of both books).
    pub fn info(&self) -> String {
        let sign = if self.offset_hz < 0 { '-' } else { '+' };
        let tx_clar = self.tx_clar && self.model == Model::Ft991a;
        format!(
            "IF001{:09}{sign}{:04}{}{}{}{}0000;",
            self.hz,
            self.offset_hz.unsigned_abs().min(9999),
            u8::from(self.rx_clar),
            u8::from(tx_clar),
            self.mode.code(),
            self.memory.min(6),
        )
    }

    fn transmit_answer(&self) -> String {
        let v = match (self.cat_tx, self.own_tx) {
            (true, _) => 1,
            (false, true) => 2,
            (false, false) => 0,
        };
        format!("TX{v};")
    }

    /// What the radio sends by itself after a change, with auto information on and RTS high.
    fn report(&self, text: String) -> Vec<u8> {
        if self.auto_info && self.sends() {
            text.into_bytes()
        } else {
            Vec::new()
        }
    }

    /// The operator turns VFO-A to `hz`. Returns what auto information sends, if anything.
    pub fn turn_dial(&mut self, hz: u64) -> Vec<u8> {
        if !in_range(self.model, hz) {
            return Vec::new();
        }
        self.hz = hz;
        self.report(format!("FA{hz:09};"))
    }

    /// The operator picks a mode. Returns what auto information sends, if anything.
    pub fn press_mode(&mut self, mode: Mode) -> Vec<u8> {
        self.change_mode(mode);
        self.report(format!("MD0{};", mode.code()))
    }

    /// Changes the mode, and the dial by the CW pitch into and out of CW.
    fn change_mode(&mut self, mode: Mode) {
        match self.mode {
            Mode::CwU => self.hz = self.hz.saturating_sub(CW_PITCH_HZ),
            Mode::CwL => self.hz += CW_PITCH_HZ,
            _ => {}
        }
        match mode {
            Mode::CwU => self.hz += CW_PITCH_HZ,
            Mode::CwL => self.hz = self.hz.saturating_sub(CW_PITCH_HZ),
            _ => {}
        }
        self.mode = mode;
    }

    /// The operator, VOX or the data jack keys or unkeys the radio. Returns what auto information
    /// sends, if anything.
    pub fn press_ptt(&mut self, on: bool) -> Vec<u8> {
        self.own_tx = on;
        self.report(self.transmit_answer())
    }

    /// Reads commands from the controller and returns the radio's answers.
    pub fn receive(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut out = String::new();
        for &b in bytes {
            if b != TERMINATOR {
                self.input.push(b);
                continue;
            }
            // Upper or lower case (p. 2 of both books); other bytes become DEL, one byte each, so
            // the command's letters can be split off.
            let text: String = self
                .input
                .drain(..)
                .map(|b| {
                    if b.is_ascii() {
                        char::from(b.to_ascii_uppercase())
                    } else {
                        '\u{7f}'
                    }
                })
                .collect();
            out.push_str(&self.command(&text));
            self.received.push(text);
        }
        if self.sends() {
            out.into_bytes()
        } else {
            Vec::new()
        }
    }

    fn refused() -> String {
        "?;".to_string()
    }

    /// One command, without its semicolon. Returns the answer, empty for a set.
    fn command(&mut self, text: &str) -> String {
        let (name, data) = text.split_at(text.len().min(2));
        let set = match name {
            "FA" => !data.is_empty(),
            "MD" | "SH" | "NA" => data.len() > 1,
            _ => false,
        };
        if set && self.transmitting() {
            self.sets_while_transmitting.push(text.to_string());
            return Self::refused();
        }
        let split = match self.model {
            Model::Ft991a => "FT",
            Model::Ft891 => "ST",
        };
        match (name, data) {
            ("ID", "") => format!("ID{:04};", self.id),
            ("FA", "") => format!("FA{:09};", self.hz),
            ("FA", d) => self.set_frequency(d),
            ("MD", "0") => format!("MD0{};", self.mode.code()),
            ("MD", d) => {
                let mode = d.strip_prefix('0').and_then(|c| match c.as_bytes() {
                    [c] => Mode::from_code(char::from(*c)),
                    _ => None,
                });
                match mode {
                    Some(m) if m.on(self.model) => {
                        self.change_mode(m);
                        String::new()
                    }
                    _ => Self::refused(),
                }
            }
            ("TX", "") => self.transmit_answer(),
            ("TX", "1") => {
                self.cat_tx = true;
                String::new()
            }
            ("TX", "0") => {
                self.cat_tx = false;
                String::new()
            }
            ("IF", "") => self.info(),
            (c, "") if c == split => format!("{split}{};", self.split),
            ("SH", "0") => match self.model {
                Model::Ft991a => format!("SH0{:02};", self.width),
                Model::Ft891 => format!("SH0{}{:02};", u8::from(self.width_on), self.width),
            },
            ("SH", d) => self.set_width(d),
            ("NA", "0") => format!("NA0{};", u8::from(self.narrow)),
            ("NA", "00" | "01") => {
                self.narrow = data == "01";
                String::new()
            }
            ("VX", "") => format!("VX{};", u8::from(self.vox)),
            ("EX", d) => match self.menu.get(d) {
                Some(v) => format!("EX{d}{v};"),
                None => Self::refused(),
            },
            _ => Self::refused(),
        }
    }

    /// `SH`'s data: a fixed 0, on the FT-891 off or on, and the code.
    fn set_width(&mut self, d: &str) -> String {
        let (on, code) = match (self.model, d.strip_prefix('0')) {
            (Model::Ft991a, Some(code)) => (true, code),
            (Model::Ft891, Some(rest)) => match rest.split_at_checked(1) {
                Some(("0", code)) => (false, code),
                Some(("1", code)) => (true, code),
                _ => return Self::refused(),
            },
            (_, None) => return Self::refused(),
        };
        match code.parse::<u8>() {
            Ok(v) if code.len() == 2 && v <= WIDTH_CODES => {
                self.width_on = on;
                self.width = v;
                String::new()
            }
            _ => Self::refused(),
        }
    }

    fn set_frequency(&mut self, d: &str) -> String {
        let Some(hz) = (d.len() == 9 && d.bytes().all(|b| b.is_ascii_digit()))
            .then(|| d.parse::<u64>().ok())
            .flatten()
        else {
            return Self::refused();
        };
        if !in_range(self.model, hz) {
            return String::new();
        }
        if band_of(hz) != band_of(self.hz)
            && let Some(mode) = self.band_mode
        {
            self.mode = mode;
        }
        self.hz = hz;
        String::new()
    }
}
