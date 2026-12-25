#!/usr/bin/env node
// Copy lint for docs/writing-style.md and the interface rules in AGENTS.md.
//
// Scans prose: Markdown outside code, string literals and markup text in web/src, and commit
// messages. Interface sources also get the length limits and the subject rule from the copy
// rules: a footer of at most 40 words, a subtitle of at most 10 written as a phrase (no full stop,
// no opening "You"), and no sentence in web/src/views that opens with "RR73". They also get the
// fragment rules: no sentence that opens with a verb
// and no subject ("Installs any update"), and no 1- or 2-word sentence stacked against another
// ("Audio stops."). Errors fail the run; warnings print for a reviewer. A region between
// `lint-copy: off` and `lint-copy: on` markers (in any comment syntax) is skipped, for quoted
// examples of what not to write.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative } from 'node:path';

const ERROR_RULES = [
  { id: 'em-dash', re: /—/g, message: 'em dash; use a full stop, comma, colon or brackets' },
  {
    id: 'spaced-hyphen',
    re: /(?<=[^\s|]) [-\u2013] (?=[^\s|])/g,
    message: 'spaced hyphen or en dash used as a dash; end the sentence or use a comma, colon or brackets',
  },
  {
    id: 'heading-punctuation',
    re: /^#{1,6}\s.*[.?]\s*$/g,
    message: 'heading ends in a full stop or question mark; name the section as a plain noun phrase',
  },
  { id: 'exclamation', re: /[A-Za-z)][!](?=\s|$|["'”’])/g, message: 'exclamation mark' },
  { id: 'emoji', re: /\p{Extended_Pictographic}/gu, message: 'emoji' },
  {
    id: 'hype',
    re: /\b(seamless(?:ly)?|robust|powerful|intuitive|effortless(?:ly)?|cutting-edge|comprehensive|delightful|blazing(?:ly)?|world-class|game-chang\w*|holistic|elegant(?:ly)?|crucial|pivotal|state-of-the-art|best-in-class)\b/gi,
    message: 'hype word; state a measurement or a concrete property',
  },
  {
    id: 'corporate',
    re: /\b(leverag\w*|unlock\w*|empower\w*|elevat(?:e|es|ing)|supercharg\w*|harness(?:es|ing)\b|harness the|streamlin\w*|dive into|deep dive|showcas\w*|foster(?:s|ed|ing)?|underscor(?:es|ed|ing))\b/gi,
    message: 'corporate verb; name the specific action',
  },
  {
    id: 'plain-words',
    re: /\b(delv(?:e|es|ed|ing)|navigat(?:e|es|ed|ing)|(?<!\bin )landscapes?(?! (?:phones?|windows?|mode|orientation|layout|view|ipad|screens?))|realms?|tapestr(?:y|ies)|journeys?|utili[sz](?:e|es|ed|ing)|ecosystems?|testament|repays? reading|worth a look)\b/gi,
    message: 'inflated word; use the plain one or name the thing',
  },
  {
    id: 'idiom',
    re: /\b(under the hood|footguns?|gotchas?|secret sauce|the real killer|happily runs?)\b/gi,
    message: 'idiom in place of the mechanism; say what fails, when and how',
  },
  {
    id: 'residue',
    re: /\b(you're right|you are right|good catch|fair point|to be clear|the short answer|key takeaways?|hope this helps|happy to help|let me know)\b/gi,
    message: 'conversational residue; state the fact',
  },
  {
    id: 'filler',
    re: /\b(simply|easily|obviously|of course|basically|actually|really|genuinely|truly|essentially|fundamentally|notably)\b/gi,
    message: 'filler word; delete it',
  },
  {
    id: 'meta',
    re: /\b(let's|let us|here's|here is how|this (?:section|document|page|screen) (?:describes|explains|shows|covers)|in this (?:section|document|guide)|it's worth|it is worth|worth noting|importantly|in summary|in conclusion|to summari[sz]e|it is important to|plays? a (?:key|crucial|vital) role|serves as an?|at its core|in the world of)\b|(?:^|[.?]\s+)overall,/gi,
    message: 'meta narration or throat-clearing; start with the content',
  },
  {
    id: 'contrast',
    re: /\b(not (?:just|only|merely) [^.]{1,40}, (?:but )?(?:it's|it is|also)|isn't (?:just )?about [^.]{1,40}\. it's about)\b/gi,
    message: 'contrast cliché; state the point directly',
  },
  { id: 'hedge', re: /\b(may potentially|could possibly|might possibly|generally speaking)\b/gi, message: 'stacked hedge' },
  {
    id: 'contrast-semicolon',
    re: /\b(?:no longer|(?:is|are) (?:gone|removed))\b[^.;:!?\n]*;/gi,
    message: 'contrast across a semicolon; state the new behaviour in a sentence of its own',
  },
];

/**
 * Errors for text that reaches the screen: interface strings in web/src, CHANGELOG.md, which
 * the app shows as Version history, and docs/guide, which it shows as the Guide. Documents may
 * name components and quote measurements as tools print them; the screen may not.
 */
const SCREEN_RULES = [
  {
    id: 'internal-name',
    // The Dock is a Mac's, and Add to Dock Safari's own menu item.
    re: /\b(top bar|bottom bar|BackLink|feature flags?|calling card|dock(?<!Add to Dock|the Dock)|(?<=the )Dock(?! on a Mac))\b/gi,
    message: 'internal name on screen; name what the operator sees',
  },
  {
    id: 'other-program',
    re: /\b(?:WSJT-X|JTDX|MSHV|iFTx|JS8Call|fldigi|GridTracker)\b/gi,
    message: 'another program named on screen; state what RR73 does',
  },
  {
    id: 'number-word',
    re: /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) [a-z]+s\b/gi,
    message: 'number in words; write digits',
  },
  {
    id: 'minus-sign',
    re: /(?<![\w.\u2212-])-\d+(?:\.\d+)?(?= ?dB| to [\u2212-]?\d+(?:\.\d+)? ?dB)/g,
    message: 'hyphen-minus in a dB value; write \u2212 (U+2212)',
  },
];

/**
 * A semicolon on screen. The changelog is exempt: its entries give the reason after a semicolon,
 * as docs/writing-style.md asks.
 */
const SEMICOLON_RULE = { id: 'semicolon', re: /(?<!&#?\w+);/g, message: 'semicolon; one idea per sentence, so split it' };

/** Errors for interface strings in web/src only; the changelog may record what earlier versions said. */
const SOURCE_RULES = [
  {
    id: 'reassurance',
    re: /\b(stays on this phone|never (?:receives|stores|sees|keeps|shares) (?:your )?passwords?)\b/gi,
    message: 'reassurance nobody asked for; state the effect or drop it',
  },
  { id: 'planned', re: /\bplanned\b/gi, message: 'unbuilt feature on screen; show only what is built' },
];

/**
 * A footer that opens with a verb in -s and no subject, "Uploads the spots…", "Brings web SDR
 * audio…": a feature description. A footer is a sentence that stops a costly mistake.
 */
const FOOTER_FRAGMENT = /^\s*[A-Z][a-z]+s\s+(?:the|a|an|your|to|no|web|each|every|its|their|this|from|with|all|any)\b/;

/**
 * A footer says only what stops a costly mistake; a subtitle only what the title would get wrong.
 * The limits catch a paragraph. They leave room for a whole phrase or sentence: tighter limits
 * pushed copy into fragments such as "Installs any update. Audio stops."
 */
export const FOOTER_MAX_WORDS = 40;
export const SUBTITLE_MAX_WORDS = 10;

/**
 * A subtitle is a short phrase, as iOS writes them: "Today on this band and mode". A full stop
 * makes it a sentence, which belongs in a footer, and "You…" opens an explanation.
 */
function subtitleShape(t) {
  if (/[.]\s*$/.test(t.trim())) return ['subtitle-sentence', 'subtitle ends in a full stop; make it a short phrase, or move the sentence to a footer'];
  if (/^\s*You\b/.test(t)) return ['subtitle-you', 'subtitle opens with "You"; make it a short phrase, or drop it'];
  return null;
}

/** Plural nouns that open a sentence the way a verb in -s would: "Callsigns on the waterfall". */
const PLURAL_OPENERS = 'Callsigns|Activations|Activators|Spots|Decodes|Slots|Stations|Files|Dupes|Messages|Macros|Calls|Grids|Bands|Parks|Summits|Colours|Receivers|Settings|Times|Seconds|Minutes|Reports|Edits|Rows|Tags|Listeners|Contacts|This|Its|Was';

/**
 * A sentence that opens with a verb in -s and no subject: "Installs any update", "Keys the radio
 * when audio starts", "Needs a relay". The verb's object or a preposition must follow, so "Dismiss
 * the notice" (an imperative) and a heading such as "Callsigns on the waterfall" pass.
 */
export const SUBJECTLESS = new RegExp(
  `(?:^\\s*|[.?!]\\s+)(?!(?:${PLURAL_OPENERS})\\b)(?:Needs\\s+\\S|[A-Z][a-z]*[a-rt-z]s\\s+(?:the|a|an|your|to|no|web|each|every|its|their|this|from|with|all|any|on|off|until|when|while|after|before|at|in|for|by|it|them|only)\\b)`,
  'g',
);

/** Text with each `{…}`, a Svelte expression or a template value, read as the value N. */
function maskBraces(t) {
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = t.replace(/\{[^{}]*\}/g, 'N');
  }
  return t;
}

/**
 * The 1- or 2-word sentence in a string of several, as in "Installs any update. Audio stops." or
 * "Simulated stations. No radio needed."; null if there is none. A sentence holding a value (N),
 * one with no lower-case word, one ending in an abbreviation ("Fed.", "Virgin Is.") and a string
 * that does not end as a sentence, such as a name, pass.
 */
export function stackedFragment(text) {
  const t = maskBraces(text).trim();
  if (!/[.?!]$/.test(t)) return null;
  const sentences = t.split(/(?<=[.?!])\s+(?=[A-Z0-9\u201c"])/);
  if (sentences.length < 2) return null;
  return sentences.find((s) => countWords(s) <= 2 && /[a-z]{2}/.test(s) && !/\bN\b/.test(s) && !/(?:^|\s)[A-Z][a-z]{0,3}\.$/.test(s)) ?? null;
}

/** "RR73" opening a string, a run of markup text, a sentence or a clause after a colon, followed by a verb or a possessive. "RR73 or RRR" names the message. */
const RR73_SUBJECT = /(?:^\s*|[.?!:]\s+)RR73(?=\s+(?!or\b|and\b)[a-z]|[\u2019']s\b)/g;

const WARN_RULES = [
  { id: 'x-not-y', re: /, not\b/gi, message: '", not" contrast; check it is factual, not rhetorical' },
  { id: 'rather-than', re: /\brather than\b/gi, message: '"rather than"; check it is needed' },
  { id: 'instead-of', re: /\binstead of\b/gi, message: '"instead of"; check it is needed' },
];

const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', '.git', 'corpus', 'results', 'pkg', 'vendor', 'src-ft8lib']);
/** The style guide quotes what not to write, so the lint skips it. */
const SKIP_PATHS = [/^docs\/writing-style\.md$/, /^tools\/ft8lib\/src\//, /^web\/src\/wasm\/pkg\//, /^LICENSE/];

function walk(dir, root, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const rel = relative(root, full);
    if (SKIP_PATHS.some((re) => re.test(rel))) continue;
    const st = statSync(full);
    if (st.isDirectory()) walk(full, root, out);
    else out.push(rel);
  }
}

/** Removes regions between lint-copy off/on markers, keeping line count for line numbers. */
export function stripDisabled(text) {
  const lines = text.split('\n');
  let off = false;
  return lines
    .map((line) => {
      if (/lint-copy:\s*off/.test(line)) {
        off = true;
        return '';
      }
      if (/lint-copy:\s*on/.test(line)) {
        off = false;
        return '';
      }
      return off ? '' : line;
    })
    .join('\n');
}

/** Returns Markdown prose with code blocks, inline code and link targets blanked. */
export function markdownProse(text) {
  let inFence = false;
  return stripDisabled(text)
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return '';
      }
      if (inFence) return '';
      return line
        .replace(/`[^`]*`/g, '')
        .replace(/\]\([^)]*\)/g, ']')
        .replace(/<!--.*?-->/g, '')
        .replace(/https?:\/\/\S+/g, '');
    })
    .join('\n');
}

const blank = (s) => s.replace(/[^\n]/g, ' ');

/** Source with comments blanked; for Svelte, styles too. Line breaks stay. */
function sourceCode(src, ext) {
  if (ext !== '.svelte') return stripComments(src);
  return src
    .replace(/<style[\s\S]*?<\/style>/g, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(<script[^>]*>)([\s\S]*?)(<\/script>)/g, (_, open, body, close) => open + stripComments(body) + close);
}

/** Svelte markup with the scripts blanked. */
const markupOf = (code) => code.replace(/<script[\s\S]*?<\/script>/g, blank);

/** Returns a function from a string index to its 0-based line. */
function lineOf(str) {
  const starts = [0];
  for (let i = 0; i < str.length; i++) if (str[i] === '\n') starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
}

/** Index just past the `}` that closes the `{` at `i`, skipping string and template literals. */
export function closeBrace(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === "'" || c === '"') {
      for (j++; j < s.length && s[j] !== c && s[j] !== '\n'; j++) if (s[j] === '\\') j++;
    } else if (c === '`') {
      for (j++; j < s.length && s[j] !== '`'; j++) {
        if (s[j] === '\\') j++;
        else if (s[j] === '$' && s[j + 1] === '{') j = closeBrace(s, j + 1) - 1;
      }
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return s.length;
}

/**
 * Replaces each Svelte `{…}` in markup with `replace(tag)`, keeping its line breaks so line
 * numbers hold. Block tags ({#if}, {:else}, {/if}, {@const}) and expressions both pass through.
 */
export function maskExpressions(markup, replace) {
  let out = '';
  let i = 0;
  while (i < markup.length) {
    const j = markup.indexOf('{', i);
    if (j < 0) return out + markup.slice(i);
    const end = closeBrace(markup, j);
    const tag = markup.slice(j, end);
    out += markup.slice(i, j) + replace(tag) + tag.replace(/[^\n]/g, '');
    i = end;
  }
  return out;
}

const isBlockTag = (tag) => /^\{[#:/@]/.test(tag);

/**
 * Prose pieces from Svelte or TypeScript source: markup text, with each expression read as one
 * word and each block tag as a break, and string literals that read as prose. Each piece carries
 * its 0-based line.
 */
export function sourcePieces(text, ext) {
  const src = stripDisabled(text);
  const code = sourceCode(src, ext);
  const pieces = [];
  let m;
  if (ext === '.svelte') {
    const markup = maskExpressions(markupOf(code), (tag) => (isBlockTag(tag) ? '<>' : 'N'));
    const at = lineOf(markup);
    const re = />([^<>{}]+)</g;
    while ((m = re.exec(markup))) if (/[A-Za-z]{2}/.test(m[1])) pieces.push({ line: at(m.index + 1), text: m[1] });
  }
  const at = lineOf(code);
  const literal = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
  while ((m = literal.exec(code))) {
    const text = m[1] === '`' ? withValues(m[2]) : m[2];
    if (isProse(text)) pieces.push({ line: at(m.index), text });
  }
  return pieces;
}

/**
 * A template literal's text with each interpolation read as one word, a value, plus the
 * literals inside it. The code in an interpolation, such as `a - b`, is not copy.
 */
export function withValues(t) {
  let out = '';
  let i = 0;
  while (i < t.length) {
    const j = t.indexOf('${', i);
    if (j < 0) return out + t.slice(i);
    const end = closeBrace(t, j + 1);
    out += t.slice(i, j) + ['N', ...literalsIn(t.slice(j + 2, end - 1))].join(' ');
    i = end;
  }
  return out;
}

/** Returns prose from Svelte or TypeScript source: string literals and markup text, on their original lines. */
export function sourceProse(text, ext) {
  const lines = stripDisabled(text)
    .split('\n')
    .map(() => '');
  for (const p of sourcePieces(text, ext)) lines[p.line] += ' ' + p.text;
  return lines.join('\n');
}

/** Words in a string: runs of characters that hold a letter or a digit. "4 to 5 ALC bars" is 5. */
export function countWords(s) {
  return s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** String and template literals in a JavaScript expression; template interpolations are values and drop out. */
function literalsIn(js) {
  const out = [];
  for (let i = 0; i < js.length; i++) {
    const c = js[i];
    if (c === "'" || c === '"') {
      let s = '';
      for (i++; i < js.length && js[i] !== c && js[i] !== '\n'; i++) s += js[i] === '\\' ? js[++i] : js[i];
      out.push(s);
    } else if (c === '`') {
      let s = '';
      for (i++; i < js.length && js[i] !== '`'; i++) {
        if (js[i] === '\\') s += js[++i];
        else if (js[i] === '$' && js[i + 1] === '{') {
          const end = closeBrace(js, i + 1);
          out.push(...literalsIn(js.slice(i + 2, end - 1)));
          s += ' ';
          i = end - 1;
        } else s += js[i];
      }
      out.push(s);
    }
  }
  return out;
}

/** Words of copy an expression puts on screen: those of its longest literal. A value (a time, a count, a name) adds none. */
function expressionWords(expr) {
  const lits = literalsIn(expr.slice(1, -1));
  return lits.length ? Math.max(...lits.map(countWords)) : 0;
}

/** The markup between an element's start tag, ending at `start`, and its matching end tag. */
function elementBody(s, tag, start) {
  const re = new RegExp(`<(/?)${tag}\\b[^<>]*>`, 'g');
  re.lastIndex = start;
  let depth = 1;
  let m;
  while ((m = re.exec(s))) {
    if (m[1]) {
      if (--depth === 0) return s.slice(start, m.index);
    } else if (!m[0].endsWith('/>')) depth++;
  }
  return s.slice(start);
}

/**
 * Footers (`section-foot`) over 15 words and subtitles (`row-sub` elements, `sub:` strings) over 6.
 * The words of copy count: markup text and the literals in its expressions. Values such as times,
 * levels and names do not. A block tag starts a new branch, and the longest branch is measured.
 * Text computed in the script is a value here: status and error text follow the style guide's
 * rules for those, not the subtitle limit.
 */
export function lengthFindings(text, ext, file = 'x') {
  const src = stripDisabled(text);
  const code = sourceCode(src, ext);
  const findings = [];
  const add = (line, rule, words, max, what, body) =>
    findings.push({ file, line: line + 1, level: 'error', rule, match: body.replace(/\s+/g, ' ').trim().slice(0, 80), message: `${what} of ${words} words; at most ${max}` });
  let m;
  const at = lineOf(code);
  const shape = (line, text) => {
    const bad = subtitleShape(text);
    if (bad) findings.push({ file, line: line + 1, level: 'error', rule: bad[0], match: text.trim().slice(0, 80), message: bad[1] });
  };
  const sub = /\bsub:\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
  while ((m = sub.exec(code))) {
    const words = countWords(m[2].replace(/\$\{[^}]*\}/g, ' '));
    if (words > SUBTITLE_MAX_WORDS) add(at(m.index), 'subtitle-length', words, SUBTITLE_MAX_WORDS, 'subtitle', m[2]);
    shape(at(m.index), m[2]);
  }
  if (ext !== '.svelte') return findings;
  const exprs = [];
  const markup = maskExpressions(markupOf(code), (tag) => {
    if (isBlockTag(tag)) return '\u0002';
    exprs.push(tag);
    return `\u0001${exprs.length - 1}\u0001`;
  });
  const mat = lineOf(markup);
  const open = /<(\w+)\b[^<>]*?\bclass="([^"]*)"[^<>]*>/g;
  while ((m = open.exec(markup))) {
    const classes = m[2].split(/\s+/);
    const limit = classes.includes('section-foot') ? ['footer-length', FOOTER_MAX_WORDS, 'footer'] : classes.includes('row-sub') ? ['subtitle-length', SUBTITLE_MAX_WORDS, 'subtitle'] : null;
    if (!limit) continue;
    const body = elementBody(markup, m[1], open.lastIndex);
    if (limit[0] === 'subtitle-length')
      for (const branch of body.split('\u0002')) {
        const parts = branch.replace(/<[^<>]*>/g, ' ').split(/(\u0001\d+\u0001)/);
        const literal = parts.filter((x) => !/^\u0001\d+\u0001$/.test(x)).join(' ');
        if (/[A-Za-z]{2}/.test(literal)) shape(mat(m.index), literal);
        for (const x of parts) if (/^\u0001\d+\u0001$/.test(x)) for (const lit of literalsIn(exprs[Number(x.slice(1, -1))].slice(1, -1))) if (/^[A-Z]/.test(lit.trim())) shape(mat(m.index), lit);
      }
    if (limit[0] === 'footer-length') {
      const first = body.split('\u0002')[0].replace(/<[^<>]*>/g, ' ').replace(/\u0001\d+\u0001/g, ' ');
      if (FOOTER_FRAGMENT.test(first))
        findings.push({ file, line: mat(m.index) + 1, level: 'error', rule: 'footer-fragment', match: first.trim().slice(0, 80), message: 'footer opens with a verb and no subject; write a sentence that stops a mistake, or drop the footer' });
    }
    const words = Math.max(
      ...body.split('\u0002').map((branch) =>
        branch
          .replace(/<[^<>]*>/g, ' ')
          .split(/(\u0001\d+\u0001)/)
          .reduce((n, part) => n + (/^\u0001\d+\u0001$/.test(part) ? expressionWords(exprs[Number(part.slice(1, -1))]) : countWords(part)), 0),
      ),
    );
    if (words > limit[1]) add(mat(m.index), limit[0], words, limit[1], limit[2], body.replace(/\u0001(\d+)\u0001/g, (_, k) => exprs[Number(k)]).replace(/\u0002/g, ' '));
  }
  return findings;
}

/** Another program named on screen: the rule the prose scan applies, here for every string literal. */
const PROGRAM = /\b(?:WSJT-X|JTDX|MSHV|iFTx|JS8Call|fldigi|GridTracker)\b/i;

/**
 * Another program's name in a string literal of an interface source, such as a label 'WSJT-X'.
 * Prose literals are left to the screen rules; comments and identifiers do not reach the screen.
 */
export function programFindings(text, ext, file = 'x') {
  const code = sourceCode(stripDisabled(text), ext);
  const at = lineOf(code);
  const findings = [];
  const literal = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
  let m;
  while ((m = literal.exec(code))) {
    if (isProse(m[2])) continue;
    const hit = PROGRAM.exec(m[2]);
    if (hit) findings.push({ file, line: at(m.index) + 1, level: 'error', rule: 'other-program', match: m[2].slice(0, 80), message: 'another program named on screen; state what RR73 does' });
  }
  return findings;
}

/**
 * Fragments in interface strings: a sentence with a verb and no subject, and a 1- or 2-word
 * sentence stacked against another. An aria-label may read "IC-705 connected. Open Rig control",
 * a state and the action, so the stacking rule leaves aria-label attributes out.
 */
export function fragmentFindings(text, ext, file = 'x') {
  const findings = [];
  const add = (p, rule, match, message) => findings.push({ file, line: p.line + 1, level: 'error', rule, match: match.trim().slice(0, 80), message });
  for (const p of sourcePieces(text, ext)) {
    const t = maskBraces(p.text);
    SUBJECTLESS.lastIndex = 0;
    const m = SUBJECTLESS.exec(t);
    if (m) add(p, 'subjectless', t.slice(m.index, m.index + 40), 'sentence opens with a verb and no subject; write it as a person would say it, or drop it');
  }
  const unlabelled = text.replace(/aria-label="[^"]*"/g, blank);
  for (const p of sourcePieces(unlabelled, ext)) {
    const short = stackedFragment(p.text);
    if (short) add(p, 'stacked-fragment', short, `"${short.trim()}" is a fragment stacked against another sentence; join the facts into one sentence`);
  }
  return findings;
}

/** Sentences that open with "RR73", in screen sources under web/src/views: narration with the app as its subject. */
export function subjectFindings(text, ext, file = 'x') {
  const findings = [];
  for (const p of sourcePieces(text, ext)) {
    RR73_SUBJECT.lastIndex = 0;
    let m;
    while ((m = RR73_SUBJECT.exec(p.text)))
      findings.push({ file, line: p.line + 1, level: 'error', rule: 'rr73-subject', match: p.text.slice(m.index, m.index + 40).trim(), message: 'RR73 as the subject; state the effect or drop it' });
  }
  return findings;
}

/** Operate's status line notices: each string a fact of at most 6 words, with no full stop. */
export const STATUS_FILE = 'web/src/lib/qso/status.ts';
export const STATUS_MAX_WORDS = 6;

/**
 * Status line strings over 6 words of copy, or ending in a full stop. Interpolated values (a
 * callsign, a frequency) are not copy and count as no words.
 */
export function statusFindings(text, file = STATUS_FILE) {
  const code = stripComments(stripDisabled(text));
  const at = lineOf(code);
  const findings = [];
  const add = (index, rule, match, message) => findings.push({ file, line: at(index) + 1, level: 'error', rule, match: match.trim().slice(0, 80), message });
  const literal = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
  let m;
  while ((m = literal.exec(code))) {
    const copy = m[2].replace(/\$\{[^}]*\}/g, ' ');
    if (!/[A-Za-z]{2}/.test(copy)) continue;
    const words = countWords(copy);
    if (words > STATUS_MAX_WORDS) add(m.index, 'status-length', m[2], `status of ${words} words; at most ${STATUS_MAX_WORDS}: state the event or the new value`);
    if (/\.\s*$/.test(m[2])) add(m.index, 'status-stop', m[2], 'full stop in a status; drop it');
  }
  return findings;
}

/** True for the screens' sources, where the subject rule applies. */
export const isViewFile = (rel) => /^web\/src\/views\/.*\.(svelte|ts)$/.test(rel) && !rel.endsWith('.test.ts');

/**
 * Blanks JavaScript comments, keeping string literals and line breaks. An apostrophe in a comment
 * would otherwise open a string literal that runs to the next one.
 */
export function stripComments(js) {
  return js.replace(/([\'"`])(?:\\.|(?!\1)[^\\])*?\1|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) =>
    m[0] === '/' ? m.replace(/[^\n]/g, ' ') : m,
  );
}

/**
 * True for sentence-like strings: several words, lowercase letters, and either a capital first
 * letter or sentence punctuation. Class lists, CSS values and identifiers fail the test.
 */
export function isProse(s) {
  const t = s.trim();
  return /\s/.test(t) && /[a-z]/.test(t) && (/^[A-Z]/.test(t) || /[.,:;?](\s|$)/.test(t));
}

/**
 * Blanks text inside double quotation marks, straight or curly, within a line. Quoting a phrase
 * mentions it, as when a commit message names the words a rule catches; it is not a use.
 */
export function stripQuoted(line) {
  return line.replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d/g, (m) => ' '.repeat(m.length));
}

/** True for files whose text reaches the screen: the changelog (Version history), the guide (Settings › Guide) and the interface sources. */
export function isScreenFile(rel) {
  return rel === 'CHANGELOG.md' || /^docs\/guide\/[^/]+\.md$/.test(rel) || (/^web\/src\/.*\.(svelte|ts)$/.test(rel) && !rel.endsWith('.test.ts'));
}

export function lintText(prose, file, { screen = false, source = false, changelog = false } = {}) {
  const findings = [];
  const lines = prose.split('\n').map(stripQuoted);
  const errors = [...ERROR_RULES, ...(screen ? SCREEN_RULES : []), ...(screen && !changelog ? [SEMICOLON_RULE] : []), ...(source ? SOURCE_RULES : [])];
  const sets = [['error', errors], ['warning', WARN_RULES]];
  lines.forEach((line, i) => {
    for (const [level, rules] of sets) {
      for (const rule of rules) {
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(line))) {
          findings.push({ file, line: i + 1, level, rule: rule.id, match: m[0].trim(), message: rule.message });
        }
      }
    }
  });
  return findings;
}

export function lintFile(root, rel) {
  const ext = extname(rel);
  const text = readFileSync(join(root, rel), 'utf8');
  const screen = isScreenFile(rel);
  if (ext === '.md') return lintText(markdownProse(text), rel, { screen, changelog: rel === 'CHANGELOG.md' });
  if (!screen) return [];
  return [
    ...lintText(sourceProse(text, ext), rel, { screen, source: true }),
    ...lengthFindings(text, ext, rel),
    ...programFindings(text, ext, rel),
    ...fragmentFindings(text, ext, rel),
    ...(isViewFile(rel) ? subjectFindings(text, ext, rel) : []),
    ...(rel === STATUS_FILE ? statusFindings(text, rel) : []),
  ];
}

function main(argv) {
  const root = process.cwd();
  let findings = [];
  if (argv[0] === '--commit-msg') {
    const msg = readFileSync(argv[1], 'utf8')
      .split('\n')
      .filter((l) => !l.startsWith('#'))
      .join('\n');
    findings = lintText(markdownProse(msg), 'commit message');
  } else {
    const files = [];
    walk(root, root, files);
    for (const rel of files) findings.push(...lintFile(root, rel));
  }
  for (const f of findings) {
    console.log(`${f.file}:${f.line}: ${f.level}: ${f.message} [${f.rule}] "${f.match}"`);
  }
  const errors = findings.filter((f) => f.level === 'error').length;
  const warnings = findings.length - errors;
  console.log(`lint-copy: ${errors} errors, ${warnings} warnings`);
  return errors ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
