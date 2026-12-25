/**
 * What Settings holds, for the search at the top of it: each screen with its rows as they are
 * titled there, and other words an operator may type for them, which never show. A row added to a
 * screen goes here too: settings-index.test.ts compares this list with the screens' sources.
 */
import { CATEGORIES, PRESETS } from '../decode/highlight';
import { advice } from './advice';
import { Device } from './platform';

/** What a row needs to exist here at all. Rows that only wait for another switch need nothing: a result opens the screen with that switch. */
export type Need = 'rig' | 'desktop' | 'output' | 'monitor' | 'activations' | 'ft8' | 'notify' | 'map';

export interface SettingsRow {
  title: string;
  words?: string;
  needs?: Need;
}

export interface SettingsScreen {
  /** After #/settings. `station`, `features`, `appearance` and `about` are parts of the one list on a phone. */
  path: string[];
  title: string;
  words?: string;
  needs?: Need;
  rows: SettingsRow[];
}

export const SETTINGS_SCREENS: readonly SettingsScreen[] = [
  { path: ['guide'], title: 'Guide', words: 'help manual instructions documentation how to', rows: [] },
  {
    path: ['station'],
    title: 'Station',
    words: 'operator identity',
    rows: [
      { title: 'Callsign', words: 'call sign my station' },
      { title: 'Grid', words: 'locator maidenhead square location position gps' },
      { title: 'Name', words: 'operator macro' },
      { title: 'QTH', words: 'location town city macro' },
    ],
  },
  {
    path: ['ft8'],
    title: 'FT8 and FT4',
    words: 'LQ8 sequencer auto sequence',
    rows: [
      { title: 'Confirm with', words: 'RR73 RRR roger', needs: 'ft8' },
      { title: 'Work dupes', words: 'duplicate worked before again twice' },
      { title: 'Tail-end', words: 'tailend call a station that ends a QSO' },
      { title: 'Hunt calls', words: 'retries attempts tries how many times give up' },
      { title: 'Watchdog', words: 'timeout time limit stop transmitting' },
      { title: 'Stop Tx after', words: 'watchdog minutes timeout time limit' },
      { title: 'Responses refresh watchdog', words: 'reset restart timeout' },
      { title: 'Hold Tx frequency', words: 'lock keep fixed split offset' },
      { title: 'Notify when a station calls', words: 'notification alert hidden background tab', needs: 'notify' },
      { title: 'Exchange', words: 'contest field day roundup section state class', needs: 'ft8' },
      { title: 'Next serial number', words: 'contest exchange', needs: 'ft8' },
      { title: 'Depth', words: 'decoder decoding deep fast speed sensitivity battery' },
      { title: 'A priori decoding', words: 'AP decoder weak signals', needs: 'ft8' },
    ],
  },
  {
    path: ['wspr'],
    title: 'WSPR',
    words: 'beacon whisper propagation',
    rows: [
      { title: 'Tx percentage', words: 'duty cycle how often transmit' },
      { title: 'Reported power', words: 'watts dBm mW' },
      { title: 'Tx frequency', words: 'offset audio Hz' },
      { title: 'Stop beacon after', words: 'timer hours watchdog time limit' },
      { title: 'Message', words: 'callsign grid power sent' },
      { title: 'Sort spots by', words: 'order newest strongest farthest distance SNR' },
      { title: 'Upload spots to WSPRnet', words: 'report share send' },
    ],
  },
  {
    path: ['rtty'],
    title: 'RTTY',
    words: 'radioteletype AFSK FSK keyboard',
    rows: [
      { title: 'Speed', words: 'baud 45 45.45 50 75' },
      { title: 'Shift', words: 'Hz 170 850 mark space' },
      { title: 'Reverse', words: 'polarity inverted mark space sideband LSB USB' },
      { title: 'Unshift on space', words: 'USOS letters figures' },
      { title: 'Figures', words: 'ITA2 US characters punctuation bell' },
      { title: 'AFC', words: 'automatic frequency control follow drift tuning' },
      { title: 'Squelch', words: 'noise threshold garbage' },
      { title: 'Stop bits', words: '1 1.5 2' },
      { title: 'Preamble', words: 'lead in delay before text' },
      { title: 'Idle', words: 'diddle mark' },
      { title: 'Tail', words: 'after text end delay' },
      { title: 'Start each Tx with a new line', words: 'carriage return line feed CR LF' },
      { title: 'Stop idle Tx after', words: 'timeout time limit' },
      { title: 'Watchdog', words: 'timeout time limit stop transmitting' },
      { title: 'Repeat CQ gap', words: 'pause wait between CQs' },
      { title: 'Contest', words: 'contest ID Cabrillo ADIF' },
      { title: 'Next serial', words: 'number contest' },
      { title: 'Serial digits', words: 'leading zeros 001 contest' },
      { title: 'Exchange', words: 'contest 599 report' },
    ],
  },
  {
    path: ['macros'],
    title: 'Macros',
    words: 'F1 F2 function keys buttons text messages RTTY',
    rows: [
      { title: 'Return to Rx', words: 'macro after sending receive' },
      { title: 'Log QSO when sent', words: 'macro automatic' },
      { title: 'Add macro', words: 'new button' },
      { title: 'Restore defaults', words: 'reset macros' },
    ],
  },
  {
    path: ['radio'],
    title: 'Radio and audio',
    words: 'sound card USB interface',
    rows: [
      { title: 'Input', words: 'microphone mic sound card device receive USB' },
      { title: 'Input in use', words: 'microphone mic device' },
      { title: 'Level', words: 'receive gain volume meter dB' },
      { title: 'Waterfall contrast', words: 'brightness gain' },
      { title: 'Sample rate', words: '48 kHz 44.1' },
      { title: 'Channels', words: 'mono stereo left right' },
      { title: 'Voice processing', words: 'echo cancellation noise suppression automatic gain' },
      { title: 'Screen', words: 'keep awake wake lock sleep auto-lock dim' },
      { title: 'Output', words: 'speaker sound card device transmit USB', needs: 'output' },
      { title: 'Monitor', words: 'listen hear speaker headphones', needs: 'monitor' },
      { title: 'Monitor level', words: 'volume speaker headphones', needs: 'monitor' },
      { title: 'Output level', words: 'Tx volume drive power ALC' },
      { title: 'Start chime', words: 'VOX tone sound beep' },
      { title: 'Tune for 10 s', words: 'carrier antenna tuner ATU SWR' },
      ...advice.checklist.map((c) => ({ title: c.title, words: 'before you transmit checklist' })),
      { title: 'Keying check', words: 'VOX PTT before you transmit' },
      { title: 'Decoder', words: 'version engine' },
      { title: 'Decode time', words: 'speed slow ms' },
      { title: 'Slots not decoded', words: 'missed skipped' },
      { title: `${Device} clock`, words: 'time sync UTC offset wrong' },
      { title: 'Correct with time server', words: 'NTP SNTP clock sync internet', needs: 'desktop' },
      { title: 'Time server', words: 'NTP SNTP pool address clock', needs: 'desktop' },
      { title: 'Correct Tx timing', words: 'clock offset DT late early' },
      { title: 'Median DT', words: 'clock offset time' },
      { title: 'Input offset', words: 'latency delay DT' },
      { title: 'Your Tx, heard back', words: 'own signal DT late' },
      { title: 'Clock source', words: 'UTC time' },
      { title: 'Clock drift', words: 'ppm time' },
      { title: 'Capture lag', words: 'latency delay' },
      { title: 'Audio gaps', words: 'dropouts missing samples' },
      { title: 'Resumes', words: 'interruptions restarts' },
      { title: 'Copy timing report', words: 'diagnostics debug' },
    ],
  },
  {
    path: ['rig'],
    title: 'Rig control',
    words: 'CAT radio serial USB IC-705 IC705 Icom KX2 Elecraft Digirig FT-991A FT991A FT-891 FT891 Yaesu',
    needs: 'rig',
    rows: [
      { title: 'Connection', words: 'KX2 cable Digirig' },
      { title: 'Baud rate', words: 'serial speed CI-V CIV RS232 CAT RATE' },
      { title: 'Status', words: 'connected' },
      { title: 'Dial', words: 'VFO frequency' },
      { title: 'Connect radio', words: 'USB serial port COM' },
      { title: 'Disconnect radio' },
      { title: 'Reconnect radio' },
      { title: 'Copy connection log', words: 'diagnostics debug report' },
      { title: 'Key the radio with CAT', words: 'PTT transmit VOX' },
      { title: 'Test keying', words: 'PTT transmit' },
      { title: 'Keep Tx audio centred', words: 'centered split shift dial 1500 harmonics' },
    ],
  },
  {
    path: ['sdr'],
    title: 'Web SDR',
    words: 'WebSDR KiwiSDR remote receiver internet online',
    rows: [
      { title: 'Receive from a web SDR', words: 'KiwiSDR remote listen' },
      { title: 'Receivers', words: 'web SDR list choose' },
    ],
  },
  {
    path: ['pskreporter'],
    title: 'PSK Reporter',
    words: 'spots propagation map',
    rows: [
      { title: 'Report to PSK Reporter', words: 'upload share send spots' },
      { title: 'Antenna', words: 'aerial' },
      { title: 'Show who heard you', words: 'reception reports where am I heard' },
    ],
  },
  {
    path: ['relay'],
    title: 'Relay',
    words: 'QSP server proxy',
    rows: [
      { title: 'Add relay', words: 'address URL host QSP' },
      { title: 'Access key', words: 'password token' },
      { title: 'Test relay', words: 'check connection' },
      { title: 'Remove relay', words: 'delete' },
    ],
  },
  {
    path: ['logging'],
    title: 'Logging',
    words: 'log upload export ADIF destinations',
    rows: [
      { title: 'POTA', words: 'file parks activation ADIF', needs: 'activations' },
      { title: 'SOTA', words: 'file summits activation CSV', needs: 'activations' },
      { title: 'WWFF', words: 'file parks activation ADIF', needs: 'activations' },
      { title: 'ADIF file', words: 'adi activation', needs: 'activations' },
      { title: 'Send automatically', words: 'upload live real time Wavelog' },
      { title: 'Send edits to QSOs already sent', words: 'upload changes corrections' },
      { title: 'Back up the log', words: 'backup export save download file' },
      { title: 'Import a log', words: 'restore backup ADIF adi file' },
    ],
  },
  {
    path: ['logging', 'wavelog'],
    title: 'Wavelog',
    words: 'online logbook',
    rows: [
      { title: 'Address', words: 'URL server host' },
      { title: 'API key', words: 'password token' },
      { title: 'Test connection', words: 'check' },
      { title: 'Station location', words: 'profile' },
      { title: 'Use Wavelog', words: 'on off' },
      { title: 'Send radio status', words: 'live frequency mode' },
      { title: 'Read Wavelog’s log', words: 'worked before dupes confirmed' },
      { title: 'Refresh from Wavelog', words: 'worked before sync' },
    ],
  },
  {
    path: ['practice'],
    title: 'Practice band',
    words: 'simulator simulated demo training learn try test',
    rows: [
      { title: 'Crowded band', words: 'busy many stations practice' },
      { title: 'Play Tx audio', words: 'practice key radio sound' },
      { title: 'Clear practice log', words: 'delete' },
    ],
  },
  {
    path: ['features'],
    title: 'Optional features',
    words: 'extras',
    rows: [
      { title: 'Activations', words: 'POTA SOTA WWFF IOTA park summit island portable' },
      { title: 'POTA spots', words: 'parks activators' },
      { title: 'Cluster spots', words: 'DX cluster telnet' },
    ],
  },
  {
    path: ['colours'],
    title: 'Decode colours',
    words: 'colors highlight',
    rows: [
      { title: 'Preset', words: `scheme theme colors colour blindness ${PRESETS.map((p) => p.label).join(' ')}` },
      { title: 'Show legend', words: 'key meaning colors colours' },
      ...CATEGORIES.map((c) => ({ title: c.label, words: `${c.sub ?? ''} decode colour color highlight` })),
    ],
  },
  {
    path: ['appearance'],
    title: 'Appearance',
    words: 'theme light dark mode sun system bright outdoors',
    rows: [
      { title: 'Font', words: 'text typeface Inter' },
      { title: 'Monospace', words: 'font typeface JetBrains Roboto' },
      { title: 'Decode messages', words: 'font monospace' },
      { title: 'Waterfall colours', words: 'palette colors' },
      { title: 'Callsigns on the waterfall', words: 'labels names' },
      { title: 'Map on Operate', words: 'station map world hide show turn off', needs: 'map' },
      { title: 'Night display', words: 'dim dark red screen saver' },
    ],
  },
  {
    path: ['about'],
    title: 'About',
    words: 'version',
    rows: [
      { title: 'Version history', words: 'changelog changes release notes new' },
      { title: 'Credits', words: 'licences licenses open source thanks' },
      { title: 'Open release page', words: 'update download', needs: 'desktop' },
      { title: 'Check for new versions', words: 'update', needs: 'desktop' },
      { title: 'Reload app', words: 'restart refresh update' },
      { title: 'Clear cached copy and reload', words: 'reset fix problem update' },
    ],
  },
];

