//! The Yaesu FT-991A and FT-891 commands RR73 uses, as typed requests and parsed events.
//!
//! Yaesu's CAT protocol is text: a command of 2 letters, parameters of a fixed number of characters,
//! and a semicolon (CAT book p. 2). A read is the letters, with a fixed `0` for some commands, and
//! the semicolon; the answer has the set's format. The books give no answer to a set, so each set
//! RR73 sends is followed by the read of the same command, and the read's answer says whether the
//! radio took it.
//!
//! | Request | Sent | Answer | 991A CAT | 891 CAT |
//! | --- | --- | --- | --- | --- |
//! | Read the model | `ID;` | `ID0670;` FT-991A, `ID0650;` FT-891 | p. 10 | p. 10 |
//! | Read VFO-A | `FA;` | `FA` and 9 digits, Hz | p. 9 | p. 9 |
//! | Set VFO-A | `FA014074000;FA;` | as the read | p. 9 | p. 9 |
//! | Read the mode | `MD0;` | `MD0` and the mode's code | p. 11 | p. 11 |
//! | Set the mode | `MD0C;MD0;` | as the read | p. 11 | p. 11 |
//! | Read transmit or receive | `TX;` | `TX0;` receive, `TX1;` CAT transmits, `TX2;` the radio transmits | p. 17 | p. 18 |
//! | Transmit, receive | `TX1;TX;`, `TX0;TX;` | as the read | p. 17 | p. 18 |
//! | Read general information | `IF;` | `IF`, 25 characters | p. 10 | p. 10 |
//! | Read split | `FT;`, `ST;` | `FT0;` or `FT1;`, `ST0;` to `ST2;` | p. 9 | p. 17 |
//! | Read the filter width | `SH0;` | `SH0` and 2 digits; on the FT-891 an on or off digit before them | p. 16 | pp. 16, 17 |
//! | Set the filter width | `SH017;SH0;`, `SH0117;SH0;` | as the read | p. 16 | pp. 16, 17 |
//! | Read narrow | `NA0;` | `NA00;` off, `NA01;` on | p. 13 | p. 13 |
//! | Set narrow | `NA00;NA0;` | as the read | p. 13 | p. 13 |
//! | Read VOX | `VX;` | `VX0;` off, `VX1;` on | p. 18 | p. 18 |
//! | Read a menu item | `EX072;`, `EX0812;` | the same with the item's value | pp. 7 to 9 | pp. 7 to 9 |
//!
//! `TX;` reads on these radios and transmits on others that speak a similar language, so a link
//! asks `ID;` first and sends nothing else until a 4-digit answer names a Yaesu ([`Event::Id`]).
//!
//! Sources, cited by printed page:
//!
//! - FT-991A CAT Operation Reference Manual, 1711-D ("991A CAT").
//! - FT-891 CAT Operation Reference Book, 1909-C ("891 CAT").
//! - FT-991A Operating Manual, 2111A-KS-1 ("991A OM").
//! - FT-891 Operating Manual, 1611A-BO-2 ("891 OM").
//! - FT-891 Advance Manual, 1806-F ("891 AM").
//!
//! The books give no error answer, no character format for the port and no response times. The
//! parser takes `?;` as [`Event::Busy`]: the radio refused a command.

use serde::{Deserialize, Serialize};
use std::ops::RangeInclusive;
use thiserror::Error;

/// The end of every command and answer (991A CAT p. 2, 891 CAT p. 2).
pub const TERMINATOR: u8 = b';';

/// The longest answer the parser holds before it drops the bytes as noise. The longest RR73 reads
/// is `IF`, 28 bytes with its letters and semicolon (p. 10 of both books).
pub const MAX_ANSWER: usize = 64;

/// The last code of the filter width table (991A CAT p. 16, 891 CAT p. 17).
pub const WIDTH_CODES: u8 = 21;

/// A radio this module drives.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Model {
    /// FT-991A.
    Ft991a,
    /// FT-891.
    Ft891,
}

impl Model {
    /// Every model.
    pub const ALL: [Model; 2] = [Model::Ft991a, Model::Ft891];

    /// The number `ID;` answers (p. 10 of both books).
    pub fn id(self) -> u16 {
        match self {
            Model::Ft991a => 670,
            Model::Ft891 => 650,
        }
    }

    /// The frequencies `FA` carries, Hz (p. 9 of both books).
    pub fn frequencies(self) -> RangeInclusive<u64> {
        match self {
            Model::Ft991a => 30_000..=470_000_000,
            Model::Ft891 => 30_000..=56_000_000,
        }
    }
}

