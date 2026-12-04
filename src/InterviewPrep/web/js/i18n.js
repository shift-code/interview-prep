// i18n-ignore-file (the language names are shown in their own language on purpose)
// Tiny i18n engine: namespaced JSON locale files, ICU-style plurals via Intl.PluralRules,
// fallback chain «current → en → ru». No dependencies, so any module may import it.
//
//   t('practice.setup.title')                      plain text
//   t('overview.questions', { n: 902 })            plural entry  { one, few, many, other }
//   t('common.greeting', { name })                 «{name}» placeholders
//   th('library.hint', { query })                  like t(), but params are HTML-escaped (output is HTML)
//
// Locale files live in web/locales/<lang>/<namespace>.json (nested objects; the key is «namespace.a.b»).
// Strings are looked up at render time — never call t() at module top level.

export const NAMESPACES = ['common', 'grader', 'practice', 'overview', 'progress', 'library', 'review', 'settings'];

/** UI languages. `content` is the question-bank language that suits the UI language by default. */
export const LOCALES = [
  { id: 'ru', label: 'Русский', intl: 'ru-RU', content: 'ru' },
  { id: 'en', label: 'English', intl: 'en-US', content: 'en' },
  { id: 'uk', label: 'Українська', intl: 'uk-UA', content: 'ru' },
  { id: 'de', label: 'Deutsch', intl: 'de-DE', content: 'en' },
  { id: 'es', label: 'Español', intl: 'es-ES', content: 'en' },
  { id: 'fr', label: 'Français', intl: 'fr-FR', content: 'en' },
  { id: 'zh', label: '简体中文', intl: 'zh-CN', content: 'en' },
];

/** Languages the question bank (data/*.json = ru, data/en/*.json = en) is available in. */
export const CONTENT_LANGS = [
  { id: 'ru', label: 'Русский' },
  { id: 'en', label: 'English' },
];

const PLURAL_KEYS = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const tables = {};            // lang -> { 'ns.key': string | pluralObject }
let current = 'en';
let chain = ['en', 'ru'];
export const missing = new Set(); // keys that were requested but not found (for tests and dev)

export const locale = () => current;
export const intlLocale = () => LOCALES.find(l => l.id === current)?.intl ?? 'en-US';

/** Picks a supported UI language from the saved preference ('auto' = the system language). */
export function resolveLocale(pref = 'auto') {
  if (LOCALES.some(l => l.id === pref)) return pref;
  const wanted = [...(globalThis.navigator?.languages ?? []), globalThis.navigator?.language].filter(Boolean);
  for (const w of wanted) {
    const base = String(w).toLowerCase().split('-')[0];
    if (LOCALES.some(l => l.id === base)) return base;
  }
  return 'en';
}

/** Question-bank language for the preference ('auto' = the one that suits the UI language). */
export function resolveContentLang(pref = 'auto', ui = current) {
  if (CONTENT_LANGS.some(l => l.id === pref)) return pref;
  return LOCALES.find(l => l.id === ui)?.content ?? 'en';
}

function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    const isPlural = v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0 &&
      Object.keys(v).every(x => PLURAL_KEYS.has(x));
    if (v && typeof v === 'object' && !Array.isArray(v) && !isPlural) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

async function loadLang(lang) {
  const parts = await Promise.all(NAMESPACES.map(async ns => {
    try {
      const res = await fetch(`locales/${lang}/${ns}.json`);
      if (!res.ok) return {};
      return flatten(await res.json(), ns, {});
    } catch { return {}; }
  }));
  tables[lang] = Object.assign({}, ...parts);
}

/** Loads the chosen locale plus the fallbacks and sets <html lang>. Call once before the first render. */
export async function initI18n(pref = 'auto') {
  current = resolveLocale(pref);
  chain = [...new Set([current, 'en', 'ru'])];
  await Promise.all(chain.filter(l => !tables[l]).map(loadLang));
  const root = globalThis.document?.documentElement;
  if (root) root.lang = current;
  return current;
}

function pick(entry, params, lang) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return '';
  const n = Number(params?.n);
  const cat = Number.isFinite(n) ? new Intl.PluralRules(lang).select(n) : 'other';
  return entry[cat] ?? entry.other ?? entry.many ?? entry.one ?? Object.values(entry)[0] ?? '';
}

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function render(key, params, escape) {
  for (const lang of chain) {
    const entry = tables[lang]?.[key];
    if (entry === undefined) continue;
    const text = pick(entry, params, lang);
    return text.replace(/\{(\w+)\}/g, (m, name) => {
      if (!params || !(name in params)) return m;
      const v = params[name] ?? '';
      return escape ? escapeHtml(v) : String(v);
    });
  }
  missing.add(key);
  return key;
}

export const t = (key, params) => render(key, params, false);
/** For strings that contain markup (<b>, <code>): params are escaped, the template is trusted. */
export const th = (key, params) => render(key, params, true);
export const has = key => chain.some(l => tables[l]?.[key] !== undefined);

export const fmtNumber = (n, opts) => new Intl.NumberFormat(intlLocale(), opts).format(n);
export const fmtDate = (d, opts) => new Intl.DateTimeFormat(intlLocale(), opts).format(d instanceof Date ? d : new Date(d));
