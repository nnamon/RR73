import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../decode/highlight';
import { guidePages } from './guide';
import { SETTINGS_SCREENS, settingsEntries, type Need } from './settings-index';
import { guideIndex, indexed, search, wordsOf } from './settings-search';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** The view of each screen's path. The parts of the one list on a phone share Settings.svelte. */
const VIEWS: Record<string, string> = {
  guide: 'Guide',
  station: 'Settings',
  ft8: 'FtSettings',
  wspr: 'WsprSettings',
  rtty: 'RttySettings',
  macros: 'MacroSettings',
  radio: 'RadioAudio',
  rig: 'RigControl',
  sdr: 'WebSdrSettings',
  pskreporter: 'PskReporterSettings',
  relay: 'RelaySettings',
  logging: 'Logging',
  'logging/wavelog': 'WavelogSettings',
  practice: 'PracticeSettings',
  features: 'Settings',
  colours: 'DecodeColours',
  appearance: 'Settings',
  about: 'Settings',
};

/** Rows on a screen that the search leaves out, and why. */
const LEFT_OUT: Record<string, string[]> = {
  // Shown under the row above once Other is chosen there.
  WsprSettings: ['Minutes'],
  RttySettings: ['Baud', 'Shift in Hz', 'Seconds', 'Minutes', 'Macros'],
  // Links to what the search lists where it is.
  FtSettings: ['How it works'],
  PskReporterSettings: ['Relay'],
  WebSdrSettings: ['Relay'],
  Logging: ['Station location'],
  // A choice, and the field Add relay opens.
  RelaySettings: ['None', 'Address'],
  // A choice.
  DecodeColours: ['Custom'],
};

const markup = (view: string) => {
  const src = read(`../../views/${view}.svelte`);
  return src.slice(src.indexOf('</script>'), src.lastIndexOf('<style>') < 0 ? undefined : src.lastIndexOf('<style>'));
};
/** Station's Callsign and Grid rows are a component of their own. */
const sourceOf = (view: string) => (view === 'Settings' ? markup(view) + read('../../ui/StationFields.svelte') : markup(view));