/// Operating modes and their codes (`MD`, p. 11 of both books), by the FT-991A's names. The FT-891
/// has the same codes without A and E, and the BFO menu item of each mode sets its sideband: it
/// lists 1 and 2 as SSB, 3 and 7 as CW, 6 and 9 as RTTY, 8 and C as DATA.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    /// 1.
    Lsb,
    /// 2.
    Usb,
    /// 3, CW on the upper sideband.
    CwU,
    /// 4.
    Fm,
    /// 5.
    Am,
    /// 6.
    RttyLsb,
    /// 7, CW on the lower sideband.
    CwL,
    /// 8.
    DataLsb,
    /// 9.
    RttyUsb,
    /// A. Not on the FT-891.
    DataFm,
    /// B, narrow FM.
    FmN,
    /// C: audio from the computer on the upper sideband, the mode RR73 sets.
    DataUsb,
    /// D, narrow AM.
    AmN,
    /// E, digital voice. Not on the FT-891.
    C4fm,
}

impl Mode {
    /// Every mode, in code order.
    pub const ALL: [Mode; 14] = [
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
    ];

    /// The mode's code, 1 to 9 and A to E.
    pub fn code(self) -> char {
        match self {
            Mode::Lsb => '1',
            Mode::Usb => '2',
            Mode::CwU => '3',
            Mode::Fm => '4',
            Mode::Am => '5',
            Mode::RttyLsb => '6',
            Mode::CwL => '7',
            Mode::DataLsb => '8',
            Mode::RttyUsb => '9',
            Mode::DataFm => 'A',
            Mode::FmN => 'B',
            Mode::DataUsb => 'C',
            Mode::AmN => 'D',
            Mode::C4fm => 'E',
        }
    }

    /// The mode a code names, or `None` for any other character.
    pub fn from_code(code: char) -> Option<Mode> {
        Mode::ALL.into_iter().find(|m| m.code() == code)
    }

    /// True when `model` has the mode: the FT-891 lists no A and no E.
    pub fn on(self, model: Model) -> bool {
        model == Model::Ft991a || !matches!(self, Mode::DataFm | Mode::C4fm)
    }
}

/// Menu items RR73 reads with `EX` (pp. 7 to 9 of both books). The two radios number them apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MenuItem {
    /// TX TOT, the limit on a transmission: 0 off, 1 to 30 min.
    TimeOutTimer,
    /// DATA IN SELECT, where the data mode takes its transmit audio: 0 the MIC jack, 1 the rear.
    DataIn,
    /// DATA PORT SELECT, which rear input DATA IN SELECT means: 0 the RTTY/DATA jack, 1 the USB
    /// jack. The FT-991A's: the FT-891 has no USB audio. The CAT book prints 1 and 2 for this item,
    /// and 0 and 1 for AM PORT SELECT and SSB PORT SELECT (p. 8). A 2 is taken for the USB jack too.
    /// Unverified on a device.
    DataPort,
    /// DATA BFO, the sideband of the data mode: 0 USB, 1 LSB. The FT-891's.
    DataBfo,
    /// VOX SELECT, what VOX listens to: 0 the microphone, 1 the data input.
    VoxSelect,
    /// CLAR SELECT, what the clarifier moves: 0 the receiver, 1 the transmitter, 2 both.
    ClarSelect,
    /// DATA MODE, the data mode's operating scheme: 0 PSK, 1 OTHERS, which OTHER DISP and OTHER
    /// SHIFT belong to.
    DataScheme,
    /// OTHER DISP, the offset of the displayed frequency in the data mode, -3000 to 3000 Hz.
    OtherDisp,
    /// OTHER SHIFT, the carrier point in the data mode, -3000 to 3000 Hz.
    OtherShift,
    /// CAT TOT, the time-out of a CAT command: 0 10 ms, 1 100 ms, 2 1000 ms, 3 3000 ms.
    CatTot,
}

impl MenuItem {
    /// Every item.
    pub const ALL: [MenuItem; 10] = [
        MenuItem::TimeOutTimer,
        MenuItem::DataIn,
        MenuItem::DataPort,
        MenuItem::DataBfo,
        MenuItem::VoxSelect,
        MenuItem::ClarSelect,
        MenuItem::DataScheme,
        MenuItem::OtherDisp,
        MenuItem::OtherShift,
        MenuItem::CatTot,
    ];

