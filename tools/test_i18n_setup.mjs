// Shared by the test scripts: loads the real locale files (web/locales/<lang>/*.json) into the i18n engine.
//
//   import { setupLocale } from './test_i18n_setup.mjs';
//   await setupLocale('ru');   // may be called again later to switch the language
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'InterviewPrep', 'web');

/** Initialises the engine for `lang` (the engine's own fetch-based loader reads from disk through a temporary fetch). */
export async function setupLocale(lang = 'ru') {
  const { initI18n } = await import(pathToFileURL(path.join(web, 'js', 'i18n.js')).href);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const file = path.join(web, String(url));
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) };
  };
  try { return await initI18n(lang); } finally { globalThis.fetch = realFetch; }
}