/** The screens that are parts of the one Settings list on a phone. */
const IN_LIST = new Set(['station', 'features', 'appearance', 'about']);

/** One thing the search finds: a screen, a row on one, or a page or section of the guide. */
export interface Entry {
  id: string;
  title: string;
  /** The screen or guide page it is on. Null for one of those itself. */
  on: string | null;
  /** After #/settings. */
  path: string[];
  /** Whether arriving scrolls to the row with this title. Guide sections find their own place. */
  row: boolean;
  /** Other words that find it. */
  words: string;
}

/** Every screen and row that exists here, in the order of Settings. `split`: with the sections beside the detail. */
export function settingsEntries(has: Readonly<Record<Need, boolean>>, split: boolean): Entry[] {
  const out: Entry[] = [];
  for (const s of SETTINGS_SCREENS) {
    if (s.needs && !has[s.needs]) continue;
    const inList = !split && IN_LIST.has(s.path[0]);
    const path = inList ? [] : s.path;
    const id = s.path.join('/');
    out.push({ id, title: s.title, on: null, path, row: inList, words: s.words ?? '' });
    for (const r of s.rows) if (!r.needs || has[r.needs]) out.push({ id: `${id}#${r.title}`, title: r.title, on: s.title, path, row: true, words: r.words ?? '' });
  }
  return out;
}