    /// The item's number as `EX` writes it, 3 digits on the FT-991A and 4 on the FT-891, or `None`
    /// where the radio has no such item.
    pub fn number(self, model: Model) -> Option<&'static str> {
        match (self, model) {
            (MenuItem::TimeOutTimer, Model::Ft991a) => Some("036"),
            (MenuItem::TimeOutTimer, Model::Ft891) => Some("0514"),
            (MenuItem::DataIn, Model::Ft991a) => Some("070"),
            (MenuItem::DataIn, Model::Ft891) => Some("0809"),
            (MenuItem::DataPort, Model::Ft991a) => Some("072"),
            (MenuItem::DataPort, Model::Ft891) => None,
            (MenuItem::DataBfo, Model::Ft991a) => None,
            (MenuItem::DataBfo, Model::Ft891) => Some("0812"),
            (MenuItem::VoxSelect, Model::Ft991a) => Some("142"),
            (MenuItem::VoxSelect, Model::Ft891) => Some("1616"),
            (MenuItem::ClarSelect, Model::Ft991a) => Some("040"),
            (MenuItem::ClarSelect, Model::Ft891) => Some("0518"),
            (MenuItem::DataScheme, Model::Ft991a) => Some("062"),
            (MenuItem::DataScheme, Model::Ft891) => Some("0801"),
            (MenuItem::OtherDisp, Model::Ft991a) => Some("064"),
            (MenuItem::OtherDisp, Model::Ft891) => Some("0803"),
            (MenuItem::OtherShift, Model::Ft991a) => Some("065"),
            (MenuItem::OtherShift, Model::Ft891) => Some("0804"),
            (MenuItem::CatTot, Model::Ft991a) => Some("032"),
            (MenuItem::CatTot, Model::Ft891) => Some("0507"),
        }
    }
}

/// A request to the radio. JSON form: `{"type": "set_frequency", "hz": 14074000}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Request {
    /// Read the model's number: `ID;`.
    ReadId,
    /// Read VFO-A: `FA;`.
    ReadFrequency,
    /// Set VFO-A and read it back: `FA` with 9 digits, then `FA;`.
    SetFrequency {
        /// Frequency, Hz, within [`Model::frequencies`].
        hz: u64,
    },
    /// Read the mode: `MD0;`.
    ReadMode,
    /// Set the mode and read it back: `MD0` and the code, then `MD0;`.
    SetMode {
        /// Mode.
        mode: Mode,
    },
    /// Read transmit or receive: `TX;`.
    ReadTransmit,
    /// Transmit (`TX1;`) or receive (`TX0;`), then `TX;`.
    SetTransmit {
        /// True to transmit.
        on: bool,
    },
    /// Read general information: `IF;`. VFO-A, the clarifier, the mode, and VFO or memory.
    ReadInfo,
    /// Read split: `FT;` on the FT-991A, `ST;` on the FT-891.
    ReadSplit,
    /// Read the filter width: `SH0;`.
    ReadWidth,
    /// Set the filter width and read it back: `SH0`, on the FT-891 a 1 for WIDTH on, and the code.
    SetWidth {
        /// The table's code, 0 to [`WIDTH_CODES`]. The width in Hz also depends on the mode and
        /// on narrow, and so do the codes the radio has.
        code: u8,
    },
    /// Read narrow: `NA0;`.
    ReadNarrow,
    /// Set narrow and read it back: `NA00;` or `NA01;`, then `NA0;`.
    SetNarrow {
        /// True for NARROW on.
        on: bool,
    },
    /// Read VOX: `VX;`.
    ReadVox,
    /// Read a menu item: `EX` and its number.
    ReadSetting {
        /// The item.
        item: MenuItem,
    },
}

/// Why a request cannot be written.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum RequestError {
    /// The radio's `FA` does not carry the frequency.
    #[error("{0} Hz is outside the radio's range")]
    Frequency(u64),
    /// The radio has no such mode.
    #[error("the radio has no mode {0:?}")]
    Mode(Mode),
    /// The radio has no such menu item.
    #[error("the radio has no menu item {0:?}")]
    Item(MenuItem),
    /// The filter width table has no such code.
    #[error("the filter width has no code {0}")]
    Width(u8),
}

