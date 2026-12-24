import { beforeEach, describe, expect, it } from 'vitest';
import { askStation, setup, stationDropped, stationSaved } from './setup.svelte';

describe('the sheet for the callsign and grid', () => {
  const ran: string[] = [];
  const ask = () => askStation({ then: () => ran.push('then'), drop: () => ran.push('drop') });
  beforeEach(() => {
    ran.length = 0;
    setup.open = false;
  });

  it('carries on with what was tapped after Done, once', () => {
    ask();
    expect(setup).toEqual({ open: true, gridNeeded: true });
    stationSaved();
    expect(setup.open).toBe(false);
    // The sheet reports its closing after Done too.
    stationDropped();
    stationSaved();
    expect(ran).toEqual(['then']);
  });

  it('drops what was tapped when it closes without Done, and what was tapped before that', () => {
    ask();
    stationDropped();
    stationSaved();
    expect(ran).toEqual(['drop']);
    askStation({ gridNeeded: false });
    expect(setup.gridNeeded).toBe(false);
    stationSaved();
    stationDropped();
    expect(ran).toEqual(['drop']);
  });
});
