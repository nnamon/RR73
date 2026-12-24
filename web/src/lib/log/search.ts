/**
 * The log's search. Every word has to match, so "japan 20m" gives the QSOs with Japan on 20m.
 *
 * - "20m", "70cm": the band, or the start of a callsign, as 9M is.
 * - "2026", "2026-10", "2026-10-13": the UTC year, month or day, or text as below.
 * - Anything else: a band, a mode or submode, or part of a callsign, grid, reference, name, place,
 *   comment or country. Accents and case do not count.
 * - "new zealand" in quotes: the whole name of a country, band or mode, which Statistics uses.
 */

import type { Qso } from './types';
import { displayMode } from './qso';

export type CountryOf = (call: string) => string | null;

const BAND = /^\d+(\.\d+)?(mm|cm|m)$/i;
const DATE = /^(19|20)\d\d(-(\d\d)(-\d\d)?)?$/;
const PHRASE = /["“”]([^"“”]+)["“”]?|\S+/g;

/** Upper case, without accents and with a plain apostrophe: "Türkiye" gives "TURKIYE". */
function plain(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’]/g, "'")
    .toUpperCase();
}

/** Each QSO's searchable text and country, made once for each country lookup: a QSO's record is replaced when it changes. */
const texts = new WeakMap<CountryOf, WeakMap<Qso, { text: string; country: string }>>();

function textOf(q: Qso, countryOf: CountryOf) {
  let known = texts.get(countryOf);
  if (!known) texts.set(countryOf, (known = new WeakMap()));
  let t = known.get(q);
  if (!t) {
    const country = plain(countryOf(q.call) ?? '');
    const text = plain([q.call, q.gridsquare, q.myPotaRef, q.mySotaRef, q.myWwffRef, q.myIota, q.potaRef, q.sotaRef, q.wwffRef, q.iota, q.name, q.qth, q.comment].join('\n'));
    known.set(q, (t = { text: `${text}\n${country}`, country }));
  }
  return t;
}

type Word = (q: Qso) => boolean;

/** A test of a QSO against `query`; an empty query matches every QSO. */
export function logSearch(query: string, countryOf: CountryOf): (q: Qso) => boolean {
  const words: Word[] = [];
  const on = (q: Qso, band: string) => q.band.toUpperCase() === band;
  for (const m of query.matchAll(PHRASE)) {
    if (m[1] !== undefined) {
      const name = plain(m[1].trim());
      if (name) words.push((q) => on(q, name) || displayMode(q).toUpperCase() === name || textOf(q, countryOf).country === name);
      continue;
    }
    const w = m[0].replace(/["“”]/g, '');
    if (!w) continue;
    const t = plain(w);
    if (BAND.test(w)) words.push((q) => on(q, t) || `/${q.call.toUpperCase()}`.includes(`/${t}`));
    else if (DATE.test(w)) words.push((q) => new Date(q.start).toISOString().startsWith(w) || textOf(q, countryOf).text.includes(w));
    else words.push((q) => on(q, t) || q.mode.toUpperCase() === t || q.submode.toUpperCase() === t || textOf(q, countryOf).text.includes(t));
  }
  return (q) => words.every((w) => w(q));
}

/**
 * The search for a band, mode or country that Statistics counts `count` QSOs of among `qsos`: its
 * bare name where that finds those alone, else its name in quotes.
 */
export function wordFor(name: string, count: number, qsos: readonly Qso[], countryOf: CountryOf): string {
  return !/\s/.test(name) && qsos.filter(logSearch(name, countryOf)).length === count ? name : `"${name}"`;
}

/** `query` with `word` added, unless it is there already. */
export function addWord(query: string, word: string): string {
  const q = query.trim();
  const had = [...q.matchAll(PHRASE)].map((m) => m[0].toLowerCase());
  return had.includes(word.toLowerCase()) ? q : `${q} ${word}`.trim();
}
