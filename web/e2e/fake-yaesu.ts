// A fake Yaesu FT-991A or FT-891 and navigator.serial, installed in the page by an init script, for
// the Yaesus' rig control tests (rig-yaesu.spec.ts). Its USB cable has 2 ports, as the radios'
// USB driver manual says (2205-E, p. 7): the Enhanced COM port answers the text commands RR73 sends
// in the formats of Yaesu's CAT books (FT-991A 1711-D, FT-891 1909-C), 5 ms after each command, and
// the Standard COM port takes bytes and answers none. `choose` says which one the fake browser's
// chooser returns. It answers only while RTS is high, as CAT RTS at ENABLE asks, and logs every
// write with the UTC time. Like Chromium on Windows, opening a port raises DTR and RTS.
import { expect, type Page } from '@playwright/test';
import { rigOn } from './fake-ic705';

export interface YaesuWrite {
  /** Date.now() when written. */
  at: number;
  port: 'enhanced' | 'standard';
  /** The text written: "TX1;". */
  text: string;
}

export interface FakeYaesu {
  log: YaesuWrite[];
  model: 'ft991a' | 'ft891';
  /** The port the chooser returns next. */
  choose: 'enhanced' | 'standard';
  /** CAT RATE: bytes at another baud rate arrive garbled, both ways. */
  catRate: number;
  hz: number;
  /** MD's code: "2" USB, "C" DATA-USB. */
  mode: string;
  /** Transmitting on TX1. */
  tx: boolean;
  /** SH's code, and WIDTH on, which the FT-891 has. */
  width: number;
  widthOn: boolean;
  narrow: boolean;
  split: boolean;
  /** The clarifier's switches, RX and TX, and its offset, Hz. The FT-891 has one switch. */
  rxClar: boolean;
  txClar: boolean;
  clarHz: number;
  vox: boolean;
  /** Menu items by number, as EX writes it, with their values as EX gives them. */
  menu: Record<string, string>;
  /** The open port's lines and rate, or null with none open. */
  open: { port: 'enhanced' | 'standard'; dtr: boolean; rts: boolean; baud: number; stopBits: number } | null;
  /** The ports the browser allows RR73. */
  granted: ('enhanced' | 'standard')[];
  /** The radio ignores TX0 and keeps transmitting. */
  ignoreOff: boolean;
}

declare global {
  interface Window {
    __yaesu: FakeYaesu;
  }
}