/** The titles written out in a screen's rows. Titles from a variable are checked from the list side. */
const titlesIn = (src: string) => [...src.matchAll(/class="row-title[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1].trim()).filter((t) => t && !t.includes('{'));

const ALL: Record<Need, boolean> = { rig: true, desktop: true, output: true, monitor: true, activations: true, ft8: true, notify: true, map: true };
const NONE: Record<Need, boolean> = { rig: false, desktop: false, output: false, monitor: false, activations: false, ft8: false, notify: false, map: false };
const all = () => settingsEntries(ALL, true).map((e) => indexed(e));

describe('the list of settings', () => {
  it('has every screen App.svelte opens under Settings', () => {
    const subs = new Set([...read('../../App.svelte').matchAll(/sub === '([a-z0-9]+)'/g)].map((m) => m[1]));
    subs.delete('versions'); // Version history and Credits are rows of About.
    subs.delete('credits');
    const listed = new Set(SETTINGS_SCREENS.map((s) => s.path[0]));
    expect([...subs].filter((s) => !listed.has(s))).toEqual([]);
    expect(Object.keys(VIEWS).sort()).toEqual(SETTINGS_SCREENS.map((s) => s.path.join('/')).sort());
  });

  it('has every row of every settings screen', () => {
    const missing: string[] = [];
    for (const view of new Set(Object.values(VIEWS))) {
      if (view === 'Guide') continue;
      const paths = Object.keys(VIEWS).filter((p) => VIEWS[p] === view);
      const listed = new Set(SETTINGS_SCREENS.flatMap((s) => (paths.includes(s.path.join('/')) ? s.rows.map((r) => r.title) : [])));
      // A row that opens a screen is found as that screen.
      for (const s of SETTINGS_SCREENS) listed.add(s.title);
      for (const t of titlesIn(sourceOf(view))) if (!listed.has(t) && !LEFT_OUT[view]?.includes(t)) missing.push(`${view}: ${t}`);
    }
    expect(missing).toEqual([]);
  });

  it('names nothing a screen does not have', () => {
    const wrong: string[] = [];
    for (const s of SETTINGS_SCREENS) {
      const view = VIEWS[s.path.join('/')];
      // Titles from a list in the script (optional features, files, the radio's checks) are found there.
      const src = read(`../../views/${view}.svelte`) + sourceOf(view) + read('./advice.ts');
      const made = new Set(CATEGORIES.map((c) => c.label));
      for (const r of s.rows) {
        const clock = /^(Phone|Computer) clock$/.test(r.title) && src.includes('{Device} clock');
        if (!clock && !made.has(r.title) && !src.includes(r.title)) wrong.push(`${s.title}: ${r.title}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('has the screens a new settings view would need', () => {
    const views = readdirSync(new URL('../../views', import.meta.url)).filter((f) => f.endsWith('.svelte')).map((f) => f.slice(0, -7));
    const others = ['ColourLegend', 'Credits', 'GuidePage', 'Log', 'Operate', 'Spots', 'VersionHistory'];
    expect(views.filter((v) => !others.includes(v) && !Object.values(VIEWS).includes(v))).toEqual([]);
  });

  it('leaves out what this device has no row for', () => {
    const titles = settingsEntries(NONE, true).map((e) => e.title);
    for (const t of ['Rig control', 'Baud rate', 'Time server', 'Output', 'Monitor', 'SOTA', 'A priori decoding', 'Map on Operate']) expect(titles).not.toContain(t);
    expect(titles).toContain('Output level');
  });

  it('opens the parts of the phone list in the list', () => {
    const at = (split: boolean, title: string) => settingsEntries(ALL, split).find((e) => e.title === title)!;
    expect(at(false, 'Night display')).toMatchObject({ path: [], row: true });
    expect(at(true, 'Night display')).toMatchObject({ path: ['appearance'], row: true });
    expect(at(false, 'Appearance')).toMatchObject({ path: [], row: true });
    expect(at(true, 'Appearance')).toMatchObject({ path: ['appearance'], row: false });
    expect(at(false, 'Start chime')).toMatchObject({ path: ['radio'], row: true });
  });

  it('gives every entry an id of its own', () => {
    const ids = settingsEntries(ALL, true).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the search', () => {
  const found = (q: string) => search(all(), q).map((e) => (e.on ? `${e.on}: ${e.title}` : e.title));

  it('finds rows by their titles, the ones that begin with the query first', () => {
    expect(found('night')).toEqual(['Appearance: Night display']);
    expect(found('output')[0]).toBe('Radio and audio: Output');
    expect(found('watchdog').slice(0, 2)).toEqual(['FT8 and FT4: Watchdog', 'RTTY: Watchdog']);
  });

  it('finds rows by other words for them', () => {
    expect(found('dark')).toContain('Appearance');
    expect(found('vox')).toContain('Radio and audio: Start chime');
    expect(found('locator')).toEqual(['Station: Grid']);
    expect(found('ntp')).toEqual(['Radio and audio: Correct with time server', 'Radio and audio: Time server']);
    expect(found('restore')).toEqual(['Macros: Restore defaults', 'Logging: Import a log']);
    expect(found('IC-705')).toEqual(['Rig control']);
    for (const q of ['ic705', 'yaesu', 'FT-991A', 'ft991', 'FT-891', 'ft891']) expect(found(q), q).toEqual(['Rig control']);
    expect(found('45.45')).toEqual(['RTTY: Speed']);
    expect(found('map')).toContain('Appearance: Map on Operate');
  });

  it('takes a number typed as a whole one', () => {
    expect(found('FT8')[0]).toBe('FT8 and FT4');
    expect(found('FT8')).not.toContain('Rig control');
    expect(found('45')).toEqual(['RTTY: Speed']);
    expect(found('48')).toContain('Radio and audio: Sample rate');
  });

  it('narrows by the screen, and does not list a screen for its name alone', () => {
    expect(found('rtty watchdog')[0]).toBe('RTTY: Watchdog');
    expect(found('rtty')[0]).toBe('RTTY');
    expect(found('rtty')).not.toContain('RTTY: Squelch');
  });

  it('ignores case, accents and apostrophes', () => {
    expect(found('WAVELOGS LOG')).toContain('Wavelog: Read Wavelog’s log');
    expect(wordsOf('Côte d’Ivoire, 45.45 Hz')).toEqual(['cote', 'divoire', '45.45', 'hz']);
  });

  it('finds nothing for a blank or an unknown word', () => {
    expect(found('  ')).toEqual([]);
    expect(found('xyzzy')).toEqual([]);
  });

  it('finds the guide by its headings and then by its text', () => {
    const dir = new URL('../../../../docs/guide/', import.meta.url);
    const files = Object.fromEntries(
      readdirSync(dir)
        .filter((n) => n.endsWith('.md'))
        .map((n) => [n.slice(0, -3), readFileSync(new URL(n, dir), 'utf8')]),
    );
    const guide = guideIndex(guidePages(files));
    expect(search(guide, 'practice band')[0]).toMatchObject({ title: 'Practice band', on: null, path: ['guide', 'practice-band'] });
    const text = search(guide, 'backup');
    expect(text.length).toBeGreaterThan(0);
    expect(text.every((e) => e.path.length === 3 || e.on === null)).toBe(true);
    // 2 letters find headings only: "CQ" stands in most sections.
    expect(search(guide, 'cq').every((e) => wordsOf(e.title).some((w) => w.startsWith('cq')))).toBe(true);
  });
});