impl Request {
    /// The letters of the read whose answer answers this request: `ID`, `FA`, `MD`, `TX`, `IF`,
    /// `FT` or `ST`, `SH`, `NA`, `VX` or `EX`.
    pub fn answer_command(&self, model: Model) -> &'static str {
        match self {
            Request::ReadId => "ID",
            Request::ReadFrequency | Request::SetFrequency { .. } => "FA",
            Request::ReadMode | Request::SetMode { .. } => "MD",
            Request::ReadTransmit | Request::SetTransmit { .. } => "TX",
            Request::ReadInfo => "IF",
            Request::ReadSplit => split_command(model),
            Request::ReadWidth | Request::SetWidth { .. } => "SH",
            Request::ReadNarrow | Request::SetNarrow { .. } => "NA",
            Request::ReadVox => "VX",
            Request::ReadSetting { .. } => "EX",
        }
    }

    /// True for requests that change the radio: they carry a set and the read that checks it.
    pub fn is_set(&self) -> bool {
        matches!(
            self,
            Request::SetFrequency { .. }
                | Request::SetMode { .. }
                | Request::SetTransmit { .. }
                | Request::SetWidth { .. }
                | Request::SetNarrow { .. }
        )
    }

    /// The request as text for `model`.
    pub fn text(&self, model: Model) -> Result<String, RequestError> {
        Ok(match *self {
            Request::ReadId => "ID;".to_string(),
            Request::ReadFrequency => "FA;".to_string(),
            Request::SetFrequency { hz } => {
                if !model.frequencies().contains(&hz) {
                    return Err(RequestError::Frequency(hz));
                }
                format!("FA{hz:09};FA;")
            }
            Request::ReadMode => "MD0;".to_string(),
            Request::SetMode { mode } => {
                if !mode.on(model) {
                    return Err(RequestError::Mode(mode));
                }
                format!("MD0{};MD0;", mode.code())
            }
            Request::ReadTransmit => "TX;".to_string(),
            Request::SetTransmit { on: true } => "TX1;TX;".to_string(),
            Request::SetTransmit { on: false } => "TX0;TX;".to_string(),
            Request::ReadInfo => "IF;".to_string(),
            Request::ReadSplit => format!("{};", split_command(model)),
            Request::ReadWidth => "SH0;".to_string(),
            Request::SetWidth { code } => {
                if code > WIDTH_CODES {
                    return Err(RequestError::Width(code));
                }
                match model {
                    Model::Ft991a => format!("SH0{code:02};SH0;"),
                    Model::Ft891 => format!("SH01{code:02};SH0;"),
                }
            }
            Request::ReadNarrow => "NA0;".to_string(),
            Request::SetNarrow { on } => format!("NA0{};NA0;", u8::from(on)),
            Request::ReadVox => "VX;".to_string(),
            Request::ReadSetting { item } => match item.number(model) {
                Some(n) => format!("EX{n};"),
                None => return Err(RequestError::Item(item)),
            },
        })
    }

    /// The request's bytes on the wire.
    pub fn encode(&self, model: Model) -> Result<Vec<u8>, RequestError> {
        self.text(model).map(String::into_bytes)
    }

    /// True when `event` is the radio's answer to this request: the read of its command, `?;`, or
    /// a garbled answer of its command. Answers of other commands and noise answer nothing.
    pub fn answered_by(&self, event: &Event) -> bool {
        match (self, event) {
            (_, Event::Busy) => true,
            (Request::ReadId, Event::Id { .. }) => true,
            (Request::ReadFrequency | Request::SetFrequency { .. }, Event::Frequency { .. }) => true,
            (Request::ReadMode | Request::SetMode { .. }, Event::Mode { .. }) => true,
            (Request::ReadTransmit | Request::SetTransmit { .. }, Event::Transmit { .. }) => true,
            (Request::ReadInfo, Event::Info { .. }) => true,
            (Request::ReadSplit, Event::Split { .. }) => true,
            (Request::ReadWidth | Request::SetWidth { .. }, Event::Width { .. }) => true,
            (Request::ReadNarrow | Request::SetNarrow { .. }, Event::Narrow { .. }) => true,
            (Request::ReadVox, Event::Vox { .. }) => true,
            (Request::ReadSetting { item }, Event::Setting { item: got, .. }) => item == got,
            (r, Event::Malformed { command, .. }) => {
                Model::ALL.iter().any(|&m| r.answer_command(m) == command)
            }
            _ => false,
        }
    }

    /// True when `event` answers this request and says the radio did what it asked: the read's
    /// data for a read, and for a set a read-back equal to what was set. A frequency counts as
    /// taken when it reads back less than 10 Hz away: the dials move in steps of 5 or 10 Hz (991A
    /// OM p. 23, 891 OM p. 17), and the books do not say what the radio does with the digits
    /// below. `?;` and a garbled answer accept nothing.
    pub fn accepted_by(&self, event: &Event) -> bool {
        if !self.answered_by(event) {
            return false;
        }
        match (self, event) {
            (_, Event::Busy | Event::Malformed { .. }) => false,
            (Request::SetFrequency { hz }, Event::Frequency { hz: got, .. }) => got.abs_diff(*hz) < 10,
            (Request::SetMode { mode }, Event::Mode { mode: got, .. }) => got == mode,
            (Request::SetTransmit { on }, Event::Transmit { on: got }) => got == on,
            (Request::SetWidth { code }, Event::Width { code: got, on }) => *on && got == code,
            (Request::SetNarrow { on }, Event::Narrow { on: got }) => got == on,
            _ => true,
        }
    }
}

/// The command that reads split: `FT` on the FT-991A (p. 9), `ST` on the FT-891 (p. 17).
fn split_command(model: Model) -> &'static str {
    match model {
        Model::Ft991a => "FT",
        Model::Ft891 => "ST",
    }
}

/// Split as the app reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Split {
    /// The radio transmits on VFO-A.
    Off,
    /// The radio transmits on VFO-B.
    On,
}

