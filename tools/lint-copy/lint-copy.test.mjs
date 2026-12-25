import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintText, markdownProse, sourceProse, isProse, isScreenFile, isViewFile, stripComments, stripDisabled, stripQuoted, lengthFindings, fragmentFindings, stackedFragment, subjectFindings, statusFindings, countWords, maskExpressions, programFindings, withValues, sourcePieces } from './lint-copy.mjs';

const rules = (text) => lintText(text, 'x').map((f) => `${f.level}:${f.rule}`);
const screen = (text) => lintText(text, 'x', { screen: true }).map((f) => `${f.level}:${f.rule}`);

test('flags em dashes, exclamation marks and emoji', () => {
  assert.deepEqual(rules('Fast — very fast'), ['error:em-dash']);
  assert.deepEqual(rules('Logged!'), ['error:exclamation']);
  assert.deepEqual(rules('Done \u{1F389}'), ['error:emoji']);
});

test('flags hype, corporate verbs, fillers and meta narration', () => {
  assert.deepEqual(rules('A seamless experience'), ['error:hype']);
  assert.deepEqual(rules('We leverage the decoder'), ['error:corporate']);
  assert.deepEqual(rules('Harness the decoder'), ['error:corporate']);
  assert.deepEqual(rules('The test harness links ft8_lib.'), []);
  assert.deepEqual(rules('Unlock the potential of FT8'), ['error:corporate']);
  assert.deepEqual(rules('Resume audio plays silence to unlock audio.'), ['error:corporate']);
  assert.deepEqual(rules('Simply tap Call'), ['error:filler']);
  assert.deepEqual(rules("Here's how the log works"), ['error:meta']);
  assert.deepEqual(rules("It's not just a decoder, it's a lab"), ['error:contrast']);
});

test('flags spaced hyphens and en dashes used as dashes, and passes ranges, bullets and tables', () => {
  assert.deepEqual(rules('Decodes arrive late - after the slot.'), ['error:spaced-hyphen']);
  assert.deepEqual(rules('Decodes arrive late \u2013 after the slot.'), ['error:spaced-hyphen']);
  assert.deepEqual(rules('Checks 1\u20136 pass. Timor-Leste is one word.'), []);
  assert.deepEqual(lintText(markdownProse('- First item\n  - Nested item\n| a | - |'), 'x'), []);
});

test('flags headings that end in a full stop or a question mark', () => {
  assert.deepEqual(rules('## Built for the field.'), ['error:heading-punctuation']);
  assert.deepEqual(rules('## Why a relay?'), ['error:heading-punctuation']);
  assert.deepEqual(rules('## Version numbers'), []);
  assert.deepEqual(rules('A sentence that asks why?'), []);
});

test('flags the reach words, empty frames and intensifiers of the style guide', () => {
  assert.deepEqual(rules('A crucial step'), ['error:hype']);
  assert.deepEqual(rules('It showcases the decoder'), ['error:corporate']);
  assert.deepEqual(rules('The ham radio ecosystem'), ['error:plain-words']);
  assert.deepEqual(rules('Hope this helps'), ['error:residue']);
  assert.deepEqual(rules('It is truly fast'), ['error:filler']);
  assert.deepEqual(rules('The relay plays a key role in spotting'), ['error:meta']);
  assert.deepEqual(rules('Generally speaking, FT8 is slow'), ['error:hedge']);
  assert.deepEqual(rules('An underscore separates the words.'), []);
});

test('flags inflated words, idioms and conversational residue', () => {
  for (const w of ['Delve into the log', 'Navigate to Settings', 'The FT8 landscape', 'In the realm of FT8', 'A tapestry of decodes', 'Your FT8 journey', 'Utilise the decoder'])
    assert.deepEqual(rules(w), ['error:plain-words'], w);
  assert.deepEqual(rules('Navigation and the navigator API'), []);
  assert.deepEqual(rules('In landscape on iPad, and on landscape phones'), []);
  for (const w of ['Empower operators', 'Elevate your QSOs', 'Harness the decoder', 'Dive into FT8'])
    assert.deepEqual(rules(w), ['error:corporate'], w);
  assert.deepEqual(rules('A game-changer for FT8'), ['error:hype']);
  for (const w of ['Under the hood it decodes twice', 'A footgun in the log', 'The gotcha is the clock'])
    assert.deepEqual(rules(w), ['error:idiom'], w);
  for (const w of ["You're right, the relay is needed", 'Good catch on the clock', 'Key takeaways', 'To be clear, it logs'])
    assert.deepEqual(rules(w), ['error:residue'], w);
  for (const w of ["Here's the thing: it logs", 'In summary, it logs', 'It logs. Overall, it works'])
    assert.deepEqual(rules(w), ['error:meta'], w);
  assert.deepEqual(rules('The overall SNR is 3 dB higher.'), []);
});

