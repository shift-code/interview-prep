// Entry point: restore persisted state (Linux/macOS hosts), then start the app.
import { hydrate, startMirror } from './persist.js';

await hydrate();
await import('./main.js');
startMirror();
