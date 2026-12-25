<script lang="ts">
  import { PALETTES, paletteSpec, stopTokens, type PaletteId } from '../lib/waterfall/colormap';
  import Icon from '../ui/Icon.svelte';
  import BackLink from '../ui/BackLink.svelte';
  import SettingsSearch from '../ui/SettingsSearch.svelte';
  import StationFields, { type FieldMessage } from '../ui/StationFields.svelte';
  import { href } from '../lib/app/router.svelte';
  import { layout, split } from '../lib/app/layout.svelte';
  import { NIGHT_AFTER, normaliseText, settings, updateSettings, type FontChoice, type MonoChoice, type Theme } from '../lib/state/settings.svelte';
  import { stationSet } from '../lib/state/setup.svelte';
  import { busy } from '../lib/state/station.svelte';
  import { clearCacheAndReload, reloadApp } from '../lib/app/update.svelte';
  import { features, setFeature, type FeatureId } from '../lib/state/features.svelte';
  import { practice } from '../lib/state/practice.svelte';
  import { relay, relayName } from '../lib/state/relay.svelte';
  import { pskReporter } from '../lib/state/pskreporter.svelte';
  import { presetLabel, presetOf } from '../lib/decode/highlight';
  import { loggingSummary as logging, radioSummary as radio } from '../lib/state/summaries';
  import { catSupported } from '../lib/state/cat.svelte';
  import { rigSummary } from '../lib/state/radio.svelte';
  import { isDesktop } from '../lib/app/desktop';
  import { openRelease, release, restartReleaseCheck } from '../lib/state/release.svelte';

  // Rig control needs Web Serial: desktop Chrome and Edge. Safari has none, so the row never shows there.
  const rigShown = catSupported();
  // The desktop app says when a newer release exists; the web app updates itself.
  const desktop = isDesktop();

  /**
   * "features" scrolls to Optional features, as when Spots is hidden and its path opens Settings.
   * Beside the sections (compact height and regular width) the path names the one section shown:
   * station (the default), features, appearance or about.
   */
  let { section = null }: { section?: string | null } = $props();

  type One = 'station' | 'features' | 'appearance' | 'about';
  const ONE_TITLES: Record<One, string> = { station: 'Station', features: 'Optional features', appearance: 'Appearance', about: 'About' };
  const one = $derived<One | null>(split() ? (section && section in ONE_TITLES ? (section as One) : 'station') : null);

  let featuresHead = $state<HTMLElement | null>(null);
  $effect(() => {
    if (section === 'features' && !one) featuresHead?.scrollIntoView({ block: 'start' });
  });

  const optional: { id: FeatureId; title: string; sub?: string }[] = [
    { id: 'activations', title: 'Activations', sub: 'POTA, SOTA, WWFF and IOTA' },
    { id: 'potaSpots', title: 'POTA spots' },
    { id: 'clusterSpots', title: 'Cluster spots' },
  ];

  let stationMessage = $state<FieldMessage | null>(null);

  let myName = $state(settings.myName);
  let myQth = $state(settings.myQth);
  $effect(() => {
    myName = settings.myName;
    myQth = settings.myQth;
  });

  function saveText(key: 'myName' | 'myQth', value: string) {
    const v = normaliseText(value);
    if (key === 'myName') myName = v;
    else myQth = v;
    if (v !== settings[key]) void updateSettings({ [key]: v });
  }

  const radioSummary = $derived(radio());
  const loggingSummary = $derived(logging());

  type ReloadKind = 'reload' | 'clear';
  /** A reload stops audio; it starts on the first tap. */
  let reloading = $state<ReloadKind | null>(null);
  let online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);

  $effect(() => {
    const set = () => (online = navigator.onLine);
    window.addEventListener('online', set);
    window.addEventListener('offline', set);
    return () => {
      window.removeEventListener('online', set);
      window.removeEventListener('offline', set);
    };
  });

  function tapReload(kind: ReloadKind) {
    if (reloading) return;
    reloading = kind;
    void (kind === 'reload' ? reloadApp() : clearCacheAndReload());
  }

  const reloadSub = $derived(reloading === 'reload' ? 'Checking for updates' : 'Reloading stops the audio');

  const clearSub = $derived(
    !online
      ? 'Not available offline'
      : reloading === 'clear'
        ? 'Removing the cached copy'
        : 'Your settings and QSOs are kept',
  );

  const themes: { id: Theme; label: string }[] = [
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
    { id: 'sun', label: 'Sun' },
    { id: 'system', label: 'System' },
  ];

  const monos: { id: MonoChoice; label: string }[] = [
    { id: 'system', label: 'System' },
    { id: 'jetbrains', label: 'JetBrains' },
    { id: 'roboto', label: 'Roboto' },
  ];

  // Waterfall colours: each name over a strip of its colours.
  const ramp = (id: PaletteId) => {
    const at = paletteSpec(id).positions;
    return `linear-gradient(to right, ${stopTokens(id)
      .map((t, i) => `var(${t}) ${at[i] * 100}%`)
      .join(', ')})`;
  };

  const fonts: { id: FontChoice; label: string }[] = [
    { id: 'auto', label: 'Automatic' },
    { id: 'system', label: 'System' },
    { id: 'inter', label: 'Inter' },
  ];
