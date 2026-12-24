<script lang="ts" module>
  /** One item of a bottom bar menu. */
  export interface BarMenuItem {
    id: string;
    label: string;
    /** The setting's value, on the right. */
    value?: string;
    /** The chosen item of a list of choices, or a switch's state with `toggle`. Without a value it shows as a trailing checkmark. */
    checked?: boolean;
    /** A switch: `checked` is its state, and the menu stays open. */
    toggle?: boolean;
    /** Opens a list of choices in this menu's place: chevrons after the value. */
    opens?: boolean;
    /** Ends a group: a wider separator after the item. */
    gap?: boolean;
    /** Keeps the menu open after the tap, for items that step a value. */
    stay?: boolean;
    onclick: () => void;
  }

  /** Where a menu sits, fixed to the window: its distance from the bottom and right edges, px. */
  export interface MenuAt {
    bottom: number;
    right: number;
  }
</script>

<script lang="ts">
  /**
   * A menu over the bottom bar: a scrim closes it, Escape closes it and the arrow keys move
   * through the items. It scrolls when it is taller than the screen allows, with the chosen item
   * in view. `align` puts it under the button that opened it; `at` fixes it to the window instead,
   * so a panel's edges cannot clip it.
   *
   * A list of choices opened from another menu takes that menu's place, with its name in a row at
   * the top that leads back (`onback`), as an iOS submenu does. `focus` names the item to start
   * from, so the way back ends on the item that opened the list.
   */
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';

  let {
    items,
    label,
    align = 'right',
    at = null,
    focus = null,
    onback,
    onclose,
  }: {
    items: BarMenuItem[];
    label: string;
    align?: 'left' | 'right';
    at?: MenuAt | null;
    focus?: string | null;
    onback?: () => void;
    /** Called when the menu should close; `focus` returns focus to the button that opened it. */
    onclose: (focus: boolean) => void;
  } = $props();

  let el: HTMLDivElement | undefined = $state();

  $effect(() => {
    void tick().then(() => {
      if (!el) return;
      const from = focus ? el.querySelector<HTMLElement>(`[data-id="${focus}"]`) : null;
      const chosen = from ?? el.querySelector<HTMLElement>('[role=menuitemradio][aria-checked=true]');
      (chosen ?? el.querySelector<HTMLElement>('[role^=menuitem]'))?.focus({ preventScroll: true });
      // The menu itself scrolls: scrollIntoView() would also slide the screen under it.
      if (chosen) el.scrollTop = chosen.offsetTop - (el.clientHeight - chosen.offsetHeight) / 2;
    });
  });

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose(true);
      return;
    }
    if (e.key === 'ArrowLeft' && onback) {
      e.preventDefault();
      onback();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(el?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
  }

  function act(item: BarMenuItem) {
    if (!item.stay && !item.toggle && !item.opens) onclose(false);
    item.onclick();
  }

  const role = (i: BarMenuItem) => (i.toggle ? 'menuitemcheckbox' : i.checked !== undefined ? 'menuitemradio' : 'menuitem');
</script>

<div class="scrim" aria-hidden="true" onclick={() => onclose(false)}></div>
<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
  class="menu {align}"
  class:fixed={at !== null}
  style:bottom={at ? `calc(${at.bottom}px + var(--rr-space-1))` : null}
  style:right={at ? `${at.right}px` : null}
  role="menu"
  aria-label={label}
  tabindex="-1"
  bind:this={el}
  onkeydown={key}
>
  {#if onback}
    <button class="mi back" role="menuitem" aria-label="Back to More" onclick={onback}>
      <Icon name="back" size={15} />{label}
    </button>
  {/if}
  {#each items as item (item.id)}
    <button
      class="mi"
      class:gap={item.gap}
      role={role(item)}
      aria-checked={item.checked}
      aria-haspopup={item.opens ? 'menu' : undefined}
      data-id={item.id}
      onclick={() => act(item)}
    >
      {item.label}
      {#if item.value}<span class="v">{item.value}{#if item.opens}<Icon name="updown" size={13} />{/if}</span>{/if}
      {#if item.checked && !item.value}<Icon name="check" size={18} class="chk" />{/if}
    </button>
  {/each}
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 4;
    background: var(--rr-dim);
    opacity: 0.4;
  }

  .menu {
    position: absolute;
    bottom: calc(100% + var(--rr-space-1));
    z-index: 5;
    width: min(268px, calc(100vw - 2 * var(--rr-space-3)));

    /* A tall menu on a small screen scrolls. */
    max-height: calc(100dvh - var(--rr-safe-top) - 180px);
    overflow: hidden auto;
    overscroll-behavior: contain;
    border-radius: var(--rr-radius-sheet);
    background: var(--rr-sheet-card);
    box-shadow: 0 12px 40px var(--rr-shadow-thumb);
  }

  .menu.right {
    right: calc(var(--rr-space-3) + var(--rr-safe-right));
  }

  .menu.left {
    left: calc(var(--rr-space-3) + var(--rr-safe-left));
    width: min(180px, calc(100vw - 2 * var(--rr-space-3)));
  }

  .menu.fixed {
    position: fixed;
  }

  .mi {
    display: flex;
    gap: var(--rr-space-2);
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: var(--rr-tap);
    padding: 0 var(--rr-space-4);
    box-shadow: inset 0 calc(-1 * var(--rr-hairline)) 0 var(--rr-sep);
    font-size: var(--rr-text-body);
    text-align: left;
  }

  .mi:last-child {
    box-shadow: none;
  }

  .mi.gap {
    min-height: calc(var(--rr-tap) + var(--rr-space-2));
    border-bottom: var(--rr-space-2) solid var(--rr-fill);
    box-shadow: none;
  }

  .mi:focus-visible {
    outline: 2px solid var(--rr-accent);
    outline-offset: -2px;
  }

  /* The way back from a list of choices, with the list's name. */
  .mi.back {
    position: sticky;
    top: 0;
    justify-content: flex-start;
    background: var(--rr-sheet-card);
    font-weight: var(--rr-weight-semibold);
  }

  .mi.back :global(.icon) {
    color: var(--rr-accent);
  }

  .v {
    display: flex;
    gap: var(--rr-space-1);
    align-items: center;
    margin-left: auto;
    font-size: var(--rr-text-sub);
    color: var(--rr-label2);
  }

  .mi :global(.chk) {
    color: var(--rr-accent);
  }
</style>
