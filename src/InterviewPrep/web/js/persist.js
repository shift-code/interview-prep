// On Linux/macOS the page is served from a loopback port that changes between launches, so the browser's
// localStorage does not survive a restart. The native host keeps a copy of everything under «interviewprep.»
// in a file: hydrate() restores it before the app starts, startMirror() keeps the copy current.
// On Windows (WebView2 profile) localStorage persists by itself and none of this runs.

import { platform, call, notify } from './bridge.js';

const PREFIX = 'interviewprep.';

function snapshot() {
  const items = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX) && !k.includes('.backup-')) items[k] = localStorage.getItem(k);
    }
  } catch { /* storage unavailable */ }
  return items;
}

export async function hydrate() {
  if (platform !== 'photino') return;
  try {
    const res = await call('state.load', {}, 5_000);
    for (const [k, v] of Object.entries(res?.items ?? {})) {
      if (k.startsWith(PREFIX) && typeof v === 'string') localStorage.setItem(k, v);
    }
  } catch { /* first launch or host without storage: start empty */ }
}

export function startMirror() {
  if (platform !== 'photino') return;
  let last = JSON.stringify(snapshot());
  const flush = () => {
    const items = snapshot();
    const json = JSON.stringify(items);
    if (json === last) return;
    last = json;
    notify('state.save', { items });
  };
  setInterval(flush, 2_000);
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', flush);
}