/// Why an answer from the radio did not parse.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Fault {
    /// The data has the wrong number of characters for the command.
    Length,
    /// A character that should be a digit is not.
    Digits,
    /// A digit or code the book does not list for the command.
    Code,
}

/// What an answer from the radio says. JSON form: `{"type": "frequency", "hz": 14074000,
/// "transceive": false}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    /// The model's number: `ID` and 4 digits, 670 for the FT-991A and 650 for the FT-891. Makers
    /// with a similar language answer 3 digits, which reads as [`Event::Malformed`].
    Id {
        /// Number.
        id: u16,
    },
    /// VFO-A, Hz: `FA`. With auto information on the radio sends the same answer by itself, so an
    /// `FA` cannot be told from an answer: `transceive` is always false.
    Frequency {
        /// Frequency, Hz.
        hz: u64,
        /// Always false.
        transceive: bool,
    },
    /// The mode: `MD0`. Always `transceive: false`, as for [`Event::Frequency`].
    Mode {
        /// Mode.
        mode: Mode,
        /// Always false.
        transceive: bool,
    },
    /// Transmit or receive: `TX`. Both `TX1`, transmitting by CAT, and `TX2`, transmitting by the
    /// radio's own PTT or VOX, are on: only `TX0` says the radio receives.
    Transmit {
        /// True while transmitting.
        on: bool,
    },
    /// General information: `IF`.
    Info {
        /// VFO-A, Hz.
        hz: u64,
        /// The mode, when its code is one p. 11 lists.
        mode: Option<Mode>,
        /// The RX clarifier on. On the FT-891 the clarifier on, whatever CLAR SELECT makes it move.
        rit: bool,
        /// The TX clarifier on. Always false on the FT-891.
        xit: bool,
        /// The clarifier's offset, Hz, -9999 to 9999.
        offset_hz: i32,
        /// The radio is on a memory channel, not on the VFO.
        memory: bool,
    },
    /// Split: `FT` or `ST`.
    Split {
        /// Off or on.
        split: Split,
    },
    /// The filter width: `SH0`, as the code in the book's table. The width in Hz also depends on
    /// the mode and on narrow.
    Width {
        /// The code, 0 to [`WIDTH_CODES`].
        code: u8,
        /// WIDTH on. The FT-891 turns it off for the mode's default width; the FT-991A has no
        /// such digit and reads on.
        on: bool,
    },
    /// Narrow: `NA0`.
    Narrow {
        /// True with NARROW on.
        on: bool,
    },
    /// VOX: `VX`.
    Vox {
        /// True with VOX on.
        on: bool,
    },
    /// A menu item's value: `EX`.
    Setting {
        /// The item.
        item: MenuItem,
        /// Its value, as the book codes it.
        value: i32,
    },
    /// `?;`: the radio refused a command.
    Busy,
    /// A well-formed answer of a command RR73 does not use, or of a menu item it does not read.
    Unknown {
        /// Its letters.
        command: String,
    },
    /// An answer of a command RR73 uses whose data does not parse.
    Malformed {
        /// Its letters.
        command: String,
        /// What is wrong.
        fault: Fault,
    },
    /// Bytes that were not part of an answer: control characters, bytes above 7E, text that does
    /// not start with a letter, or more than [`MAX_ANSWER`] bytes without a semicolon. A port at
    /// another baud rate than the radio's sends these.
    Noise {
        /// Bytes dropped.
        bytes: usize,
    },
}

/// `len` digits and nothing else.
fn digits(data: &str, len: usize) -> Result<u64, Fault> {
    if data.len() != len {
        return Err(Fault::Length);
    }
    if !data.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Fault::Digits);
    }
    data.parse().map_err(|_| Fault::Digits)
}

/// One digit from 0 to `max`.
fn digit(data: &str, max: u8) -> Result<u8, Fault> {
    let v = digits(data, 1)? as u8;
    if v > max { Err(Fault::Code) } else { Ok(v) }
}

/// The data after the fixed `0` that `MD`, `SH` and `NA` carry first.
fn after_zero(data: &str) -> Result<&str, Fault> {
    match data.strip_prefix('0') {
        Some(rest) => Ok(rest),
        None if data.is_empty() => Err(Fault::Length),
        None => Err(Fault::Code),
    }
}

/// One character, a mode's code.
fn mode(data: &str) -> Result<Mode, Fault> {
    let mut c = data.chars();
    match (c.next(), c.next()) {
        (Some(code), None) => Mode::from_code(code).ok_or(Fault::Code),
        _ => Err(Fault::Length),
    }
}

