// Request/response channel to the native host.
//   Windows (WPF + WebView2):      window.chrome.webview
//   Linux / macOS (Photino):       window.external.sendMessage / receiveMessage (strings)
// In a plain browser (development) there is no host; callers must handle `hasHost === false`.

import { t, has } from './i18n.js';

// Photino on Windows also runs on WebView2 (chrome.webview exists), so check for Photino's own channel first.
const photino = typeof globalThis.window?.external?.sendMessage === 'function' ? globalThis.window.external : null;
const webview = photino ? null : globalThis.window?.chrome?.webview;

/** 'webview2' | 'photino' | null */
export const platform = webview ? 'webview2' : photino ? 'photino' : null;
export const hasHost = platform !== null;

/** Error from the host: `code` is a stable identifier (translated in the common.host.* strings), `message` an English fallback. */
export class HostError extends Error {
  constructor(message, code, args) { super(message); this.code = code ?? null; this.args = args ?? undefined; }
}

/** Text to show the user for any error thrown by call(). */
export function describeError(err) {
  const key = err?.code && `common.host.${err.code}`;
  if (key && has(key)) return t(key, err.args);
  return err?.message || t('common.host.unknown');
}

const pending = new Map();
let seq = 0;

function onMessage(raw) {
  let msg = raw;
  if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch { return; } }
  const waiter = msg && pending.get(msg.reqId);
  if (!waiter) return; // unknown or already timed-out request
  pending.delete(msg.reqId);
  clearTimeout(waiter.timer);
  msg.ok ? waiter.resolve(msg.data) : waiter.reject(new HostError(msg.error || 'Error', msg.code, msg.args));
}

webview?.addEventListener('message', event => onMessage(event.data));
photino?.receiveMessage?.(message => onMessage(message));

function post(message) {
  if (webview) webview.postMessage(message);
  else photino.sendMessage(JSON.stringify(message));
}

export function call(type, payload = {}, timeoutMs = 90_000) {
  if (!platform) return Promise.reject(new HostError('Only available in the desktop app', 'hostOnly'));
  return new Promise((resolve, reject) => {
    const reqId = ++seq;
    const timer = setTimeout(() => {
      if (pending.delete(reqId)) reject(new HostError('Timed out waiting for the app', 'timeout'));
    }, timeoutMs);
    pending.set(reqId, { resolve, reject, timer });
    try {
      post({ type, reqId, payload });
    } catch (err) {
      // e.g. a payload that cannot be cloned: fail now instead of waiting for the timeout
      pending.delete(reqId);
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function notify(type, payload = {}) {
  try { if (platform) post({ type, payload }); } catch { /* fire-and-forget */ }
}
