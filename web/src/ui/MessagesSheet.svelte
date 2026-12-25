<script lang="ts">
  /**
   * Tx1 to Tx6: choose the next message and edit any of them. Each edit is checked by the encoder.
   * LQ8 has 4: Tx1 the call with grid and report, Tx3 the report with 73, Tx5 73 and Tx6 CQ.
   */
  import { untrack } from 'svelte';
  import Sheet from './Sheet.svelte';
  import { txNums, type TxNum } from '../lib/qso/messages';
  import { messages } from '../lib/qso/sequencer';
  import { codec } from '../lib/state/station.svelte';
  import { chooseNext, editMessage, qso } from '../lib/state/qso.svelte';

  let { open = $bindable(false) }: { open: boolean } = $props();

  const FT_LABEL: Record<TxNum, string> = { 1: 'Grid', 2: 'Report', 3: 'R-report', 4: 'RR73', 5: '73', 6: 'CQ' };
  const LQ8_LABEL: Record<TxNum, string> = { ...FT_LABEL, 1: 'Call', 3: 'R-report' };
  const lq8 = $derived(qso.st.config.mode === 'LQ8');
  const LABEL = $derived(lq8 ? LQ8_LABEL : FT_LABEL);
  const all = $derived(messages(qso.st));
  const partner = $derived(qso.st.partner?.call);
  /** Text typed and not taken yet. The other fields follow the QSO, whose state is new every second. */
  let drafts = $state<Partial<Record<TxNum, string>>>({});
  let errors = $state<Partial<Record<TxNum, string>>>({});
  /** How often each field was typed in: the encoder's answer to an earlier text is dropped. */
  const typings: Partial<Record<TxNum, number>> = {};

  $effect(() => {
    if (!open) return;
    drafts = {};
    errors = {};
  });

  // Tx1 to Tx5 belong to one station, Tx6 to none.
  $effect(() => {
    void partner;
    untrack(() => {
      drafts = { 6: drafts[6] };
      errors = { 6: errors[6] };
    });
  });

  async function save(tx: TxNum) {
    const typed = drafts[tx];
    if (typed === undefined) return;
    const turn = typings[tx];
    const text = typed.trim().toUpperCase();
    let error: string | undefined;
    if (text !== all[tx]) {
      const to = partner;
      const packed = text ? await codec().pack(text, qso.st.config.mode).catch(() => undefined) : null;
      // Typed again, or for a station no longer worked, while the encoder ran.
      if (typings[tx] !== turn || (tx !== 6 && partner !== to)) return;
      if (packed === undefined) error = 'The encoder is not available. Start audio to load it.';
      else if (packed?.ok === false) error = `Cannot be sent: ${packed.error}.`;
      else editMessage(tx, packed?.text ?? '');
    }
    errors[tx] = error;
    // The sheet may have closed and opened again meanwhile, which clears the text.
    drafts[tx] = error ? typed : undefined;
  }
</script>

<Sheet bind:open title="Messages">
  <fieldset class="list">
    <legend class="visually-hidden">Next message</legend>
    {#each txNums(qso.st.config.mode) as tx (tx)}
      <div class="msg" class:cur={qso.st.current === tx}>
        <label class="pick">
          <input type="radio" name="next-tx" value={tx} checked={qso.st.current === tx} disabled={!all[tx]} onchange={() => chooseNext(tx)} />
          <span>Tx {tx}<small>{LABEL[tx]}</small></span>
        </label>
        <input
          class="text mono"
          aria-label="Tx {tx} text"
          value={drafts[tx] ?? all[tx]}
          oninput={(e) => {
            drafts[tx] = e.currentTarget.value;
            typings[tx] = (typings[tx] ?? 0) + 1;
          }}
          onblur={() => void save(tx)}
          onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="37"
          placeholder={tx <= 5 ? 'No station chosen' : ''}
        />
      </div>
      {#if errors[tx]}<p class="err" role="alert">{errors[tx]}</p>{/if}
    {/each}
  </fieldset>
  <p class="note">The message you choose goes out next. Your edits to Tx1 to Tx5 last until you call another station, and Tx6 keeps its text.{#if lq8} Text other than these messages goes as free text, up to about 17 characters.{/if}</p>
</Sheet>

<style>
  fieldset {
    margin: var(--rr-space-3) 0 0;
    padding: 0;
    border: 0;
  }

  .msg {
    display: flex;
    gap: var(--rr-space-2);
    align-items: center;
    min-height: var(--rr-tap);
    margin-top: var(--rr-space-1-5);
    padding: 0 var(--rr-space-2);
    border-radius: var(--rr-radius-l);
    background: var(--rr-sheet-card);
  }

  .msg.cur {
    box-shadow: inset 0 0 0 2px var(--rr-accent-fill);
  }

  .pick {
    display: flex;
    flex: none;
    gap: var(--rr-space-2);
    align-items: center;
    width: 96px;
    min-height: var(--rr-tap);
    font-size: var(--rr-text-sub);
    font-weight: var(--rr-weight-semibold);
    cursor: pointer;
  }

  .pick input {
    width: 20px;
    height: 20px;
    margin: 0;
    accent-color: var(--rr-accent-fill);
  }

  .pick small {
    display: block;
    font-size: var(--rr-text-caption);
    font-weight: var(--rr-weight-regular);
    color: var(--rr-label2);
  }

  .text {
    flex: 1;
    min-width: 0;
    height: var(--rr-tap);
    border: 0;
    background: transparent;
    font-size: var(--rr-text-body);
    text-transform: uppercase;
  }

  .text::placeholder {
    text-transform: none;
  }

  .text:focus {
    outline: none;
  }

  .msg:has(.text:focus-visible) {
    box-shadow: inset 0 0 0 2px var(--rr-accent);
  }

  .err {
    margin: var(--rr-space-1) var(--rr-space-2) 0;
    font-size: var(--rr-text-foot);
    color: var(--rr-tx-text);
  }

  .note {
    margin: var(--rr-space-3) var(--rr-space-1) 0;
    font-size: var(--rr-text-foot);
    line-height: var(--rr-leading-row);
    color: var(--rr-label2);
  }
</style>
