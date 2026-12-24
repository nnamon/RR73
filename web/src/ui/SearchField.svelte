<script lang="ts">
  /** The search field at the top of a list, as iOS has it. Return closes the phone's keyboard. */
  import Icon from './Icon.svelte';

  let { value = $bindable(''), label, placeholder, capitals = false, onenter }: { value?: string; label: string; placeholder: string; capitals?: boolean; onenter?: () => void } = $props();

  function onkeydown(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (e.key !== 'Enter') return;
    e.currentTarget.blur();
    onenter?.();
  }
</script>

<label class="search">
  <Icon name="search" size={17} />
  <span class="visually-hidden">{label}</span>
  <input type="search" bind:value {placeholder} {onkeydown} autocomplete="off" spellcheck="false" autocapitalize={capitals ? 'characters' : 'none'} enterkeyhint="search" />
</label>

<style>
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

  input {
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

  input::placeholder {
    color: var(--rr-label2);
  }
</style>