</script>

{#snippet stationSection()}
  <div class="section">
    {#if !one}<h2 class="section-head">Station</h2>{/if}
    <div class="group">
      <StationFields bind:message={stationMessage} />
      <label class="row">
        <span class="row-title">Name</span>
        <input
          class="field mono"
          type="text"
          bind:value={myName}
          onblur={() => saveText('myName', myName)}
          onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          placeholder="Optional"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="40"
        />
      </label>
      <label class="row">
        <span class="row-title">QTH</span>
        <input
          class="field mono"
          type="text"
          bind:value={myQth}
          onblur={() => saveText('myQth', myQth)}
          onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          placeholder="Optional"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="40"
        />
      </label>
    </div>
    {#if stationMessage}<p class="section-foot" class:err={stationMessage.bad} role={stationMessage.bad ? 'alert' : 'status'}>{stationMessage.text}</p>{/if}
    {#if !stationSet()}<p class="section-foot">You need a callsign and grid to transmit.</p>{/if}
  </div>

{/snippet}
{#snippet modesSection()}
  <div class="section">
    <h2 class="section-head">Modes</h2>
    <div class="group">
      <a class="row link" href={href('settings', 'ft8')}>
        <span class="row-main"><span class="row-title">FT8 and FT4</span></span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      <a class="row link" href={href('settings', 'wspr')}>
        <span class="row-main"><span class="row-title">WSPR</span></span>
        <span class="row-value">{settings.wspr.txPct}% · {settings.wspr.powerDbm} dBm</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      <a class="row link" href={href('settings', 'rtty')}>
        <span class="row-main"><span class="row-title">RTTY</span></span>
        <span class="row-value">{settings.rtty.baud} · {settings.rtty.shiftHz} Hz</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      <a class="row link" href={href('settings', 'macros')}>
        <span class="row-main"><span class="row-title">Macros</span></span>
        <span class="row-value">{settings.keyboard.set === 'qso' ? 'QSO' : 'Contest'} · {settings.keyboard.macros[settings.keyboard.set].length}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
    </div>
  </div>

{/snippet}
{#snippet radioSection()}
  <div class="section">
    <h2 class="section-head">Radio</h2>
    <div class="group">
      <a class="row link" href={href('settings', 'radio')}>
        <span class="row-main"><span class="row-title">Radio and audio</span></span>
        <span class="row-value">{radioSummary}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      {#if rigShown}
        <a class="row link" href={href('settings', 'rig')}>
          <span class="row-main"><span class="row-title">Rig control</span></span>
          <span class="row-value">{rigSummary()}</span>
          <Icon name="chevright" size={13} class="row-chevron" />
        </a>
      {/if}
      <a class="row link" href={href('settings', 'sdr')}>
        <span class="row-main"><span class="row-title">Web SDR</span></span>
        <span class="row-value">{relay.sdrOn ? relay.receiverName || 'On' : 'Off'}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      <a class="row link" href={href('settings', 'pskreporter')}>
        <span class="row-main"><span class="row-title">PSK Reporter</span></span>
        <span class="row-value">{pskReporter.on ? 'On' : 'Off'}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      <a class="row link" href={href('settings', 'relay')}>
        <span class="row-main"><span class="row-title">Relay</span></span>
        <span class="row-value">{relayName(relay.base)}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
    </div>
  </div>

{/snippet}
{#snippet logSection()}
  <div class="section">
    <h2 class="section-head">Log</h2>
    <div class="group">
      <a class="row link" href={href('settings', 'logging')}>
        <span class="row-main"><span class="row-title">Logging</span></span>
        <span class="row-value">{loggingSummary}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
    </div>
  </div>

{/snippet}
{#snippet practiceSection()}
  <div class="section">
    <h2 class="section-head">Practice</h2>
    <div class="group">
      <a class="row link" href={href('settings', 'practice')}>
        <span class="row-main"><span class="row-title">Practice band</span></span>
        <span class="row-value">{practice.on ? 'On' : 'Off'}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
    </div>
  </div>

{/snippet}
{#snippet featuresSection()}
  <div class="section">
    <h2 class="section-head" class:visually-hidden={one} id="features" bind:this={featuresHead}>Optional features</h2>
    <div class="group">
      {#each optional as f (f.id)}
        <label class="row">
          <span class="row-main">
            <span class="row-title">{f.title}</span>
            {#if f.sub}<span class="row-sub">{f.sub}</span>{/if}
          </span>
          <input type="checkbox" role="switch" class="switch" checked={features[f.id]} onchange={(e) => void setFeature(f.id, e.currentTarget.checked)} />
        </label>
      {/each}
    </div>
  </div>

{/snippet}
{#snippet appearanceSection()}
  <div class="section">
    <h2 class="section-head" class:visually-hidden={one} id="appearance">Appearance</h2>
    <div class="seg" role="radiogroup" aria-labelledby="appearance">
      {#each themes as t (t.id)}
        <label class="seg-i" class:on={settings.theme === t.id}>
          <input class="visually-hidden" type="radio" name="theme" value={t.id} checked={settings.theme === t.id} onchange={() => void updateSettings({ theme: t.id })} />
          {t.label}
        </label>
      {/each}
    </div>
    <div class="group night">
      <div class="row stack">
        <span class="row-main"><span class="row-title" id="font-choice">Font</span></span>
        <span class="seg" role="radiogroup" aria-labelledby="font-choice">
          {#each fonts as f (f.id)}
            <label class="seg-i" class:on={settings.font === f.id}>
              <input class="visually-hidden" type="radio" name="font" value={f.id} checked={settings.font === f.id} onchange={() => void updateSettings({ font: f.id })} />
              {f.label}
            </label>
          {/each}
        </span>
      </div>
      <div class="row stack">
        <span class="row-main"><span class="row-title" id="mono-choice">Monospace</span></span>
        <span class="seg" role="radiogroup" aria-labelledby="mono-choice">
          {#each monos as m (m.id)}
            <label class="seg-i" class:on={settings.monoFont === m.id}>
              <input class="visually-hidden" type="radio" name="mono" value={m.id} checked={settings.monoFont === m.id} onchange={() => void updateSettings({ monoFont: m.id })} />
              {m.label}
            </label>
          {/each}
        </span>
      </div>
      <div class="row stack">
        <span class="row-main"><span class="row-title" id="decode-font">Decode messages</span></span>
        <span class="seg" role="radiogroup" aria-labelledby="decode-font">
          {#each [[false, 'Interface font'], [true, 'Monospace']] as const as [mono, label] (label)}
            <label class="seg-i" class:on={settings.monoDecodes === mono}>
              <input class="visually-hidden" type="radio" name="decode-font" checked={settings.monoDecodes === mono} onchange={() => void updateSettings({ monoDecodes: mono })} />
              {label}
            </label>
          {/each}
        </span>
      </div>
      <div class="row stack">
        <span class="row-main"><span class="row-title" id="wf-colours">Waterfall colours</span></span>
        <span class="seg" role="radiogroup" aria-labelledby="wf-colours">
          {#each PALETTES as p (p.id)}
            <label class="seg-i ramped" class:on={settings.waterfallPalette === p.id}>
              <input class="visually-hidden" type="radio" name="wf-colours" value={p.id} checked={settings.waterfallPalette === p.id} onchange={() => void updateSettings({ waterfallPalette: p.id })} />
              {p.label}
              <i class="ramp" style:background={ramp(p.id)} aria-hidden="true"></i>
            </label>
          {/each}
        </span>
      </div>
      <label class="row">
        <span class="row-main"><span class="row-title">Callsigns on the waterfall</span></span>
        <input type="checkbox" role="switch" class="switch" checked={settings.waterfallCalls} onchange={(e) => void updateSettings({ waterfallCalls: e.currentTarget.checked })} />
      </label>
      {#if layout.size === 'regular'}
        <!-- The map beside the lists. A phone opens it with a button. -->
        <label class="row">
          <span class="row-main"><span class="row-title">Map on Operate</span></span>
          <input type="checkbox" role="switch" class="switch" checked={settings.mapPane} onchange={(e) => void updateSettings({ mapPane: e.currentTarget.checked })} />
        </label>
      {/if}
      <div class="row stack">
        <span class="row-main"><span class="row-title" id="night-after">Night display</span></span>
        <span class="seg" role="radiogroup" aria-labelledby="night-after">
          {#each NIGHT_AFTER as m (m)}
            <label class="seg-i" class:on={settings.nightAfterMin === m}>
              <input class="visually-hidden" type="radio" name="night-after" value={m} checked={settings.nightAfterMin === m} onchange={() => void updateSettings({ nightAfterMin: m })} />
              {m === 0 ? 'Off' : `${m} min`}
            </label>
          {/each}
        </span>
      </div>
    </div>
    {#if !one}<div class="group colours">
      <a class="row link" href={href('settings', 'colours')}>
        <span class="row-main"><span class="row-title">Decode colours</span></span>
        <span class="row-value">{presetLabel(presetOf(settings.highlights))}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
    </div>{/if}
  </div>

{/snippet}
{#snippet aboutSection()}
  <div class="section">
    {#if !one}<h2 class="section-head">About</h2>{/if}
    <div class="group">
      <a class="row link" href={href('settings', 'versions')}>
        <span class="row-main"><span class="row-title">Version history</span></span>
        <span class="row-value">{__APP_VERSION__}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      <a class="row link" href={href('settings', 'credits')}>
        <span class="row-main"><span class="row-title">Credits</span></span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
      {#if desktop}
        {#if release.latest}
          <button class="row reload" onclick={() => void openRelease()} data-testid="release-row">
            <span class="row-main"><span class="row-title acc">Open release page</span><span class="row-sub">Version {release.latest} is available</span></span>
          </button>
        {/if}
        <label class="row">
          <span class="row-main"><span class="row-title">Check for new versions</span></span>
          <input class="switch" type="checkbox" role="switch" checked={settings.releaseCheck} onchange={(e) => void updateSettings({ releaseCheck: e.currentTarget.checked }).then(restartReleaseCheck)} />
        </label>
      {/if}
      <button class="row reload" disabled={reloading !== null} onclick={() => tapReload('reload')}>
        <span class="row-main"><span class="row-title acc">Reload app</span><span class="row-sub" aria-live="polite">{reloadSub}</span></span>
      </button>
      <button class="row reload" disabled={reloading !== null || !online} onclick={() => tapReload('clear')}>
        <span class="row-main"><span class="row-title acc">Clear cached copy and reload</span><span class="row-sub" aria-live="polite">{clearSub}</span></span>
      </button>
    </div>
  </div>
{/snippet}

{#if one}
  <!-- Beside the sections (SettingsSplit): one section, titled in its bar. -->
  <section class="screen" aria-labelledby="settings-title">
    <BackLink to={href('settings')} label="Settings" title={ONE_TITLES[one]} id="settings-title" />
    {#if one === 'features'}
      {@render featuresSection()}
    {:else if one === 'appearance'}
      {@render appearanceSection()}
    {:else if one === 'about'}
      {@render aboutSection()}
    {:else}
      {@render stationSection()}
    {/if}
  </section>
{:else}
  <section class="screen" aria-labelledby="settings-title">
    <BackLink to={href('operate')} label="Operate" title="Settings" id="settings-title" />

    <SettingsSearch>
      <div class="section">
        <div class="group">
          <a class="row link" href={href('settings', 'guide')}>
            <span class="ic" aria-hidden="true"><Icon name="openbook" size={20} /></span>
            <span class="row-main"><span class="row-title">Guide</span></span>
            <Icon name="chevright" size={13} class="row-chevron" />
          </a>
        </div>
      </div>

      {@render stationSection()}

      {@render modesSection()}

      {@render radioSection()}

      {@render logSection()}

      {@render practiceSection()}

      {@render featuresSection()}

      {@render appearanceSection()}

      {@render aboutSection()}
    </SettingsSearch>
  </section>
{/if}

<style>
  .link {
    color: var(--rr-label);
  }

  .ic {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: var(--rr-row-icon);
    height: var(--rr-row-icon);
    border-radius: var(--rr-radius-m);
    background: var(--rr-ic-blue);
    color: var(--rr-on-fill);
  }

  .err {
    color: var(--rr-tx-text);
  }

  .colours,
  .night {
    margin-top: var(--rr-space-4);
  }

  /* The title, then the segments across the row. */
  .stack {
    flex-direction: column;
    gap: var(--rr-space-2);
    align-items: stretch;
  }

  .reload {
    color: var(--rr-label);
  }

  .acc {
    color: var(--rr-accent);
  }

  .reload:disabled .acc {
    opacity: 0.4;
  }

  .link :global(.row-chevron) {
    color: var(--rr-chev);
  }

  .field {
    flex: 1;
    min-width: 0;
    height: var(--rr-tap);
    border: 0;
    background: transparent;
    font-size: var(--rr-text-body);
    text-align: right;
    text-transform: uppercase;
  }

  .field::placeholder {
    font-family: var(--rr-sans);
    text-transform: none;
  }

  .field:focus {
    outline: none;
  }

  .row:has(.field:focus-visible) {
    box-shadow: inset 0 0 0 2px var(--rr-accent);
  }

  /* Waterfall colours: each name over a strip of its colours. */
  .ramped {
    flex-direction: column;
    gap: var(--rr-space-1);
  }

  .ramp {
    width: 60%;
    height: var(--rr-space-1-5);
    border-radius: var(--rr-radius-pill);
  }
</style>
