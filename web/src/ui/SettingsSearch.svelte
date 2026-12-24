<script lang="ts">
  /**
   * The search at the top of Settings, over its list on a phone and over the sections beside the
   * detail: while something is typed, what it finds in Settings and in the guide takes the list's
   * place. A result opens its screen at the row.
   */
  import files from 'virtual:guide';
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import SearchField from './SearchField.svelte';
  import { guidePages } from '../lib/app/guide';
  import { href } from '../lib/app/router.svelte';
  import { guideIndex, indexed, search } from '../lib/app/settings-search';
  import { entriesHere, openResult, settingsSearch } from '../lib/app/settings-search.svelte';
  import type { Entry } from '../lib/app/settings-index';

  let { children }: { children: Snippet } = $props();

  const guide = guideIndex(guidePages(files));

  const query = $derived(settingsSearch.query.trim());
  const here = $derived(query ? entriesHere().map((e) => indexed(e)) : []);
  const groups = $derived(
    [
      { title: 'Settings', found: search(here, query) },
      { title: 'Guide', found: search(guide, query) },
    ].filter((g) => g.found.length),
  );
  const total = $derived(groups.reduce((n, g) => n + g.found.length, 0));

  const to = (e: Entry) => href('settings', ...e.path);

  /** Return opens the first result. */
  function openFirst() {
    const first = groups[0]?.found[0];
    if (!first) return;
    openResult(first);
    location.hash = to(first);
  }
</script>

<div class="section">
  <SearchField bind:value={settingsSearch.query} label="Search Settings and the guide" placeholder="Search" onenter={openFirst} />
</div>

{#if !query}
  {@render children()}
{:else}
  {#each groups as g (g.title)}
    <div class="section" data-testid="found-{g.title.toLowerCase()}">
      <h2 class="section-head">{g.title}</h2>
      <ul class="group">
        {#each g.found as e (e.id)}
          <li>
            <a class="row" class:on={settingsSearch.opened === e.id} href={to(e)} onclick={() => openResult(e)}>
              <span class="row-main"><span class="row-title">{e.title}</span>{#if e.on}<span class="row-sub">{e.on}</span>{/if}</span>
              <Icon name="chevright" size={13} class="row-chevron" />
            </a>
          </li>
        {/each}
      </ul>
    </div>
  {:else}
    <div class="empty"><h2>No settings or guide pages match “{query}”</h2></div>
  {/each}
{/if}
<p class="visually-hidden" role="status">{query && total ? `${total} ${total === 1 ? 'result' : 'results'}` : ''}</p>

<style>
  .row {
    color: var(--rr-label);
  }

  /* Each row is its own list item, so the separator base.css draws between sibling rows is drawn here. */
  li + li .row::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: var(--rr-space-4);
    height: var(--rr-hairline);
    background: var(--rr-sep);
    transform: scaleY(0.5);
    transform-origin: 0 0;
  }

  /* Beside the detail, the result open there. */
  .row.on {
    background: var(--rr-sel-tint);
  }
</style>
