<script lang="ts">
  /**
   * The log: every QSO on this phone by UTC day, the To do list (not sent, waiting, refused and changed
   * QSOs and files not yet submitted) and the activations with their files. Export ADIF shares
   * what is shown.
   *
   * The search (lib/log/search.ts) narrows every view and the export. Statistics gives what it
   * found in numbers (LogStats), a tap in which narrows the search further: a screen of its own on
   * a phone (#/log/stats).
   *
   * Beside the list (compact height and regular width) a QSO opens in the detail pane on the
   * right (QsoEditor) instead of the sheet, and the pane holds Statistics while none is open; in
   * regular width the list column carries the large title and its bar buttons, as the tabs replace
   * the way back to Operate.
   */
  import LogStats from '../ui/LogStats.svelte';
  import QsoEditor from '../ui/QsoEditor.svelte';
  import { layout, split } from '../lib/app/layout.svelte';
  import { qsoPane } from '../lib/log/editor-pane.svelte';
  import ActivationCard from '../ui/ActivationCard.svelte';
  import Icon from '../ui/Icon.svelte';
  import KeepLogRow from '../ui/KeepLogRow.svelte';
  import { practice } from '../lib/state/practice.svelte';
  import BackLink from '../ui/BackLink.svelte';
  import QsoRow from '../ui/QsoRow.svelte';
  import StationSheet from '../ui/StationSheet.svelte';
  import { go, href, route } from '../lib/app/router.svelte';
  import { buildExport, shareFile } from '../lib/log/files';
  import SendBar from '../ui/SendBar.svelte';
  import { closeEditor, log, markQsoHandled, openEditor, retryQso } from '../lib/log/log.svelte';
  import { utcDayStart } from '../lib/log/activation';
  import { addWord, logSearch } from '../lib/log/search';
  import { placeOf } from '../lib/log/stats';
  import { activationFiles, groupByDay, todoQsos } from '../lib/log/view';
  import type { LedgerEntry, Qso } from '../lib/log/types';
  import { features } from '../lib/state/features.svelte';
  import { clock } from '../lib/state/now.svelte';
  import { settings } from '../lib/state/settings.svelte';
  import { storageWaiting } from '../lib/state/storage.svelte';
  import { reference } from '../lib/reference';
  import { utcNow } from '../lib/clock/utc';

  type View = 'all' | 'todo' | 'activations';
  const PAGE = 100;

  let view = $state<View>(route.path[1] === 'todo' || (route.path[1] === 'activations' && features.activations) ? route.path[1] : 'all');
  let query = $state('');
  let shown = $state(PAGE);
  let stationOpen = $state(false);
  let stationQso = $state<Qso | null>(null);
  let status = $state('');

  // Each QSO's country, from the country file by callsign, once it has loaded.
  let countries = $state.raw(reference.loadedCountries());
  if (!reference.loadedCountries()) void reference.warm().then(() => (countries = reference.loadedCountries()));
  const countryOf = $derived.by(() => {
    const file = countries;
    return (call: string): string | null => placeOf(file, call)?.name ?? null;
  });

  const matches = $derived(logSearch(query, countryOf));
  const found = $derived(query.trim() ? log.live.filter(matches) : log.live);
  /** The labels Today and Yesterday change once a day. */
  const today = $derived(utcDayStart(clock.ms));
  const groups = $derived(groupByDay(found.slice(0, shown), today));
  const todo = $derived(todoQsos(log.qsos, log.index, log.facts).filter(matches));
  // Activation files are part of Activations (Settings › Optional features).
  const fileActivations = $derived(features.activations ? log.activations.filter((a) => activationFiles(a, log.qsos, log.index, log.facts).some((f) => f.state !== 'submitted')) : []);
  const todoCount = $derived(todo.length + fileActivations.reduce((n, a) => n + activationFiles(a, log.qsos, log.index, log.facts).filter((f) => f.state !== 'submitted').length, 0));
  const activations = $derived(
    log.activations.filter((a) => !query.trim() || a.refs.some((r) => r.ref.includes(query.trim().toUpperCase())) || log.live.some((q) => q.activationId === a.id && matches(q))),
  );

  const views = $derived<{ id: View; label: string }[]>([
    { id: 'all', label: 'All' },
    { id: 'todo', label: 'To do' },
    ...(features.activations ? [{ id: 'activations' as const, label: 'Activations' }] : []),
  ]);
  // Turning Activations off while its view shows goes back to All.
  $effect(() => {
    if (view === 'activations' && !features.activations) view = 'all';
  });

  function fix(qso: Qso, e: LedgerEntry) {
    if (e.state === 'changed') return void markQsoHandled(qso.id, e.destinationId);
    const kind = e.refusal?.fix;
    if (kind === 'resend') return void retryQso(qso.id, e.destinationId);
    if (kind === 'edit-qso') return openEditor(qso.id);
    if (kind === 'wavelog-station' && log.wavelog.stations.length) {
      stationQso = qso;
      stationOpen = true;
      return;
    }
    go('settings', 'logging', 'wavelog');
  }

  /** Exports what the current view shows, built before the share sheet opens. */
  async function exportAdif() {
    const list = view === 'todo' ? todo.filter((q) => q.deletedAt === null) : view === 'activations' ? log.live.filter((q) => q.activationId !== null && matches(q)) : found;
    const file = buildExport(list, settings.callsign, { programVersion: __APP_VERSION__, now: utcNow() });
    const r = await shareFile(file);
    status = r.kind === 'downloaded' ? `Downloaded ${file.name}` : r.kind === 'shared' ? `Shared ${file.name}` : '';
  }

  // Beside the list, the QSO opens in the pane: the sheet stays closed while the Log shows. The
  // QSO in the pane closes with it, so the sheet does not open in its place on another screen.
  $effect(() => {
    if (!split()) return;
    qsoPane.shown = true;
    return () => {
      if (log.editor.open) closeEditor();
      qsoPane.shown = false;
    };
  });
  const opened = $derived(split() && log.editor.open ? log.editor.qsoId : undefined);
  const title = $derived(practice.on ? 'Practice log' : 'Log');

  const number = (n: number) => n.toLocaleString('en-GB');
  const count = $derived(query.trim() ? `${number(found.length)} of ${number(log.live.length)} QSOs` : `${number(log.live.length)} ${log.live.length === 1 ? 'QSO' : 'QSOs'}`);

  /** A tap in Statistics narrows the search and shows its QSOs. */
  function onword(word: string) {
    query = addWord(query, word);
    view = 'all';
    shown = PAGE;
    if (!split()) go('log');
  }
