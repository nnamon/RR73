/**
 * A station calling while RR73 goes on receiving out of sight, in a background tab or a minimised
 * window: the page's title names it until RR73 shows again, and with Notify when a station calls
 * on, so does a notification. Only where capture survives a hidden page (lib/app/platform.ts).
 */
import { capturesHidden } from '../app/platform';
import { isDesktop } from '../app/desktop';
import { go } from '../app/router.svelte';
import { Callers } from '../qso/called';
import { signed } from '../clock/format';
import { utcNow } from '../clock/utc';
import { configNow, qso } from './qso.svelte';
import { settings, updateSettings } from './settings.svelte';
import { onSlotDecoded } from './station.svelte';

export const called = $state<{
  /** "AB4SS is calling you", for the page's title; null while RR73 shows. */
  title: string | null;
  /** The browser refused notifications when the switch asked for them. */
  blocked: boolean;
}>({ title: null, blocked: false });

/** Whether the switch has a use: a browser that keeps receiving while hidden and has notifications. The desktop app's web view has none. */
export function notifySupported(): boolean {
  return typeof Notification !== 'undefined' && typeof navigator !== 'undefined' && capturesHidden(navigator) && !isDesktop();
}

/** Turns the notifications on, asking the browser first. Refused, the switch stays off and `blocked` says so. */
export async function setNotifyCalled(on: boolean): Promise<void> {
  if (on && Notification.permission !== 'granted') {
    const answer = await Notification.requestPermission().catch(() => 'denied' as const);
    called.blocked = answer !== 'granted';
    if (called.blocked) return;
  }
  called.blocked = false;
  await updateSettings({ notifyCalled: on });
}

function notify(title: string, body: string) {
  if (!settings.notifyCalled || !notifySupported() || Notification.permission !== 'granted') return;
  try {
    // One at a time. Silent: a sound could go out over the air through the radio's audio device.
    const n = new Notification(title, { body, tag: 'rr73-called', silent: true, icon: new URL('pwa-192x192.png', document.baseURI).href });
    n.onclick = () => {
      window.focus();
      go('operate');
      n.close();
    };
  } catch {
    // A browser that shows notifications from its service worker only: the title still says it.
  }
}

/** Listens to the decodes. Called once by the app; returns the function that stops it. */
export function startCalled(): () => void {
  const callers = new Callers();
  const stop = onSlotDecoded((_slot, decodes) => {
    // Counted while RR73 shows too, so a QSO under way is not news once it is hidden.
    const fresh = callers.fresh(decodes, configNow().myCall, utcNow());
    const c = fresh.at(-1);
    if (!c || document.visibilityState !== 'hidden') return;
    called.title = qso.st.txEnabled ? `${c.call} answered you` : `${c.call} is calling you`;
    notify(called.title, `${c.text} · ${signed(c.snrDb)} dB · ${settings.band} ${settings.mode}`);
  });
  const shown = () => {
    if (document.visibilityState === 'visible') called.title = null;
  };
  document.addEventListener('visibilitychange', shown);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', shown);
  };
}
