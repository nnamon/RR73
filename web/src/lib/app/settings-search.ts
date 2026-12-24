/** Finds rows of Settings and sections of the guide by the words typed (settings-index.ts). */
import { blockSpans, type GuidePage } from './guide';
import type { Entry } from './settings-index';

/** Lower case without accents or apostrophes, so "wavelogs" finds "Wavelog’s". */
const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\p{M}’']/gu, '')
    .toLowerCase();

/** The words of a text: letters and digits, with a decimal point inside a number. */
export const wordsOf = (s: string) => fold(s).match(/\d+\.\d+|[\p{L}\p{N}]+/gu) ?? [];

/** Whether one of the words begins with the one typed. A number typed is a whole one: "FT8" does not find FT891. */
const has = (words: readonly string[], w: string) => words.some((x) => x.startsWith(w) && !(/\d$/.test(w) && /^\d/.test(x.slice(w.length))));

/** A text's words from this length on are searched inside the guide's sections as well as its headings. */
const TEXT_FROM = 3;

export interface Indexed {
  entry: Entry;
  title: readonly string[];
  words: readonly string[];
  /** The screen's or page's name, which narrows a search and finds nothing by itself. */
  on: readonly string[];
  text: readonly string[];
}

export const indexed = (entry: Entry, text = ''): Indexed => ({ entry, title: wordsOf(entry.title), words: wordsOf(entry.words), on: wordsOf(entry.on ?? ''), text: wordsOf(text) });

/** The guide's pages, each followed by its sections with their text. */
export function guideIndex(pages: readonly GuidePage[]): Indexed[] {
  return pages.flatMap((p) => [
    indexed({ id: `guide/${p.slug}`, title: p.title, on: null, path: ['guide', p.slug], row: false, words: '' }),
    ...p.sections
      .filter((s) => s.heading)
      .map((s) =>
        indexed(
          { id: `guide/${p.slug}/${s.id}`, title: s.heading!, on: p.title, path: ['guide', p.slug, s.id!], row: false, words: '' },
          s.blocks
            .flatMap(blockSpans)
            .map((spans) => spans.map((x) => x.text).join(''))
            .join(' '),
        ),
      ),
  ]);
}

/**
 * What a query finds, best first: titles that begin with it, titles with its words, then other words
 * for them and the guide's text. Every word typed has to begin a word of the entry, and one of them
 * a word of its own: "rtty watchdog" finds RTTY's Watchdog, and "rtty" does not list the screen.
 */
export function search(index: readonly Indexed[], query: string): Entry[] {
  const typed = wordsOf(query);
  if (!typed.length) return [];
  const start = typed.join(' ');
  const rank = (e: Indexed): number | null => {
    const inText = (w: string) => w.length >= TEXT_FROM && has(e.text, w);
    if (!typed.every((w) => has(e.title, w) || has(e.words, w) || has(e.on, w) || inText(w))) return null;
    if (typed.every((w) => has(e.title, w))) return e.title.join(' ').startsWith(start) ? 0 : 1;
    if (typed.some((w) => has(e.title, w))) return 2;
    if (typed.some((w) => has(e.words, w))) return 3;
    return typed.some(inText) ? 4 : null;
  };
  return index
    .map((e) => ({ entry: e.entry, rank: rank(e) }))
    .filter((x): x is { entry: Entry; rank: number } => x.rank !== null)
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.entry);
}
