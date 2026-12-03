// Request/response channel to the native WPF host (WebView2).
// In a plain browser (development) there is no host; callers must handle `hasHost === false`.

const webview = window.chrome?.webview;
export const hasHost = Boolean(webview);

const pending = new Map();
let seq = 0;

webview?.addEventListener('message', event => {
  const msg = event.data;
  const waiter = msg && pending.get(msg.reqId);
  if (!waiter) return;
  pending.delete(msg.reqId);
  clearTimeout(waiter.timer);
  msg.ok ? waiter.resolve(msg.data) : waiter.reject(new Error(msg.error || 'Ошибка приложения'));
});

export function call(type, payload = {}, timeoutMs = 90_000) {
  if (!webview) return Promise.reject(new Error('Доступно только в приложении для Windows'));
  return new Promise((resolve, reject) => {
    const reqId = ++seq;
    const timer = setTimeout(() => {
      if (pending.delete(reqId)) reject(new Error('Превышено время ожидания ответа'));
    }, timeoutMs);
    pending.set(reqId, { resolve, reject, timer });
    webview.postMessage({ type, reqId, payload });
  });
}

export function notify(type, payload = {}) {
  webview?.postMessage({ type, payload });
}