</script>

{#snippet actions()}
  <button class="bar-button" aria-label="Add QSO" onclick={() => openEditor(null)}><Icon name="plus" size={24} /></button>
  <button class="bar-button" aria-label="Export ADIF" disabled={!log.live.length} onclick={() => void exportAdif()}><Icon name="share" size={24} /></button>
{/snippet}

{#if split()}
  <section class="split" aria-labelledby="log-title">
    {#if layout.size === 'compact-height'}
      <BackLink to={href('operate')} label="Operate" {title} id="log-title" trailing={actions} />
    {/if}
    <div class="cols">
      <div class="list-col">
        {#if layout.size === 'regular'}
          <div class="nb"><div class="bar-buttons">{@render actions()}</div></div>
          <h1 class="large-title" id="log-title">{title}</h1>
        {/if}
        {@render list()}
      </div>
      <div class="detail-col">
        {#if log.editor.open && opened !== undefined}
          {#key log.editor}
            <QsoEditor inline qsoId={opened} onclose={closeEditor} />
          {/key}
        {:else if found.length}
          <section class="stats" aria-labelledby="log-stats">
            <h2 class="stats-title" id="log-stats">Statistics</h2>
            <LogStats qsos={found} {query} {countries} {onword} />
          </section>
        {:else}
          <div class="empty">
            <h2>No QSO open</h2>
            <p>Pick a QSO in the list to see and edit it here.</p>
          </div>
        {/if}
      </div>
    </div>
  </section>
{:else if route.path[1] === 'stats'}
  <section class="screen" aria-labelledby="log-title">
    <BackLink to={href('log')} label={title} title="Statistics" id="log-title" />
    {#if found.length}
      <LogStats qsos={found} {query} {countries} {onword} />
    {:else if log.ready}
      <div class="empty"><h2>No QSOs yet</h2></div>
    {/if}
  </section>
{:else}
  <section class="screen" aria-labelledby="log-title">
    <BackLink to={href('operate')} label="Operate" {title} id="log-title" trailing={actions} />
    {@render list()}
  </section>
{/if}

{#snippet list()}
  {#if log.storageError}
    <p class="banner" role="alert">{log.storageError}</p>
  {/if}

  <div class="section">
    <label class="search">
      <Icon name="search" size={17} />
      <span class="visually-hidden">Search the log</span>
      <input type="search" bind:value={query} placeholder="Callsign, country, band or date" autocomplete="off" spellcheck="false" autocapitalize="characters" />
    </label>
  </div>

  <div class="section">
    <div class="seg" role="radiogroup" aria-label="Show">
      {#each views as v (v.id)}
        <label class="seg-i" class:on={view === v.id}>
          <input class="visually-hidden" type="radio" name="log-view" value={v.id} checked={view === v.id} onchange={() => ((view = v.id), (shown = PAGE))} />
          {v.label}{#if v.id === 'todo' && todoCount}<span class="n">&nbsp;{todoCount}</span>{/if}
        </label>
      {/each}
    </div>
  </div>

  {#if !log.ready}
    <p class="loading">{storageWaiting() ? 'The log opens when other copies of RR73 close.' : 'Loading the log'}</p>
  {:else if view === 'all'}
    {#if !log.live.length}
      <div class="empty">
        <h2>No QSOs yet</h2>
        <p>QSOs you log on Operate appear here, newest first. Add one by hand with Add QSO.</p>
      </div>
    {:else}
      <SendBar />
      {#if !found.length}
        <div class="empty"><h2>No QSOs match “{query.trim()}”</h2><p>Search by callsign, country, grid, park, band, mode or date. A date can be 2026, 2026-10 or 2026-10-13.</p></div>
      {:else}
        <div class="section">
          <div class="group">
            {#if split()}
              <button class="row count" class:sel={!log.editor.open} aria-current={log.editor.open ? undefined : 'true'} onclick={closeEditor}>{@render counted()}</button>
            {:else}
              <a class="row count" href={href('log', 'stats')}>{@render counted()}</a>
            {/if}
            {#if !practice.on}<KeepLogRow />{/if}
          </div>
        </div>
        {#each groups as g (g.key)}
          <div class="section">
            <h2 class="section-head">{g.label}</h2>
            <ul class="group">
              {#each g.qsos as q (q.id)}<QsoRow qso={q} onfix={fix} selected={opened === q.id} country={countryOf(q.call)} />{/each}
            </ul>
          </div>
        {/each}
        {#if found.length > shown}
          <div class="section more"><button class="btn" onclick={() => (shown += PAGE)}>Show {Math.min(PAGE, found.length - shown)} older QSOs</button></div>
        {/if}
        {#if features.activations && activations.length && !query.trim()}
          <div class="section">
            <h2 class="section-head">Activations</h2>
            {#each activations.slice(0, 3) as a (a.id)}<div class="group card"><ActivationCard activation={a} /></div>{/each}
          </div>
        {/if}
      {/if}
    {/if}
  {:else if view === 'todo'}
    <SendBar />
    {#if !todo.length && !fileActivations.length}
      <div class="empty">
        <h2>Nothing to do</h2>
        <p>Unsent, refused and changed QSOs appear here, with activation files you haven’t submitted.</p>
      </div>
    {:else}
      {#if todo.length}
        <div class="section">
          <h2 class="section-head">QSOs</h2>
          <ul class="group">
            {#each todo as q (q.id)}<QsoRow qso={q} onfix={fix} selected={opened === q.id} country={countryOf(q.call)} />{/each}
          </ul>
        </div>
      {/if}
      {#if fileActivations.length}
        <div class="section">
          <h2 class="section-head">Files</h2>
          {#each fileActivations as a (a.id)}<div class="group card"><ActivationCard activation={a} /></div>{/each}
        </div>
      {/if}
    {/if}
  {:else if !activations.length}
    <div class="empty">
      <h2>No activations yet</h2>
      <p>Activations you start in Spots appear here with their QSOs and files.</p>
    </div>
  {:else}
    {#each activations as a (a.id)}
      {@const qsos = log.live.filter((q) => q.activationId === a.id)}
      <div class="section">
        <div class="group card"><ActivationCard activation={a} /></div>
        {#if qsos.length}
          <ul class="group sub">
            {#each qsos as q (q.id)}<QsoRow qso={q} onfix={fix} selected={opened === q.id} country={countryOf(q.call)} />{/each}
          </ul>
        {/if}
      </div>
    {/each}
  {/if}
  <p class="visually-hidden" role="status">{status}</p>
  <p class="visually-hidden" role="status">{query.trim() && log.ready ? count : ''}</p>
{/snippet}

{#snippet counted()}
  <Icon name="chart" size={20} />
  <span class="row-main row-title">{count}</span>
  <span class="row-value">Statistics</span>
  <Icon name="chevright" size={13} class="row-chevron" />
{/snippet}

<StationSheet bind:open={stationOpen} qso={stationQso} />

<style>
  /* List and detail: each column scrolls on its own. */
  .split {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding-top: var(--rr-safe-top);
    background: var(--rr-bg);
  }

  :global([data-size='regular']) .split {
    padding-top: 0;
  }

  .cols {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .list-col {
    flex: none;
    width: clamp(var(--rr-list-column-narrow), 30vw, var(--rr-list-column));
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 0 var(--rr-space-8) var(--rr-safe-left);
    box-shadow: inset calc(-1 * var(--rr-hairline)) 0 0 var(--rr-sep-strong);
  }

  .nb {
    display: flex;
    justify-content: flex-end;
    height: var(--rr-tap);
    padding-right: var(--rr-space-2);
  }

  .detail-col {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .search {
    display: flex;
    gap: var(--rr-space-1-5);
    align-items: center;
    height: var(--rr-tap);
    padding: 0 var(--rr-space-2);
    border-radius: var(--rr-radius-l);
    background: var(--rr-fill3);
    color: var(--rr-label3);
  }

  .search:has(:focus-visible) {
    outline: 2px solid var(--rr-accent);
    outline-offset: 2px;
  }

  .search input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    color: var(--rr-label);
    font-size: var(--rr-text-body);
    outline: none;
    appearance: none;
    text-overflow: ellipsis;
  }

  .search input::placeholder {
    color: var(--rr-label2);
  }

  .seg .n {
    color: var(--rr-label2);
    font-weight: var(--rr-weight-regular);
  }

  .count {
    color: var(--rr-label);
    font-variant-numeric: tabular-nums;
  }

  .count > :global(svg:first-child) {
    flex: none;
    color: var(--rr-accent);
  }

  /* Statistics shows in the detail pane. */
  .count.sel {
    background: var(--rr-sel-tint);
  }

  .stats {
    max-width: var(--rr-form);
    margin: 0 auto;
    padding-bottom: var(--rr-space-8);
  }

  .stats-title {
    padding: var(--rr-space-3) var(--rr-space-4) 0;
    font-size: var(--rr-text-title);
    font-weight: var(--rr-weight-bold);
  }

  .card + .card {
    margin-top: var(--rr-space-3);
  }

  .sub {
    margin-top: var(--rr-space-2);
  }

  .more {
    display: flex;
  }

  .banner {
    margin: var(--rr-space-2) var(--rr-space-4) 0;
    padding: var(--rr-space-2) var(--rr-space-3);
    border-radius: var(--rr-radius-xl);
    background: var(--rr-tx-soft);
    color: var(--rr-tx-text);
    font-size: var(--rr-text-sub);
    line-height: var(--rr-leading-sub);
  }

  .loading {
    padding: var(--rr-space-8) var(--rr-space-4);
    color: var(--rr-label2);
    text-align: center;
  }
</style>