test('warns on contrast phrasing for review', () => {
  assert.deepEqual(rules('Decodes arrive late, not early'), ['warning:x-not-y']);
  assert.deepEqual(rules('Run the copy rather than the original'), ['warning:rather-than']);
});

test('passes plain engineering prose', () => {
  assert.deepEqual(rules('Decodes arrive 0.4 s after the slot ends.'), []);
  assert.deepEqual(rules('Wavelog refused the API key: it can read but not write.'), []);
  assert.deepEqual(rules('Adjust the level until the KX2 shows 4 to 5 ALC bars.'), []);
});

test('markdown prose skips code and disabled regions', () => {
  const md = ['Plain text.', '```', 'let x = a!;', '```', 'Use `simply()` here.', '<!-- lint-copy: off -->', 'Never write "seamless".', '<!-- lint-copy: on -->', 'End.'].join('\n');
  assert.deepEqual(lintText(markdownProse(md), 'x'), []);
});

test('disabled regions keep line numbers', () => {
  assert.equal(stripDisabled('a\n// lint-copy: off\nb\n// lint-copy: on\nc').split('\n').length, 5);
});

test('source prose picks sentences and ignores class lists', () => {
  assert.equal(isProse('rr-row cq selected'), false);
  assert.equal(isProse('0 0 4px'), false);
  assert.equal(isProse('Audio stopped at 13:15:02'), true);
  const svelte = '<script>const label = "Simply tap here.";</script>\n<p>Fast — very</p>\n<div class="a b c"></div>';
  const found = lintText(sourceProse(svelte, '.svelte'), 'x').map((f) => f.rule).sort();
  assert.deepEqual(found, ['em-dash', 'filler']);
});

test('quoted phrases are mentions and pass', () => {
  assert.deepEqual(rules('The rule now catches "harness the" and "seamless".'), []);
  assert.deepEqual(rules('The rule catches \u201csimply\u201d too.'), []);
  assert.deepEqual(rules('Unquoted, simply fails.'), ['error:filler']);
  assert.equal(stripQuoted('a "b" c').length, 7);
});

test('flags contrast across a semicolon anywhere', () => {
  assert.deepEqual(rules('The tab bar is gone; Log opens over Operate.'), ['error:contrast-semicolon']);
  assert.deepEqual(rules('Updating no longer blanks the app; it opens.'), ['error:contrast-semicolon']);
  assert.deepEqual(rules('Updating no longer blanks the app. It opens; then it updates.'), []);
});

test('screen text flags internal names, semicolons, number words and hyphen-minus dB', () => {
  assert.deepEqual(screen("Spots shows in Operate's top bar."), ['error:internal-name']);
  assert.deepEqual(screen('The dock shows the steps.'), ['error:internal-name']);
  assert.deepEqual(screen('Tap it in the Dock.'), ['error:internal-name']);
  assert.deepEqual(screen('Add to Dock'), []);
  assert.deepEqual(screen('Open it from the Dock on a Mac.'), []);
  assert.deepEqual(screen('Send it again; if it fails, export it.'), ['error:semicolon']);
  assert.deepEqual(screen('The app has three tabs.'), ['error:number-word']);
  assert.deepEqual(screen('Band noise at -15 dB.'), ['error:minus-sign']);
  assert.deepEqual(screen('Signals from -16 to -6 dB.'), ['error:minus-sign', 'error:minus-sign']);
});

