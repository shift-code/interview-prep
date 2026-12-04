// Entry point: restore persisted state (Linux/macOS hosts), then start the app.
import { hydrate, startMirror } from './persist.js';
import { notify } from './bridge.js';

await hydrate();
await import('./main.js');
startMirror();

// Tell the native host the UI is up (used by the CI smoke test of the Linux/macOS builds).
for (let i = 0; i < 200; i++) {
  if (document.querySelector('#nav a')) {
    notify('ready', { title: document.title, nav: document.querySelectorAll('#nav a').length });
    break;
  }
  await new Promise(r => setTimeout(r, 100));
}
