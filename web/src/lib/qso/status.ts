/**
 * Every notice the status line above Operate's buttons shows. Each one states the event or the
 * new value in a few words, with no full stop: "Tx set to 908 Hz", "No reply from VK2LAW". No
 * reasons or instructions unless the operator has to act. The copy lint holds every string in
 * this file to 6 words of copy and no closing full stop (tools/lint-copy, status rule).
 */

import { Device } from '../app/platform';

export const STATUS = {
  noReply: (call: string) => `No reply from ${call}`,
  noReplyNotLogged: (call: string) => `No reply from ${call} · not logged`,
  endedEarly: (call: string) => `${call} ended early · not logged`,
  answered: (call: string, other: string) => `${call} answered ${other}`,
  stillWorking: (call: string, other: string) => `${call} is still working ${other}`,
  noCall: 'No callsign to call',
  setUp: 'Set callsign and grid in Settings',
  audioOff: 'Audio off',
  audioStopped: 'Audio stopped · Tx off',
  watchdog: (min: number) => `Watchdog stopped Tx after ${min} min`,
  watchdogLast: 'Watchdog ends Tx after this QSO',
  encode: 'Message cannot be encoded',
  /** Contest exchange lacks a part the format of the QSO needs: Tx2 and Tx3 do not go out. */
  exchangeClass: 'Exchange needs a class',
  exchangeSection: 'Exchange needs a section',
  exchangeClassSection: 'Exchange needs class and section',
  exchangeState: 'Exchange needs a state or serial',
  exchangeGrid: 'Exchange needs a 6-character grid',
  serialRange: 'Serial number out of range',
  txSet: (hz: number) => `Tx set to ${hz} Hz`,
  noClear: 'Not enough audio yet',
  decodesCleared: 'Decodes cleared',
  practice: (scenario: string) => `Practice · ${scenario}`,
  /** The clock warning came on: "Phone clock 1.2 s slow", "Computer clock 1.2 s slow" off iOS and Android. */
  clock: (off: string) => `${Device} clock ${off}`,
  webSdrBusy: 'Web SDR busy',
  webSdrRefused: 'Web SDR refused the connection',
  webSdrClosed: 'Web SDR closed',
  relayUnreachable: 'Relay unreachable',
  relayRefused: 'Relay refused the request',
  foxUnknown: 'Fox callsign not in this message',
  /** LQ8: a multi-station message whose sender's hash RR73 cannot name. */
  senderUnknown: 'Sender callsign not known yet',
  houndCalling: (call: string) => `Calling the Fox · ${call}`,
  houndReport: (db: string, call: string) => `Report received · ${db} dB from ${call}`,
  houndLogged: (call: string) => `Logged · ${call}`,
  beaconStopped: (after: string) => `Beacon stopped after ${after}`,
  beaconOff: 'Audio stopped · Beacon off',
  beaconSort: (by: string) => `Spots sorted by ${by}`,
  beaconStopAfter: (after: string) => `Stop beacon after ${after}`,
  wsprPower: (dbm: number) => `Power set to ${dbm} dBm`,
  beaconPct: (pct: number) => `Tx in ${pct}% of slots`,
  noWsprCall: 'Callsign cannot be sent in WSPR',
  spotsCleared: 'Spots cleared',
  noMyCall: 'Set callsign in Settings',
  /** A macro needs the station's name, QTH or grid: "Set name and QTH in Settings". */
  noMine: (fields: string) => `Set ${fields} in Settings`,
  callSet: (call: string) => `Call set to ${call}`,
  tuned: (hz: number) => `Tuned to ${hz} Hz`,
  shiftFound: (hz: number) => `Shift ${hz} Hz found`,
  notSent: (chars: string) => `Not sent: ${chars}`,
  idleOff: (after: string) => `Tx off after ${after} idle`,
  speedShift: (baud: number, shift: number) => `Speed ${baud} baud, shift ${shift} Hz`,
  squelch: (db: string) => `Squelch ${db}`,
  reverse: (on: boolean) => (on ? 'Reverse on' : 'Reverse off'),
  afc: (on: boolean) => (on ? 'AFC on' : 'AFC off'),
  macroSet: (set: string) => `${set} macros`,
  textCleared: 'Text cleared',
  /** Rig control (docs/design/cat.md): PTT and the radio's state. */
  pttRefused: 'Radio refused PTT',
  pttNoReply: 'Radio did not answer PTT',
  radioDown: 'Radio not connected',
  radioLost: 'Radio disconnected · Tx off',
  /** While keyed: the radio stopped answering, or said receive (its own Time-Out Timer, its PTT). */
  radioSilent: 'No reply from radio · Tx off',
  radioReceive: 'Radio stopped transmitting · Tx off',
  /** PTT off went unanswered: the radio may still transmit, and the operator has to unkey it. */
  pttUnconfirmed: 'PTT off not confirmed · unkey radio',
  /** PTT was taken back (Halt, a fault) before a transmission's audio started. */
  pttTaken: 'PTT released · Tx stopped',
  /** The radio refused or did not answer the Tx dial set before PTT on (the passband shift): nothing transmits. */
  txDialFailed: 'Radio did not set Tx dial',
  /** The radio did not take the receive dial back after a shifted transmission: RR73 shows the dial it reads. */
  rxDialFailed: 'Rx dial not restored · Tx off',
  /** The radio's dial is on another band than RR73's: "Radio on 40m". */
  radioBand: (band: string) => `Radio on ${band}`,
  radioOutside: 'Radio outside the bands',
  /** The KX2 or a Yaesu keyed outside its data mode: the transmission goes out in that mode. "Radio in USB · set DATA A". */
  radioMode: (mode: string, dataMode: string) => `Radio in ${mode} · set ${dataMode}`,
  /** The IC-705's USB SEND keys on a line of the port: RR73 refuses to transmit until it is OFF. */
  usbSend: 'Set USB SEND to OFF',
  usbSendUnread: 'USB SEND not read yet',
  /**
   * Keying by CAT, a transmission goes only to the output chosen in Settings › Radio and audio:
   * none is chosen (System default), it is not connected, the browser refused it, or the output is
   * still moving to it.
   */
  txOutputDefault: 'No Tx output chosen',
  txOutputMissing: 'Tx output not connected',
  txOutputRefused: 'Browser refused the Tx output',
  txOutputSwitching: 'Tx output switching',
} as const;

/** Why a call paused on its last message, after the message in the status line: "Tx1 · VK2LAW 9V1NE OJ11 · no reply". */
export const PAUSED = {
  noReply: 'no reply',
  answered: (other: string) => `answered ${other}`,
  working: (other: string) => `working ${other}`,
} as const;