/// `IF` (p. 10 of both books): 3 characters of memory channel, which the FT-891 may give in letters,
/// 9 digits of VFO-A, the clarifier's sign and 4 digits, 2 clarifier flags, the mode, VFO or memory,
/// CTCSS, `00` and the repeater shift.
fn info(data: &str) -> Result<Event, Fault> {
    let b = data.as_bytes();
    if b.len() != 25 || !data.is_ascii() {
        return Err(Fault::Length);
    }
    let hz = digits(&data[3..12], 9)?;
    let sign = match b[12] {
        b'+' => 1,
        b'-' => -1,
        _ => return Err(Fault::Code),
    };
    let offset = digits(&data[13..17], 4)? as i32;
    let flag = |i: usize| match b[i] {
        b'0' => Ok(false),
        b'1' => Ok(true),
        _ => Err(Fault::Code),
    };
    Ok(Event::Info {
        hz,
        mode: Mode::from_code(char::from(b[19])),
        rit: flag(17)?,
        xit: flag(18)?,
        offset_hz: sign * offset,
        memory: b[20] != b'0',
    })
}

/// `SH0` (991A CAT p. 16; 891 CAT pp. 16, 17): the table's code, after an on or off digit on the
/// FT-891.
fn width(data: &str, model: Model) -> Result<Event, Fault> {
    let rest = after_zero(data)?;
    let (on, code) = match model {
        Model::Ft991a => (true, rest),
        Model::Ft891 => {
            let (flag, code) = rest.split_at_checked(1).ok_or(Fault::Length)?;
            (digit(flag, 1)? == 1, code)
        }
    };
    let code = digits(code, 2)? as u8;
    if code > WIDTH_CODES {
        return Err(Fault::Code);
    }
    Ok(Event::Width { code, on })
}

/// `EX` (pp. 7 to 9 of both books): the item's number, then its value, signed for some items.
fn setting(data: &str, model: Model) -> Result<Event, Fault> {
    let known = MenuItem::ALL.into_iter().find_map(|item| {
        let value = data.strip_prefix(item.number(model)?)?;
        Some((item, value))
    });
    let Some((item, value)) = known else {
        return Ok(Event::Unknown {
            command: "EX".to_string(),
        });
    };
    if value.is_empty() || value.len() > 5 {
        return Err(Fault::Length);
    }
    let value = value.parse().map_err(|_| Fault::Digits)?;
    Ok(Event::Setting { item, value })
}

/// Parses one answer, the text before its semicolon, from a radio of `model`.
pub fn parse_answer(text: &str, model: Model) -> Event {
    if text == "?" {
        return Event::Busy;
    }
    let Some((command, data)) = text.split_at_checked(2) else {
        return Event::Unknown {
            command: text.to_string(),
        };
    };
    let result = match command {
        "ID" => digits(data, 4).map(|id| Event::Id { id: id as u16 }),
        "FA" => digits(data, 9).map(|hz| Event::Frequency {
            hz,
            transceive: false,
        }),
        "MD" => after_zero(data).and_then(mode).map(|mode| Event::Mode {
            mode,
            transceive: false,
        }),
        "TX" => digit(data, 2).map(|v| Event::Transmit { on: v != 0 }),
        "IF" => info(data),
        "FT" if model == Model::Ft991a => digit(data, 1).map(|v| Event::Split { split: split(v) }),
        "ST" if model == Model::Ft891 => digit(data, 2).map(|v| Event::Split { split: split(v) }),
        "SH" => width(data, model),
        "NA" => after_zero(data)
            .and_then(|d| digit(d, 1))
            .map(|v| Event::Narrow { on: v == 1 }),
        "VX" => digit(data, 1).map(|v| Event::Vox { on: v == 1 }),
        "EX" => setting(data, model),
        _ => Ok(Event::Unknown {
            command: command.to_string(),
        }),
    };
    result.unwrap_or_else(|fault| Event::Malformed {
        command: command.to_string(),
        fault,
    })
}

fn split(v: u8) -> Split {
    if v == 0 { Split::Off } else { Split::On }
}

/// Streaming reader of the radio's answers. Push the bytes of a port in any chunks; the same
/// bytes give the same events whatever the chunk boundaries.
#[derive(Debug, Clone)]
pub struct Parser {
    model: Model,
    answer: Vec<u8>,
}

impl Parser {
    /// A parser for a radio of `model` with nothing held.
    pub fn new(model: Model) -> Self {
        Self {
            model,
            answer: Vec::new(),
        }
    }

    /// Forgets an answer in progress, as after reopening the port.
    pub fn reset(&mut self) {
        self.answer.clear();
    }