/** Installs the fake radio before the app loads, with its menu as delivered. */
export async function installFakeYaesu(page: Page, opts: { model?: 'ft991a' | 'ft891'; hz?: number; catRate?: number } = {}) {
  await page.addInitScript(
    ({ model, hz, catRate }) => {
      type Kind = 'enhanced' | 'standard';
      const GRANTED = 'rr73-test-yaesu-granted';
      const a = model === 'ft991a';
      const rig: FakeYaesu = {
        log: [],
        model,
        choose: 'enhanced',
        catRate,
        hz,
        mode: '2',
        tx: false,
        width: 0,
        widthOn: false,
        narrow: false,
        split: false,
        rxClar: false,
        txClar: false,
        clarHz: 0,
        vox: false,
        // CAT TOT 10 ms, TX TOT OFF, DATA MODE PSK, OTHER DISP and SHIFT 0 Hz, DATA IN REAR, DATA PORT
        // DATA, VOX SELECT MIC; CLAR SELECT RX, DATA BFO LSB.
        menu: a
          ? { '032': '0', '036': '00', '062': '0', '064': '+0000', '065': '+0000', '070': '1', '072': '0', '142': '0' }
          : { '0507': '0', '0514': '00', '0518': '0', '0801': '0', '0803': '+0000', '0804': '+0000', '0809': '1', '0812': '1', '1616': '0' },
        open: null,
        granted: JSON.parse(sessionStorage.getItem(GRANTED) ?? '[]') as Kind[],
        ignoreOff: false,
      };
      window.__yaesu = rig;
      const pad = (n: number, w: number) => String(n).padStart(w, '0');
      const setting = /^(FA\d|MD0.|SH0\d\d|NA0\d)/;

      function answer(cmd: string): string {
        const name = cmd.slice(0, 2);
        const data = cmd.slice(2);
        if (setting.test(cmd) && rig.tx) return '?;';
        switch (name) {
          case 'ID':
            return a ? 'ID0670;' : 'ID0650;';
          case 'FA':
            if (!data) return `FA${pad(rig.hz, 9)};`;
            rig.hz = Number(data);
            return '';
          case 'MD':
            if (data === '0') return `MD0${rig.mode};`;
            rig.mode = data[1];
            return '';
          case 'TX':
            if (!data) return `TX${rig.tx ? 1 : 0};`;
            if (data === '1') rig.tx = true;
            else if (!rig.ignoreOff) rig.tx = false;
            return '';
          case 'IF':
            return `IF001${pad(rig.hz, 9)}${rig.clarHz < 0 ? '-' : '+'}${pad(Math.abs(rig.clarHz), 4)}${rig.rxClar ? 1 : 0}${a && rig.txClar ? 1 : 0}${rig.mode}00000;`;
          case 'NA':
            if (data === '0') return `NA0${rig.narrow ? 1 : 0};`;
            rig.narrow = data === '01';
            return '';
          case 'SH':
            if (data === '0') return a ? `SH0${pad(rig.width, 2)};` : `SH0${rig.widthOn ? 1 : 0}${pad(rig.width, 2)};`;
            rig.width = Number(data.slice(-2));
            if (!a) rig.widthOn = data[1] === '1';
            return '';
          case 'VX':
            return `VX${rig.vox ? 1 : 0};`;
          case 'EX':
            return data in rig.menu ? `EX${data}${rig.menu[data]};` : '?;';
          case a ? 'FT' : 'ST':
            return `${name}${rig.split ? 1 : 0};`;
          default:
            return '?;';
        }
      }

      function makePort(kind: Kind) {
        const port = new EventTarget() as EventTarget & Record<string, unknown>;
        let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
        let readable: ReadableStream<Uint8Array> | null = null;
        let writable: WritableStream<Uint8Array> | null = null;
        let input = '';
        const receive = (chunk: Uint8Array) => {
          const text = new TextDecoder().decode(chunk);
          rig.log.push({ at: Date.now(), port: kind, text });
          if (kind === 'standard' || !rig.open?.rts) return;
          const garbled = rig.open.baud !== rig.catRate;
          input += text;
          let out = '';
          for (;;) {
            const end = input.indexOf(';');
            if (end < 0) break;
            out += answer(input.slice(0, end).toUpperCase());
            input = input.slice(end + 1);
          }
          const bytes = garbled ? Uint8Array.from([0x80, 0xf8, 0x06]) : new TextEncoder().encode(out);
          if (bytes.length) setTimeout(() => controller?.enqueue(bytes), 5);
        };
        Object.defineProperties(port, {
          readable: { get: () => readable },
          writable: { get: () => writable },
        });
        Object.assign(port, {
          async open(o: { baudRate: number; stopBits?: number }) {
            rig.open = { port: kind, dtr: true, rts: true, baud: o.baudRate, stopBits: o.stopBits ?? 1 };
            input = '';
            readable = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
            writable = new WritableStream<Uint8Array>({ write: (chunk) => receive(chunk) });
          },
          async setSignals(s: { dataTerminalReady?: boolean; requestToSend?: boolean }) {
            if (rig.open) rig.open = { ...rig.open, dtr: s.dataTerminalReady ?? rig.open.dtr, rts: s.requestToSend ?? rig.open.rts };
          },
          async close() {
            rig.open = null;
            readable = null;
            writable = null;
            controller = null;
          },
          async forget() {
            rig.granted = rig.granted.filter((k) => k !== kind);
            sessionStorage.setItem(GRANTED, JSON.stringify(rig.granted));
          },
          getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea70 }),
        });
        return port;
      }
      const ports = { enhanced: makePort('enhanced'), standard: makePort('standard') };
      const serial = {
        async requestPort() {
          if (!rig.granted.includes(rig.choose)) rig.granted.push(rig.choose);
          sessionStorage.setItem(GRANTED, JSON.stringify(rig.granted));
          return ports[rig.choose];
        },
        async getPorts() {
          return rig.granted.map((k) => ports[k]);
        },
        addEventListener() {},
      };
      Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });
    },
    { model: opts.model ?? 'ft991a', hz: opts.hz ?? 14_074_000, catRate: opts.catRate ?? 4800 },
  );
}

/** Every write the fake radio's ports have received. */
export const yaesuLog = (page: Page) => page.evaluate(() => window.__yaesu.log) as Promise<YaesuWrite[]>;

/** The PTT writes the fake radio's ports have received. */
export const yaesuPtt = async (page: Page) => (await yaesuLog(page)).filter((w) => /^TX[01];/.test(w.text));

/** Settings › Rig control: chooses the radio, then Connect radio; the fake browser's chooser returns the port `choose` names. */
export async function connectYaesu(page: Page, name: 'Yaesu FT-991A' | 'Yaesu FT-891', status = 'Connected') {
  await page.evaluate(() => (location.hash = '#/settings/rig'));
  await rigOn(page);
  await page.getByRole('radio', { name }).click();
  await page.getByRole('button', { name: 'Connect radio' }).click();
  await expect(page.getByTestId('rig-status')).toHaveText(status, { timeout: 7000 });
}