test('screen text passes the formats and entities the style guide asks for', () => {
  assert.deepEqual(screen('Band noise at −15 dB, 1500 Hz, 2026-10-13 13:14 UTC.'), []);
  assert.deepEqual(screen('The app has 3 tabs. Tx moved to 1500 Hz.'), []);
  assert.deepEqual(screen('Add&nbsp;QSO and &#8722;15'), []);
  assert.deepEqual(screen('Twice a day, once in a while.'), []);
});

test('the changelog may give a reason after a semicolon, and the screen may not', () => {
  const changelog = (text) => lintText(text, 'CHANGELOG.md', { screen: true, changelog: true }).map((f) => `${f.level}:${f.rule}`);
  assert.deepEqual(changelog('- Tx stops at the slot end; a late start overran the slot.'), []);
  assert.deepEqual(changelog('- WSJT-X colours; matches the decoder.'), ['error:other-program']);
  assert.deepEqual(changelog('- The tab bar is gone; Log opens over Operate.'), ['error:contrast-semicolon']);
  assert.deepEqual(screen('Tx stops at the slot end; a late start overran it.'), ['error:semicolon']);
});

test('template interpolations are values, so code in them is not copy', () => {
  assert.equal(withValues('CQ in ${Math.ceil((a - b) / 1000)} s'), 'CQ in N s');
  assert.equal(withValues("${n} of ${t}${p ? ' stations' : ''} more"), 'N of NN  stations  more');
  const ts = "const a = `CQ in ${Math.max(0, x - y)} s, then again`;\nconst b = `Tx stops - then ${n} more`;";
  assert.deepEqual(lintText(sourceProse(ts, '.ts'), 'x').map((f) => `${f.line}:${f.rule}`), ['2:spaced-hyphen']);
  assert.equal(sourcePieces("const r = `${v < 0 ? '-' : '+'}${a}`;", '.ts').length, 0);
});

test('screen rules stay off for documents and commit messages', () => {
  assert.deepEqual(rules("Operate's top bar holds three tabs; SNR50 -18.9 dB."), []);
});

test('screen files are interface sources and the changelog', () => {
  assert.equal(isScreenFile('CHANGELOG.md'), true);
  assert.equal(isScreenFile('web/src/views/Settings.svelte'), true);
  assert.equal(isScreenFile('web/src/lib/log/wavelog.ts'), true);
  assert.equal(isScreenFile('web/src/lib/log/wavelog.test.ts'), false);
  assert.equal(isScreenFile('docs/guide/making-qsos.md'), true);
  assert.equal(isScreenFile('docs/bench.md'), false);
  assert.equal(isScreenFile('AGENTS.md'), false);
});

test('source prose skips comments, so an apostrophe in one opens no string', () => {
  const ts = "// the sequencer's settings; the log's QSOs\nconst a = 'Send it again; then export it.';\n/* it's; here's */";
  const found = lintText(sourceProse(ts, '.ts'), 'x', { screen: true }).map((f) => `${f.line}:${f.rule}`);
  assert.deepEqual(found, ['2:semicolon']);
  const svelte = "<script>\n  // Rx's list; Tx's list\n</script>\n<!-- don't; won't -->\n<p>Tx moved to 1500 Hz.</p>";
  assert.deepEqual(lintText(sourceProse(svelte, '.svelte'), 'x', { screen: true }), []);
  assert.equal(stripComments("a // b\nc").split('\n').length, 2);
  assert.equal(stripComments("const u = 'https://x'; // c"), "const u = 'https://x';     ");
});

const lengths = (text, ext = '.svelte') => lengthFindings(text, ext).map((f) => `${f.line}:${f.rule}`);
const subjects = (text, ext = '.svelte') => subjectFindings(text, ext).map((f) => `${f.line}:${f.rule}`);

test('counts words as runs that hold a letter or a digit', () => {
  assert.equal(countWords('Set the level for 4 to 5 ALC bars during Tune, no more.'), 13);
  assert.equal(countWords('wavelog.example · sends automatically'), 3);
  assert.equal(countWords(''), 0);
});

