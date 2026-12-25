<script lang="ts">
  /**
   * The bottom bar, one height in every state. A status line says what is on air or goes next and
   * when, with the watchdog on the right; while calling CQ, answering or in a QSO a step row shows
   * the progress (CQ has its own steps), and its space stays reserved otherwise. Idle, the line
   * gives the Tx and Rx frequencies and the slot RR73 transmits in. Under them, one row of buttons
   * from data (BarButtons): Tx, CQ, Hunt, the ••• menu (BarMenu) and Halt. The Tx button
   * carries the state: Tx off in grey, Tx on in a light accent tint, and On air in solid red with a
   * blinking dot; solid fills mean an active CQ (blue), Hunt (green) or a transmission (red). Every
   * button acts on the first tap. Halt is always there, always enabled, a red outline.
   *
   * Larger windows (lib/app/layout.svelte.ts) place the same parts differently. `panel`, regular
   * width: a 336 pt column on the right with the status, the steps, Tx1 to Tx6 (a click sends one
   * next; Edit opens the messages sheet, which leaves •••), the buttons at their own widths and
   * Halt, 304 x 64 pt, the largest control. `bottom`, regular width taller than wide: a bar along
   * the bottom with Halt 240 x 64 pt on the right. `side`, a phone on its side or a small window
   * wider than tall: the column under the waterfall, with Halt across it.
   */
  import BarButtons, { type BarButton } from './BarButtons.svelte';
  import BarMenu, { type BarMenuItem, type MenuAt } from './BarMenu.svelte';
  import { kmText, signed } from '../lib/clock/format';
  import { bare, parseExchange } from '../lib/qso/messages';
  import { gridPath } from '../lib/reference/grid';
  import { notReady, type HuntOrder, type QueueOrder } from '../lib/qso/sequencer';
  import { barText, houndText, huntText, patterns, runTally, watchdogText } from '../lib/qso/view';
  import { txNums } from '../lib/qso/messages';
  import { messages } from '../lib/qso/sequencer';
  import { layout } from '../lib/app/layout.svelte';
  import { active, barSteps, txButton } from '../lib/operate/bar';
  import { knownGrid } from '../lib/state/grids';
  import { clock } from '../lib/state/now.svelte';
  import { settings, updateSettings } from '../lib/state/settings.svelte';
  import { callCq, chooseNext, endQso, houndOn, qso, runRate, setHound, setHunt, setRun, setStopAfter, setTxEnabled } from '../lib/state/qso.svelte';
  import { halt, startTune, tx } from '../lib/state/station.svelte';
  import { practice } from '../lib/state/practice.svelte';
  import { scenarioIn, scenariosIn } from '../lib/practice/scenarios';
  import ScenarioSheet from './ScenarioSheet.svelte';
  import CallSheet from './CallSheet.svelte';
  import { showNight } from '../lib/state/night.svelte';
  import { utcNow } from '../lib/clock/utc';

  type Variant = 'phone' | 'panel' | 'bottom' | 'side';
  let {
    onmessages,
    onfindclear,
    onclear,
    onsave,
    variant = 'phone',
  }: { onmessages: () => void; onfindclear: () => void; onclear: () => void; onsave: () => void; variant?: Variant } = $props();

  /** The panel lists Tx1 to Tx6; elsewhere they are in the messages sheet, from •••. */
  const listed = $derived(variant === 'panel');
  const all = $derived(listed ? messages(qso.st) : null);
  /** What the messages will look like, before a station is chosen. */
  const shapes = $derived(listed && !qso.st.partner ? patterns(qso.st) : null);

  const st = $derived(qso.st);
  const onAir = $derived(qso.onAir);
  const notice = $derived(qso.notice && clock.ms - qso.notice.atMs < 20_000 ? qso.notice : null);
  const blocked = $derived(st.phase !== 'idle' || st.hunt ? notReady(st) : null);
  const text = $derived(barText(st));
  const hunting = $derived(huntText(st));
  const hounding = $derived(houndText(st));
  /** CQ is on until a station is called by hand or Hunt starts. */
  const cqOn = $derived(st.phase === 'cq' && !st.hunt);
  const running = $derived(cqOn && st.config.run);
  const stepList = $derived(active(st) && !tx.tuning ? barSteps(st) : []);
  const tuneLeft = $derived(Math.max(0, Math.ceil((tx.endsAtMs - (clock.ms - utcNow() + performance.now())) / 1000)));
  const aside = $derived.by(() => {
    if (tx.tuning) return `${tuneLeft} s`;
    const wd = watchdogText(st, clock.ms);
    const tally = running ? runTally(runRate(clock.ms)) : null;
    return tally ? `${tally} · ${wd.replace('Watchdog ', '')}` : wd;
  });

  // A selected decode, while idle: who it is and how to call.
  const sel = $derived(qso.selected);
  const selCall = $derived.by(() => {
    if (!sel) return null;
    const ex = parseExchange(sel.decode.text);
    const me = st.config.myCall.toUpperCase();
    if (ex.kind === 'cq') return ex.from;
    if (ex.to && bare(ex.to) === me) return ex.from;
    if (ex.from && bare(ex.from) === me) return ex.to;
    return ex.from ?? ex.to;
  });
  const selLine = $derived.by(() => {
    if (!sel || !selCall) return null;
    const ex = parseExchange(sel.decode.text);
    const grid = knownGrid(selCall, ex.from === selCall ? ex.grid : null);
    const p = grid && settings.grid ? gridPath(settings.grid, grid) : null;
    const where = p ? `${grid} · ${kmText(p.km)}` : (grid ?? `${signed(Math.round(sel.decode.snr_db))} dB`);
    return `${bare(selCall)} · ${where}`;
  });

  const slotName = (p: 'even' | 'odd') => (p === 'even' ? '1st (Even)' : '2nd (Odd)');

  /** The status line: the text and the right-hand note. Idle, it is grey and gives the frequencies. */
  const line = $derived.by((): { text: string; aside: string; idle?: boolean } => {
    if (tx.tuning) return { text: `Tune · ${settings.txHz} Hz`, aside };
    if (onAir) return { text: `Tx${onAir.tx} · ${onAir.text}`, aside };
    if (notice) return { text: notice.text, aside: st.phase === 'idle' && !st.hunt ? '' : aside };
    if (blocked) return { text: blocked, aside };
    if (hunting) return { text: hunting, aside };
    if (hounding && st.partner) return { text: hounding, aside };
    if (text) return { text, aside };
    if (selLine) return { text: selLine, aside: layout.pointer === 'mouse' ? 'Double-click to call' : 'Double-tap to call' };
    if (hounding) return { text: hounding, aside };
    return { text: `Tx ${settings.txHz} Hz · Rx ${settings.rxHz} Hz`, aside: slotName(settings.cqParity), idle: true };
  });

  // The floating notices (App.svelte) sit above this bar; 0 while Operate is hidden, and beside
  // a panel or a column, which leave the bottom edge to the list.
  let barH = $state(0);
  /** The panel has room for one message, pt: --rr-panel-tall (tokens.css) less 5 messages, and less the steps outside a QSO. */
  const listFits = $derived(barH === 0 || barH >= (stepList.length ? 362 : 328));
  let msgsEl: HTMLDivElement | undefined = $state();
  // In a short window the list scrolls, so the message in turn is brought into view.
  $effect(() => {
    const row = st.current === null ? undefined : (msgsEl?.children[txNums(st.config.mode).indexOf(st.current)] as HTMLElement | undefined);
    if (!msgsEl || !row || !barH) return;
    const top = row.offsetTop - msgsEl.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < msgsEl.scrollTop) msgsEl.scrollTop = top;
    else if (bottom > msgsEl.scrollTop + msgsEl.clientHeight) msgsEl.scrollTop = bottom - msgsEl.clientHeight;
  });
  $effect(() => {
    document.documentElement.style.setProperty('--rr-bar-h', `${variant === 'phone' || variant === 'bottom' ? barH : 0}px`);
    return () => document.documentElement.style.removeProperty('--rr-bar-h');
  });

  /** ••• and the lists of choices that open from it. */
  let menu = $state<'more' | 'answer' | 'hunt' | null>(null);
  /** The item a list of choices opened from, focused on the way back. */
  let menuFrom = $state<string | null>(null);
  let scenarioOpen = $state(false);
  let callOpen = $state(false);
  let barEl: HTMLElement;
  let dockEl: HTMLDivElement | undefined = $state();
  /** Larger windows: where the menu sits, fixed to the window so the panel's edges cannot clip it. */
  let menuAt = $state<MenuAt | null>(null);

  const ORDERS: { id: QueueOrder; label: string }[] = [
    { id: 'first', label: 'First' },
    { id: 'strongest', label: 'Strongest' },
    { id: 'weakest', label: 'Weakest' },
    { id: 'farthest', label: 'Farthest' },
    { id: 'new', label: 'New' },
  ];

  const HUNT_ORDERS: { id: HuntOrder; label: string }[] = [
    { id: 'unworked', label: 'Not worked' },
    { id: 'strongest', label: 'Strongest' },
    { id: 'newest', label: 'Newest' },
    { id: 'farthest', label: 'Farthest' },
    { id: 'new', label: 'New call' },
  ];

  function openMenu() {
    const r = variant !== 'phone' ? dockEl?.getBoundingClientRect() : undefined;
    menuAt = r ? { bottom: window.innerHeight - r.top, right: window.innerWidth - r.right } : null;
    menuFrom = null;
    menu = 'more';
  }

  function closeMenu(focus: boolean) {
    if (!menu) return;
    menu = null;
    if (focus) barEl?.querySelector<HTMLButtonElement>('[data-id=more]')?.focus();
  }

  /** Back to ••• from a list of choices, on the item that opened it. */
  function backToMore() {
    menuFrom = menu;
    menu = 'more';
  }

  const onOff = (on: boolean) => (on ? 'On' : 'Off');

  /** ••• in groups: the QSO under way, actions, how CQ and Hunt work, practice, and the display. */
  const moreItems = $derived.by((): BarMenuItem[] => {
    const groups: BarMenuItem[][] = [
      [
        ...(running || st.hunt ? [{ id: 'stop', label: 'Stop after this QSO', toggle: true, checked: st.stopAfter, onclick: () => setStopAfter(!st.stopAfter) }] : []),
        ...(st.phase !== 'idle' || st.partner ? [{ id: 'end', label: 'End QSO', onclick: endQso }] : []),
      ],
      [
        { id: 'call', label: 'Call a station', onclick: () => (callOpen = true) },
        ...(listed ? [] : [{ id: 'messages', label: 'Edit messages', onclick: onmessages }]),
        { id: 'clear-tx', label: 'Find clear Tx', onclick: onfindclear },
        { id: 'tune', label: 'Tune for 10 s', onclick: () => startTune() },
      ],
      [
        { id: 'repeat', label: 'Repeat CQ', toggle: true, checked: settings.run, value: onOff(settings.run), onclick: () => setRun(!settings.run) },
        { id: 'answer', label: 'Answer order', value: ORDERS.find((o) => o.id === settings.queueOrder)?.label ?? ORDERS[0].label, opens: true, onclick: () => (menu = 'answer') },
        { id: 'hunt', label: 'Hunt order', value: HUNT_ORDERS.find((o) => o.id === settings.huntOrder)?.label ?? HUNT_ORDERS[0].label, opens: true, onclick: () => (menu = 'hunt') },
        { id: 'dupes', label: 'Work dupes', toggle: true, checked: settings.workDupes, value: onOff(settings.workDupes), onclick: () => void updateSettings({ workDupes: !settings.workDupes }) },
        { id: 'parity', label: 'Transmit in', value: slotName(settings.cqParity), stay: true, onclick: () => void updateSettings({ cqParity: settings.cqParity === 'even' ? 'odd' : 'even' }) },
        ...(settings.mode === 'FT8' ? [{ id: 'hound', label: 'Hound', toggle: true, checked: houndOn(), value: onOff(houndOn()), onclick: () => setHound(!houndOn()) }] : []),
      ],
      practice.on ? [{ id: 'scenario', label: 'Practice scenario', value: scenariosIn(settings.mode).find((s) => s.id === scenarioIn(practice.scenario, settings.mode))?.name, onclick: () => (scenarioOpen = true) }] : [],
      [
        { id: 'night', label: 'Night display', onclick: () => showNight() },
        { id: 'save', label: 'Save slot', onclick: onsave },
        { id: 'clear', label: 'Clear decodes', onclick: onclear },
      ],
    ];
    const shown = groups.filter((g) => g.length);
    return shown.flatMap((g, i) => g.map((item, j) => (j === g.length - 1 && i < shown.length - 1 ? { ...item, gap: true } : item)));
  });

  const answerItems: BarMenuItem[] = $derived(ORDERS.map((o) => ({ id: o.id, label: o.label, checked: o.id === settings.queueOrder, stay: true, onclick: () => (void updateSettings({ queueOrder: o.id }), backToMore()) })));
  const huntItems: BarMenuItem[] = $derived(HUNT_ORDERS.map((o) => ({ id: o.id, label: o.label, checked: o.id === settings.huntOrder, stay: true, onclick: () => (void updateSettings({ huntOrder: o.id }), backToMore()) })));

  const txb = $derived(txButton(st.txEnabled, !!onAir || tx.tuning));
  const buttons: BarButton[] = $derived([
    { id: 'tx', label: txb.label, tone: txb.look === 'off' ? 'plain' : txb.look === 'on' ? 'soft' : 'air', pressed: st.txEnabled, dot: txb.look === 'air' ? 'blink' : 'still', onclick: () => setTxEnabled(!st.txEnabled) },
    { id: 'cq', label: 'CQ', tone: cqOn ? 'selected' : 'plain', pressed: cqOn, onclick: callCq },
    { id: 'hunt', label: 'Hunt', tone: st.hunt ? 'run' : 'plain', pressed: st.hunt, onclick: () => setHunt(!st.hunt) },
    { id: 'more', label: 'More', icon: 'more', menu: { open: menu !== null }, onclick: () => (menu ? closeMenu(true) : openMenu()) },
    { id: 'halt', label: 'Halt', tone: 'halt', grow: true, kbd: variant === 'panel' && layout.pointer === 'mouse' ? 'esc' : undefined, onclick: () => halt() },
  ]);
