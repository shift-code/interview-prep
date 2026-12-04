// Checks the UI translations in web/locales/<lang>/<namespace>.json and the JS sources.
//
//  1. Every translation has all keys of the Russian source (ru is the reference) with the same {placeholders}
//     and only plural categories valid for that language.
//  2. Every literal t('ns.key') / th('ns.key') used in web/js exists in ru.
//  3. No user-visible Russian text is left hard-coded in web/js (Cyrillic outside comments). Lines marked
//     `// i18n-ignore`, blocks between `// i18n-ignore-start` / `// i18n-ignore-end` and files containing
//     `i18n-ignore-file` are exempt (stemmer word lists, regexes for Russian input and the like).
//
// Run: node tools/check_i18n.mjs [--lang de]   (exit code 1 on problems; --lang limits step 1 to one language)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'InterviewPrep', 'web');
const localesDir = path.join(web, 'locales');
const only = process.argv.includes('--lang') ? process.argv[process.argv.indexOf('--lang') + 1] : null;
const NAMESPACES = ['common', 'grader', 'practice', 'overview', 'progress', 'library', 'review', 'settings'];
const PLURALS = { ru: ['one', 'few', 'many', 'other'], uk: ['one', 'few', 'many', 'other'], en: ['one', 'other'],
  de: ['one', 'other'], es: ['one', 'many', 'other'], fr: ['one', 'many', 'other'], zh: ['other'] };
const PLURAL_KEYS = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const errors = [];

function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    const isPlural = v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length && Object.keys(v).every(x => PLURAL_KEYS.has(x));
    if (v && typeof v === 'object' && !Array.isArray(v) && !isPlural) flatten(v, key, out); else out[key] = v;
  }
  return out;
}
function load(lang) {
  const out = {};
  for (const ns of NAMESPACES) {
    const file = path.join(localesDir, lang, `${ns}.json`);
    if (!fs.existsSync(file)) continue;
    try { Object.assign(out, flatten(JSON.parse(fs.readFileSync(file, 'utf8')), ns, {})); }
    catch (e) { errors.push(`${lang}/${ns}.json: invalid JSON (${e.message})`); }
  }
  return out;
}
const placeholders = v => {
  const texts = typeof v === 'string' ? [v] : Object.values(v ?? {});
  return [...new Set(texts.flatMap(s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1])))].sort().join(',');
};

// ---- 1. locale parity ----
const ru = load('ru');
const langs = fs.existsSync(localesDir) ? fs.readdirSync(localesDir).filter(d => d !== 'ru' && (!only || d === only)) : [];
for (const lang of langs) {
  const tr = load(lang);
  let missing = 0;
  for (const [key, val] of Object.entries(ru)) {
    if (!(key in tr)) { if (missing++ < 15) errors.push(`${lang}: missing ${key}`); continue; }
    const have = tr[key];
    if (typeof have !== 'string' && typeof have !== 'object') errors.push(`${lang}: ${key} must be a string or plural object`);
    if (typeof have === 'string' && !String(have).trim()) errors.push(`${lang}: ${key} is empty`);
    const need = placeholders(val), got = placeholders(have);
    // plural entries may drop {n} in a language with a single form per category (e.g. «one»: "One question")
    if (need !== got && !(typeof have === 'object' && got === '' && need === 'n'))
      errors.push(`${lang}: ${key}: placeholders {${got}} differ from ru {${need}}`);
    if (typeof have === 'object') for (const c of Object.keys(have))
      if (!(PLURALS[lang] ?? PLURALS.en).includes(c)) errors.push(`${lang}: ${key}: plural category «${c}» is not used in ${lang}`);
    if (typeof val === 'object' && typeof have === 'object' && !('other' in have)) errors.push(`${lang}: ${key}: plural needs «other»`);
  }
  if (missing > 15) errors.push(`${lang}: … ${missing} keys missing in total`);
  for (const key of Object.keys(tr)) if (!(key in ru)) errors.push(`${lang}: ${key} does not exist in ru`);
  console.log(`${lang}: ${Object.keys(tr).length}/${Object.keys(ru).length} keys`);
}
for (const [key, val] of Object.entries(ru)) {
  if (typeof val === 'object' && !('other' in val)) errors.push(`ru: ${key}: plural needs «other»`);
}

// ---- 2 & 3. sources ----
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith('.js') ? [path.join(dir, d.name)] : []);
}
const files = [...walk(path.join(web, 'js')), path.join(web, 'index.html')];
let usedKeys = 0, hardcoded = 0;
for (const file of files) {
  const rel = path.relative(web, file);
  const src = fs.readFileSync(file, 'utf8');
  if (src.includes('i18n-ignore-file')) continue;
  let ignore = false;
  src.split('\n').forEach((line, i) => {
    if (line.includes('i18n-ignore-start')) ignore = true;
    if (line.includes('i18n-ignore-end')) { ignore = false; return; }
    for (const m of line.matchAll(/\bth?\(\s*(['"`])([A-Za-z0-9_.]+)\1/g)) {
      usedKeys++;
      if (!(m[2] in ru)) errors.push(`${rel}:${i + 1}: unknown key «${m[2]}»`);
    }
    if (ignore || line.includes('i18n-ignore')) return;
    let code = line.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)\/\/.*$/, '').replace(/<!--.*?-->/g, '');
    if (file.endsWith('.html')) code = code.replace(/<!--[\s\S]*$/, '');
    if (/[А-Яа-яЁё]/.test(code) && !/^\s*\*/.test(line)) {
      hardcoded++;
      if (hardcoded <= 40) errors.push(`${rel}:${i + 1}: hard-coded Russian text: ${line.trim().slice(0, 90)}`);
    }
  });
}
if (hardcoded > 40) errors.push(`… ${hardcoded} lines with hard-coded Russian text in total`);
console.log(`sources: ${files.length} files, ${usedKeys} literal keys, ${hardcoded} hard-coded Russian lines`);
errors.forEach(e => console.log('ERROR', e));
process.exit(errors.length ? 1 : 0);