test('masks expressions and block tags, keeping line breaks', () => {
  assert.equal(maskExpressions('<p>a {b ? `x${c}y` : "}"} d</p>', () => 'N'), '<p>a N d</p>');
  assert.equal(maskExpressions('{#if a}\nb{/if}', (t) => (t.startsWith('{#') ? '<>' : '')).split('\n').length, 2);
});

test('flags a footer over 40 words and passes a sentence or two', () => {
  const foot =
    '<div>\n<p class="section-foot">Decodes addressed to this callsign show in red, and decodes from stations you have worked today on this band and mode show in grey. You need a callsign and a grid to transmit, and both are saved with each QSO you log, so check them before you start.</p>\n</div>';
  assert.deepEqual(lengths(foot), ['2:footer-length']);
  assert.deepEqual(lengths('<p class="section-foot">Test keying transmits for 1 s with no audio, so use low power into a dummy load.</p>'), []);
  assert.deepEqual(lengths('<p class="section-foot">Needed to transmit.</p>'), []);
  assert.deepEqual(lengths('<p class="section-foot err" role="alert">{gridError}</p>'), []);
  assert.deepEqual(lengths('<p class="section-foot">Set the level for <b>4 to 5 ALC bars</b> during Tune, no more.</p>'), []);
});

test('flags another program named in any string literal, and leaves comments and identifiers', () => {
  const programs = (text, ext = '.ts') => programFindings(text, ext).map((f) => `${f.line}:${f.rule}`);
  assert.deepEqual(programs("export const PRESETS = [\n  { id: 'full', label: 'WSJT-X', off: [] },\n];"), ['2:other-program']);
  assert.deepEqual(programs("// Tx1 repeats, as WSJT-X's Hound does.\nconst wsjtx = parse(text);"), []);
  assert.deepEqual(programs("<script>\n  const p = 'JTDX';\n</script>\n<p>Full</p>", '.svelte'), ['2:other-program']);
});

test('flags a footer that opens with a verb and no subject', () => {
  assert.deepEqual(lengths('<p class="section-foot">Uploads the spots your radio decodes.</p>'), ['1:footer-fragment']);
  assert.deepEqual(lengths('<p class="section-foot">Brings web SDR audio to RR73. Carries no passwords.</p>'), ['1:footer-fragment']);
  assert.deepEqual(lengths('<p class="section-foot">Tunes to the band’s dial.</p>'), ['1:footer-fragment']);
  assert.deepEqual(lengths('<p class="section-foot">Spots appear here after each slot ends.</p>'), []);
  assert.deepEqual(lengths('<p class="section-foot">Stations that report your signal appear here.</p>'), []);
  assert.deepEqual(lengths('<p class="section-foot">Set the level with the radio’s AGC on.</p>'), []);
  assert.deepEqual(lengths('<span class="row-sub">Keys the radio when audio starts</span>'), []);
});

test('flags a subtitle over 10 words, in markup, in expressions and in sub strings', () => {
  const long = 'Stations you have already worked today on this band and mode, in this activation or outside it, show with grey text and a solid edge';
  assert.deepEqual(lengths(`<span class="row-sub">${long}</span>`), ['1:subtitle-length']);
  assert.deepEqual(lengths('<span class="row-sub">Today on this band and mode</span>'), []);
  assert.deepEqual(lengths(`<span class="row-sub">{on ? '${long}' : 'Tx moves'}</span>`), ['1:subtitle-length']);
  assert.deepEqual(lengths(`const a = [\n  { title: 'Activations', sub: '${long}' },\n];`, '.ts'), ['2:subtitle-length']);
  assert.deepEqual(lengths("const a = [{ title: 'Cluster spots', sub: 'Spots from the DX cluster' }];", '.ts'), []);
});

test('subtitle length counts copy, measures the longest branch and leaves values out', () => {
  assert.deepEqual(lengths("<span class=\"row-sub\">Tested {utcHm(t)} UTC · {ok ? 'can read and write' : message}</span>"), []);
  assert.deepEqual(lengths('<span class="row-sub">{time} · {snr} dB · DT {dt} s · {hz} Hz</span>'), []);
  assert.deepEqual(lengths('<span class="row-sub">{#if a}Not checked yet{:else}Passed at {t}{/if}</span>'), []);
  assert.deepEqual(lengths('<span class="row-sub">{#if a}Not checked yet, so start audio with the chime on and run Tune{:else}Passed{/if}</span>'), ['1:subtitle-length']);
  assert.deepEqual(lengths('<span class="row-title">Send edits to QSOs already sent to any destination</span>'), []);
});