</script>

<section class="bar {variant}" aria-label="Transmit" bind:this={barEl} bind:offsetHeight={barH}>
  {#if variant === 'panel'}<h2 class="head">Transmit</h2>{/if}
  <div class="status" class:idle={line.idle} role="status">
    <span class="msg">{line.text}</span>
    {#if line.aside}<span class="aside">{line.aside}</span>{/if}
  </div>
  {#if stepList.length}
    <ol class="steps" aria-label="QSO progress">
      {#each stepList as s, i (i)}
        <li class="step {s.state}"><i></i><span>{s.label}</span></li>
      {/each}
    </ol>
  {:else}
    <div class="steps" aria-hidden="true"></div>
  {/if}
  {#if all}
    <div class="head">
      <h2 id="tx-messages">Messages</h2>
      <button class="edit" onclick={onmessages}>Edit messages</button>
    </div>
    <div class="msgs" class:gone={!listFits} role="radiogroup" aria-labelledby="tx-messages" bind:this={msgsEl}>
      {#each txNums(st.config.mode) as n (n)}
        <button
          class="m"
          class:cur={st.current === n && (st.txEnabled || !!onAir)}
          role="radio"
          aria-checked={st.current === n}
          aria-label="Tx{n}: {all[n] || 'no station chosen'}"
          disabled={!all[n]}
          onclick={() => chooseNext(n)}
        >
          <small aria-hidden="true">Tx{n}</small>
          {#if all[n]}<span class="t" aria-hidden="true">{all[n]}</span>{:else}<span class="ph" aria-hidden="true">{shapes?.[n] ?? ''}</span>{/if}
        </button>
      {/each}
    </div>
    <span class="grow"></span>
  {/if}
  <div class="dock" bind:this={dockEl}>
  <BarButtons {buttons} {variant} />
  {#if menu === 'more'}
    <BarMenu label="More" items={moreItems} at={menuAt} focus={menuFrom} onclose={closeMenu} />
  {:else if menu === 'answer'}
    <BarMenu label="Answer order" items={answerItems} at={menuAt} onback={backToMore} onclose={closeMenu} />
  {:else if menu === 'hunt'}
    <BarMenu label="Hunt order" items={huntItems} at={menuAt} onback={backToMore} onclose={closeMenu} />
  {/if}
  </div>
</section>

<ScenarioSheet bind:open={scenarioOpen} />
<CallSheet bind:open={callOpen} />

<svelte:window onkeydown={(e) => menu && e.key === 'Escape' && closeMenu(true)} />

<style>
  .bar {
    position: relative;
    z-index: 3;
    flex: none;
    padding: var(--rr-space-1) calc(var(--rr-space-3) + var(--rr-safe-right)) 0 calc(var(--rr-space-3) + var(--rr-safe-left));
    background: var(--rr-dock);
    box-shadow: 0 calc(-1 * var(--rr-hairline)) 0 var(--rr-sep);
  }

  .status {
    display: flex;
    gap: var(--rr-space-2);
    align-items: center;
    height: 20px;
    white-space: nowrap;
  }

  .msg {
    min-width: 0;
    overflow: hidden;
    font-size: var(--rr-text-row);
    font-weight: var(--rr-weight-semibold);
    text-overflow: ellipsis;
  }

  .aside {
    flex: none;
    margin-left: auto;
    font-size: var(--rr-text-caption);
    color: var(--rr-label2);
    font-variant-numeric: tabular-nums;
  }

  /* Idle: the frequencies in grey, so an event stands out when it comes. */
  .idle .msg {
    font-weight: var(--rr-weight-regular);
    color: var(--rr-label2);
    font-variant-numeric: tabular-nums;
  }

  /* Always 18 pt, empty while idle, so the bar keeps its height. */
  .steps {
    display: flex;
    gap: var(--rr-space-1-5);
    height: 18px;
    margin: 0;
    padding: var(--rr-space-px) 0 0;
    list-style: none;
  }

  /* Caption 2 at its 13 pt leading, so descenders show: 1 + 3 + 1 + 13 pt fill the 18 pt row. */
  .step {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--rr-space-px);
    min-width: 0;
    font-size: var(--rr-text-axis);
    line-height: var(--rr-leading-tag);
    color: var(--rr-label3);
  }

  .step i {
    height: 3px;
    border-radius: 2px;
    background: var(--rr-fill2);
  }

  .step span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .step.done i {
    background: var(--rr-accent-fill);
  }

  .step.now {
    font-weight: var(--rr-weight-bold);
    color: var(--rr-tx-text);
  }

  .step.now i {
    background: var(--rr-tx);
  }

  /* The phone: the buttons and the menu belong to the bar itself. */
  .dock {
    display: contents;
  }

  /* Larger windows: the menu opens over the buttons. */
  .panel .dock,
  .bottom .dock,
  .side .dock {
    position: relative;
    display: block;
  }

  .panel .status,
  .bottom .status,
  .side .status {
    height: auto;
    min-height: var(--rr-leading-row);
  }

  .panel .msg,
  .bottom .msg,
  .side .msg {
    font-family: var(--rr-mono);
    font-weight: var(--rr-weight-medium);
    line-height: var(--rr-leading-row);
    letter-spacing: 0;
  }

  .panel .aside,
  .bottom .aside {
    font-size: var(--rr-text-foot);
  }

  /* The column is narrow: a note that doesn't fit beside the line wraps out of sight, and the line stays whole. */
  .side .status {
    flex-wrap: wrap;
    height: var(--rr-leading-row);
    overflow: hidden;
  }

  .side .msg {
    max-width: 100%;
  }

  .panel .steps,
  .bottom .steps,
  .side .steps {
    gap: var(--rr-space-1-5);
    height: auto;
    min-height: var(--rr-steps-tall);
  }

  .panel .step,
  .bottom .step,
  .side .step {
    gap: var(--rr-space-1);
    font-size: var(--rr-text-foot);
    line-height: var(--rr-leading-foot);
  }

  .panel .step i,
  .bottom .step i,
  .side .step i {
    height: var(--rr-mark-bar);
  }

  .panel .step.done,
  .bottom .step.done,
  .side .step.done {
    color: var(--rr-label2);
  }

  /* Regular width: the transmit panel on the right, Halt at its foot. */
  .panel {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--rr-space-3);
    min-height: 0;
    overflow: hidden;
    padding: var(--rr-space-3) calc(var(--rr-space-4) + var(--rr-safe-right)) var(--rr-space-4) var(--rr-space-4);
    background: var(--rr-bg);
    box-shadow: inset var(--rr-hairline) 0 0 var(--rr-sep-strong);
  }

  /* In a short window the messages give way; the status and the steps under way keep their height. */
  .panel .status {
    flex: none;
    flex-direction: column;
    gap: var(--rr-space-1);
    align-items: flex-start;
  }

  .panel .steps {
    flex: none;
  }

  /* With no QSO, the steps' empty row gives its height to the messages first. */
  .panel .steps[aria-hidden] {
    flex: 0 9999 var(--rr-steps-tall);
    min-height: 0;
  }

  .panel .msg {
    max-width: 100%;
  }

  .panel .aside {
    margin-left: 0;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: var(--rr-leading-foot);
    font-size: var(--rr-text-foot);
    font-weight: var(--rr-weight-semibold);
    line-height: var(--rr-leading-foot);
    color: var(--rr-label2);
  }

  .head h2 {
    font: inherit;
  }

  /* A text button, 44 pt high, that reaches over the header's line. */
  .edit {
    min-height: var(--rr-tap);
    margin: calc((var(--rr-leading-foot) - var(--rr-tap)) / 2) calc(-1 * var(--rr-space-2));
    padding: 0 var(--rr-space-2);
    color: var(--rr-accent);
    font-size: var(--rr-text-sub);
    font-weight: var(--rr-weight-regular);
  }

  /* In a short window the messages scroll, so the buttons and Halt stay whole. */
  .msgs {
    flex: 0 1 auto;
    min-height: 0;
    overflow: hidden auto;
    border-radius: var(--rr-radius-l);
    background: var(--rr-surface);
  }

  .gone {
    display: none;
  }

  .m {
    display: flex;
    gap: var(--rr-space-3);
    align-items: center;
    width: 100%;
    height: var(--rr-message-row);
    padding: 0 var(--rr-space-3);
    box-shadow: inset 0 calc(-1 * var(--rr-hairline)) 0 var(--rr-sep);
    font-family: var(--rr-mono);
    font-size: var(--rr-text-row);
    font-weight: var(--rr-weight-medium);
    letter-spacing: 0;
    text-align: left;
    white-space: nowrap;
  }

  .m:last-child {
    box-shadow: none;
  }

  .m small {
    flex: none;
    width: var(--rr-kbd);
    font-family: var(--rr-sans);
    font-size: var(--rr-text-caption);
    font-weight: var(--rr-weight-semibold);
    color: var(--rr-label2);
  }

  .m .t {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m .ph {
    font-weight: var(--rr-weight-regular);
    color: var(--rr-label3);
  }

  .m[aria-checked='true'] small {
    color: var(--rr-accent);
  }

  .m.cur {
    background: var(--rr-tx-soft);
    color: var(--rr-tx-text);
  }

  .m.cur small {
    color: var(--rr-tx-text);
  }

  .m:focus-visible {
    outline: 2px solid var(--rr-accent);
    outline-offset: -2px;
  }

  @media (hover: hover) {
    .m:not(:disabled, .cur):hover {
      background: var(--rr-fill3);
    }
  }

  .grow {
    flex: 1;
  }

  /* Regular width, taller than wide: a bar along the bottom. */
  .bottom {
    display: flex;
    flex-direction: column;
    gap: var(--rr-space-2);
    padding: var(--rr-space-2) calc(var(--rr-space-4) + var(--rr-safe-right)) var(--rr-space-3) calc(var(--rr-space-4) + var(--rr-safe-left));
  }

  .bottom .steps {
    max-width: var(--rr-steps-wide);
  }

  /* A phone on its side: the column under the waterfall. */
  .side {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--rr-space-2);
    justify-content: flex-end;
    padding: var(--rr-space-2) calc(var(--rr-space-3) + var(--rr-safe-right)) var(--rr-space-2) var(--rr-space-3);
    box-shadow: inset var(--rr-hairline) 0 0 var(--rr-sep-strong);
  }
</style>