    /// Reads bytes and returns the events they complete, oldest first. Never panics.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Event> {
        let mut out = Vec::new();
        let mut noise = 0usize;
        for &b in bytes {
            if b == TERMINATOR && !self.answer.is_empty() {
                let text = String::from_utf8_lossy(&self.answer).into_owned();
                self.answer.clear();
                flush_noise(&mut noise, &mut out);
                out.push(parse_answer(&text, self.model));
                continue;
            }
            let starts = b.is_ascii_uppercase() || b == b'?';
            // A stray semicolon, a control character or a byte above 7E, or text that starts with
            // no letter: noise, with whatever answer it falls in.
            if b == TERMINATOR || !(0x20..=0x7E).contains(&b) || (self.answer.is_empty() && !starts) {
                noise += self.answer.len() + 1;
                self.answer.clear();
                continue;
            }
            if self.answer.len() >= MAX_ANSWER {
                noise += self.answer.len();
                self.answer.clear();
                if !starts {
                    noise += 1;
                    continue;
                }
            }
            self.answer.push(b);
        }
        flush_noise(&mut noise, &mut out);
        out
    }
}

fn flush_noise(noise: &mut usize, out: &mut Vec<Event>) {
    if *noise > 0 {
        out.push(Event::Noise { bytes: *noise });
        *noise = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn events(text: &str, model: Model) -> Vec<Event> {
        Parser::new(model).push(text.as_bytes())
    }

    fn malformed(command: &str, fault: Fault) -> Event {
        Event::Malformed {
            command: command.to_string(),
            fault,
        }
    }

    #[test]
    fn mode_codes_match_page_11() {
        let codes: String = Mode::ALL.iter().map(|m| m.code()).collect();
        assert_eq!(codes, "123456789ABCDE");
        assert_eq!(Mode::from_code('0'), None);
        assert_eq!(Mode::from_code('F'), None);
        let on_891: String = Mode::ALL
            .iter()
            .filter(|m| m.on(Model::Ft891))
            .map(|m| m.code())
            .collect();
        assert_eq!(on_891, "123456789BCD");
    }

    #[test]
    fn a_request_the_radio_cannot_take_is_not_written() {
        let far = Request::SetFrequency { hz: 144_174_000 };
        assert_eq!(far.text(Model::Ft991a), Ok("FA144174000;FA;".to_string()));
        assert_eq!(far.text(Model::Ft891), Err(RequestError::Frequency(144_174_000)));
        assert_eq!(
            Request::SetFrequency { hz: 29_999 }.text(Model::Ft991a),
            Err(RequestError::Frequency(29_999))
        );
        assert_eq!(
            Request::SetMode { mode: Mode::C4fm }.text(Model::Ft891),
            Err(RequestError::Mode(Mode::C4fm))
        );
        assert_eq!(
            Request::SetWidth { code: 22 }.text(Model::Ft991a),
            Err(RequestError::Width(22))
        );
        let port = Request::ReadSetting {
            item: MenuItem::DataPort,
        };
        assert_eq!(port.text(Model::Ft991a), Ok("EX072;".to_string()));
        assert_eq!(
            port.text(Model::Ft891),
            Err(RequestError::Item(MenuItem::DataPort))
        );
    }

    #[test]
    fn answers_and_their_faults() {
        let a = Model::Ft991a;
        assert_eq!(events("FA01407400;", a), [malformed("FA", Fault::Length)]);
        assert_eq!(events("FA01407400X;", a), [malformed("FA", Fault::Digits)]);
        // Another maker's radio answers 3 digits: no Yaesu.
        assert_eq!(events("ID017;", a), [malformed("ID", Fault::Length)]);
        assert_eq!(events("MD0;", a), [malformed("MD", Fault::Length)]);
        assert_eq!(events("MD2;", a), [malformed("MD", Fault::Code)]);
        assert_eq!(events("MD0F;", a), [malformed("MD", Fault::Code)]);
        assert_eq!(events("TX3;", a), [malformed("TX", Fault::Code)]);
        assert_eq!(events("TX;", a), [malformed("TX", Fault::Length)]);
        assert_eq!(events("SH022;", a), [malformed("SH", Fault::Code)]);
        assert_eq!(events("NA02;", a), [malformed("NA", Fault::Code)]);
        assert_eq!(events("EX072;", a), [malformed("EX", Fault::Length)]);
        assert_eq!(events("EX072X;", a), [malformed("EX", Fault::Digits)]);
        assert_eq!(events("IF00014250000;", a), [malformed("IF", Fault::Length)]);
        assert_eq!(events("?;", a), [Event::Busy]);
        // Commands and items RR73 does not read, and the other radio's split command.
        for text in ["FB007074000;", "EX0010300;", "ST0;", "A;"] {
            assert!(matches!(events(text, a)[..], [Event::Unknown { .. }]), "{text}");
        }
        assert!(matches!(
            events("FT0;", Model::Ft891)[..],
            [Event::Unknown { .. }]
        ));
    }

    #[test]
    fn the_filter_width_reads_the_on_digit_on_the_ft891_only() {
        assert_eq!(
            events("SH017;", Model::Ft991a),
            [Event::Width { code: 17, on: true }]
        );
        assert_eq!(
            events("SH0117;", Model::Ft891),
            [Event::Width { code: 17, on: true }]
        );
        assert_eq!(
            events("SH0000;", Model::Ft891),
            [Event::Width { code: 0, on: false }]
        );
        assert_eq!(events("SH017;", Model::Ft891), [malformed("SH", Fault::Length)]);
        assert_eq!(events("SH0;", Model::Ft891), [malformed("SH", Fault::Length)]);
    }

    #[test]
    fn noise_is_counted_and_answers_resume_after_it() {
        let a = Model::Ft991a;
        assert_eq!(
            events("\u{1}\u{2}TX1;", a),
            [Event::Noise { bytes: 2 }, Event::Transmit { on: true }]
        );
        assert_eq!(
            Parser::new(a).push(b"FA01\xC3\x81TX0;"),
            [Event::Noise { bytes: 6 }, Event::Transmit { on: false }]
        );
        assert_eq!(
            events(";12TX0;", a),
            [Event::Noise { bytes: 3 }, Event::Transmit { on: false }]
        );
        let long = "A".repeat(MAX_ANSWER + 3);
        assert_eq!(events(&long, a), [Event::Noise { bytes: MAX_ANSWER }]);
    }

    #[test]
    fn sets_are_accepted_only_by_a_matching_read_back() {
        let fa = |hz| Event::Frequency {
            hz,
            transceive: false,
        };
        let set = Request::SetFrequency { hz: 14_074_005 };
        // Rounded down or up to the dial's step.
        assert!(set.accepted_by(&fa(14_074_000)) && set.accepted_by(&fa(14_074_010)));
        for hz in [14_073_995, 14_074_015, 7_074_000] {
            assert!(set.answered_by(&fa(hz)) && !set.accepted_by(&fa(hz)));
        }
        assert!(set.answered_by(&Event::Busy) && !set.accepted_by(&Event::Busy));
        let off = Request::SetTransmit { on: false };
        // The radio's own PTT, TX2, is still a transmission.
        let own = &events("TX2;", Model::Ft991a)[0];
        assert!(off.answered_by(own) && !off.accepted_by(own));
        assert!(off.accepted_by(&Event::Transmit { on: false }));
        // A width set is taken with WIDTH on: off, the FT-891 uses the mode's default width.
        let wide = Request::SetWidth { code: 17 };
        assert!(wide.accepted_by(&Event::Width { code: 17, on: true }));
        for (code, on) in [(17, false), (16, true)] {
            let e = Event::Width { code, on };
            assert!(wide.answered_by(&e) && !wide.accepted_by(&e));
        }
        let garbled = malformed("TX", Fault::Code);
        assert!(off.answered_by(&garbled) && !off.accepted_by(&garbled));
        assert!(!Request::ReadMode.answered_by(&garbled));
        // One menu item's answer is not another's.
        let port = Event::Setting {
            item: MenuItem::DataPort,
            value: 1,
        };
        let ask = |item| Request::ReadSetting { item };
        assert!(ask(MenuItem::DataPort).accepted_by(&port));
        assert!(!ask(MenuItem::DataIn).answered_by(&port));
        // The split command differs by model, and a garbled answer of either is this read's.
        assert!(Request::ReadSplit.answered_by(&malformed("FT", Fault::Code)));
        assert!(Request::ReadSplit.answered_by(&malformed("ST", Fault::Code)));
    }

    #[test]
    fn requests_and_events_have_a_json_form() {
        let r: Request = serde_json::from_str(r#"{"type":"set_mode","mode":"data-usb"}"#).expect("json");
        assert_eq!(r, Request::SetMode { mode: Mode::DataUsb });
        let r: Request = serde_json::from_str(r#"{"type":"read_setting","item":"data_port"}"#).expect("json");
        assert_eq!(
            r,
            Request::ReadSetting {
                item: MenuItem::DataPort
            }
        );
        let model: Model = serde_json::from_str(r#""ft991a""#).expect("json");
        assert_eq!(model, Model::Ft991a);
        let json = |text: &str| serde_json::to_string(&events(text, Model::Ft991a)[0]).expect("json");
        assert_eq!(json("ID0670;"), r#"{"type":"id","id":670}"#);
        assert_eq!(
            json("MD0C;"),
            r#"{"type":"mode","mode":"data-usb","transceive":false}"#
        );
        assert_eq!(json("FT1;"), r#"{"type":"split","split":"on"}"#);
        assert_eq!(
            json("EX0721;"),
            r#"{"type":"setting","item":"data_port","value":1}"#
        );
        assert_eq!(
            json("EX065-1500;"),
            r#"{"type":"setting","item":"other_shift","value":-1500}"#
        );
    }
}