test('flags a subtitle written as a sentence or opening with You', () => {
  assert.deepEqual(lengths('<span class="row-sub">The chime keys the radio when audio starts.</span>'), ['1:subtitle-sentence']);
  assert.deepEqual(lengths("<span class=\"row-sub\">{on ? 'Off while CAT keys the radio' : 'Reloading stops the audio.'}</span>"), ['1:subtitle-sentence']);
  assert.deepEqual(lengths("const a = [{ key: 'focus', title: 'Focus mode on', sub: 'Otherwise iOS sounds can key the radio.' }];", '.ts'), ['1:subtitle-sentence']);
  assert.deepEqual(lengths('<span class="row-sub">You still transmit on your radio</span>'), ['1:subtitle-you']);
  assert.deepEqual(lengths('<span class="row-sub">Tx stays on the radio</span>'), []);
  assert.deepEqual(lengths("<span class=\"row-sub\">Tested {utcHm(t)} UTC · {ok ? 'can read and write' : message}</span>"), []);
  // Computed text is a value: status and error text follow their own rules.
  assert.deepEqual(lengths('<span class="row-sub">{keyingText}</span>'), []);
});

test('flags a sentence that opens with a verb and no subject, anywhere in an interface string', () => {
  const frags = (text, ext = '.svelte') => fragmentFindings(text, ext).map((f) => `${f.line}:${f.rule}`);
  assert.deepEqual(frags('<span class="row-sub">Keys the radio when audio starts</span>'), ['1:subjectless']);
  assert.deepEqual(frags("<script>\n  const s = ok ? 'Stays on while audio runs' : 'Off';\n</script>"), ['2:subjectless']);
  assert.deepEqual(frags("const r = () => 'Needs a relay';", '.ts'), ['1:subjectless']);
  assert.deepEqual(frags("const s = 'Needs Key the radio with CAT';", '.ts'), ['1:subjectless']);
  assert.deepEqual(frags("const s = 'The screen follows Auto-Lock, so set it to Never. Follows the system’s settings otherwise.';", '.ts'), ['1:subjectless']);
  assert.deepEqual(frags('<span class="row-sub">The chime keys the radio when audio starts.</span>'), []);
  assert.deepEqual(frags('<span class="row-title">Callsigns on the waterfall</span>'), []);
  assert.deepEqual(frags('<button aria-label="Dismiss the notice">x</button>'), []);
  assert.deepEqual(frags('<p>Spots appear here after each slot ends.</p>'), []);
  assert.deepEqual(frags('<p>Activations you start appear here.</p>'), []);
});

test('flags a 1- or 2-word sentence stacked against another', () => {
  const frags = (text, ext = '.svelte') => fragmentFindings(text, ext).map((f) => `${f.line}:${f.rule}`);
  assert.equal(stackedFragment('Keeps settings and QSOs. Audio stops.'), 'Audio stops.');
  assert.equal(stackedFragment('Simulated stations. No radio needed.'), 'Simulated stations.');
  assert.equal(stackedFragment('No connection. Send when the phone is online.'), 'No connection.');
  assert.equal(stackedFragment('Your settings and QSOs stay, but the audio stops.'), null);
  assert.equal(stackedFragment('Audio did not start. Start audio again.'), null);
  // Values, abbreviations and names are not fragments.
  assert.equal(stackedFragment('Logged {call}. Undo.'.replace('Undo.', '{undo}')), null);
  assert.equal(stackedFragment('Fed. Rep. of Germany'), null);
  assert.equal(stackedFragment('US Virgin Is.'), null);
  assert.equal(stackedFragment('Copied'), null);
  assert.deepEqual(frags("const s = 'Installs any update. Audio stops.';", '.ts'), ['1:subjectless', '1:stacked-fragment']);
  assert.deepEqual(frags('<p class="note">Choosing a message sends it next.\nTx6 keeps its text. Done now.</p>'), ['1:stacked-fragment']);
  // An aria-label may name a state, then the action.
  assert.deepEqual(frags('<a aria-label="{Device} clock {off}. Open Timing" href="x">Clock</a>'), []);
});

test('flags RR73 opening a sentence in the views, and passes RR73 as a message', () => {
  assert.deepEqual(subjects('<p class="section-foot">RR73 is free software under the MIT licence.</p>'), ['1:rr73-subject']);
  assert.deepEqual(subjects('<p>Every QSO stays. RR73 records which copies arrived.</p>'), ['1:rr73-subject']);
  assert.deepEqual(subjects('<span>Off: RR73 sends nothing to Wavelog.</span>'), ['1:rr73-subject']);
  assert.deepEqual(subjects("<script>\n  const s = 'RR73 can’t see this setting.';\n</script>"), ['2:rr73-subject']);
  assert.deepEqual(subjects("<script>\n  // RR73 never allows unattended operation.\n</script>\n<p>Shows after you transmit</p>"), []);
  assert.deepEqual(subjects("<p>Tx4 sends RR73 or RRR. Shows after RR73 transmits.</p>{#each ['RR73', 'RRR'] as a (a)}<b>{a}</b>{/each}"), []);
  assert.deepEqual(subjects("<script>const s = 'RR73 or 73 to another station';</script><p>JA8HCE VK2AXN RR73</p>"), []);
  assert.equal(isViewFile('web/src/views/Settings.svelte'), true);
  assert.equal(isViewFile('web/src/ui/BandSheet.svelte'), false);
  assert.equal(isViewFile('web/src/views/x.test.ts'), false);
});

test('interface sources flag reassurance and plans, and the changelog may quote them', () => {
  const source = (text) => lintText(text, 'x', { screen: true, source: true }).map((f) => `${f.level}:${f.rule}`);
  assert.deepEqual(source('Create a key in Wavelog. The key stays on this phone.'), ['error:reassurance']);
  assert.deepEqual(source('The relay never receives passwords for other services.'), ['error:reassurance']);
  assert.deepEqual(source('Uploads the spots your radio decodes, as WSJT-X does.'), ['error:other-program']);
  assert.deepEqual(source('Decodes take WSJT-X’s colours, in its order.'), ['error:other-program']);
  assert.deepEqual(screen('Off, Tx turns off once the QSO ends, as WSJT-X does with Disable Tx after sending 73.'), ['error:other-program']);
  assert.deepEqual(lintText('The decoder finds 95 % of the messages WSJT-X decodes.', 'docs/bench.md'), []);
  assert.deepEqual(source('It is planned and not built yet.'), ['error:planned']);
  assert.deepEqual(source('The 7 QSOs stay on this phone.'), []);
  assert.deepEqual(screen('Relay is planned. The key stays on this phone.'), []);
});

test('markup text around an expression is prose too', () => {
  const found = lintText(sourceProse('<p>Peak {peak} dBFS. Simply aim for the green zone.</p>', '.svelte'), 'x').map((f) => f.rule);
  assert.deepEqual(found, ['filler']);
});

test('holds status line notices to 6 words of copy with no full stop', () => {
  const status = (text) => statusFindings(text).map((f) => `${f.line}:${f.rule}`);
  assert.deepEqual(status("txSet: (hz) => `Tx set to ${hz} Hz`,"), []);
  assert.deepEqual(status("noReply: (call) => `No reply from ${call} · not logged`,"), []);
  assert.deepEqual(status("txSet: (hz) => `Tx moved to ${hz} Hz, the quietest ${w} Hz in the last slots.`,"), ['1:status-length', '1:status-stop']);
  assert.deepEqual(status("audio: 'Tx stopped because the audio stopped. The QSO keeps its place.',"), ['1:status-length', '1:status-stop']);
  assert.deepEqual(status("noCall: 'No callsign to call.',"), ['1:status-stop']);
  // Comments and values are not copy.
  assert.deepEqual(status("/** A very long comment that says far more than six words. */\nx: `${a} ${b} ${c}`,"), []);
});
