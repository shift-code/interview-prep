// Question bank loader. Question ids are content hashes, so adding or reordering
// questions in the JSON files never shifts the user's progress to another question.
// NB: the hash input (raw question text) must never change, or every user's progress is orphaned.

import { t } from './i18n.js';

// name / exp are getters so they follow the UI language (strings: common.level.<id>.name / .exp)
export const LEVELS = [0, 1, 2, 3].map(id => ({
  id,
  get name() { return t(`common.level.${id}.name`); },
  get exp() { return t(`common.level.${id}.exp`); },
}));

export const bank = { lang: 'ru', categories: [], questions: [], byId: new Map(), catById: new Map() };

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Stable id of a question: category + hash of its text. Identical texts in one category get «~2», «~3»… */
export function questionId(catId, text, taken = new Set()) {
  const base = `${catId}:${fnv1a(text)}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}~${n}`;
  return id;
}

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** Builds the bank from parsed category files. Pure: does not touch `bank`. */
export function buildBank(cats) {
  const out = { categories: [], questions: [], byId: new Map(), catById: new Map() };
  for (const cat of cats) {
    if (!cat || typeof cat.id !== 'string' || !Array.isArray(cat.questions)) {
      throw new Error(t('common.err.badQuestionFile', { id: cat?.id ?? '?' }));
    }
    if (out.catById.has(cat.id)) continue; // listed twice in index.json
    const questions = [];
    for (const q of cat.questions) {
      if (!q || typeof q.q !== 'string' || typeof q.a !== 'string') continue; // skip malformed entries
      // translated files carry `src` (the Russian question text) so ids — and the user's progress — stay the same
      const id = questionId(cat.id, typeof q.src === 'string' ? q.src : q.q, out.byId);
      const item = { ...q, id, cat: cat.id };
      questions.push(item);
      out.questions.push(item);
      out.byId.set(id, item);
    }
    const c = { ...cat, questions };
    out.categories.push(c);
    out.catById.set(c.id, c);
  }
  return out;
}

const loading = new Map(); // content language -> promise

const catUrl = (lang, id) => (lang === 'ru' ? `data/${id}.json` : `data/${lang}/${id}.json`);

/** A category in the requested language, or the Russian original while a translation is missing. */
async function loadCategory(lang, id) {
  if (lang !== 'ru') {
    try { return await getJSON(catUrl(lang, id)); } catch { /* not translated (yet): fall back */ }
  }
  return getJSON(catUrl('ru', id));
}

/**
 * Loads all categories once per content language ('ru' | 'en'). Concurrent or repeated calls share one load
 * (no duplicated questions); the bank is filled only when every file has loaded, and a failed load can be retried.
 */
export function loadBank(lang = 'ru') {
  if (!loading.has(lang)) {
    loading.set(lang, (async () => {
      const ids = await getJSON('data/index.json');
      if (!Array.isArray(ids)) throw new Error(t('common.err.badIndex'));
      const built = buildBank(await Promise.all(ids.map(id => loadCategory(lang, id))));
      // fill in place: anything holding bank.questions / bank.byId keeps seeing the live collections
      bank.lang = lang;
      bank.categories.splice(0, Infinity, ...built.categories);
      bank.questions.splice(0, Infinity, ...built.questions);
      for (const k of ['byId', 'catById']) { bank[k].clear(); for (const [id, v] of built[k]) bank[k].set(id, v); }
      return bank;
    })().catch(err => { loading.delete(lang); throw err; }));
  }
  return loading.get(lang);
}

const fold = s => String(s).toLowerCase().replace(/ё/g, 'е'); // i18n-ignore

export function select({ cats = [], levels = [0, 1, 2, 3], query = '' } = {}) {
  const q = fold(query.trim());
  const catSet = new Set(cats);
  const lvlSet = new Set(levels);
  return bank.questions.filter(x =>
    (!catSet.size || catSet.has(x.cat)) && lvlSet.has(x.l) &&
    (!q || fold(x.q).includes(q) || fold(x.a).includes(q)));
}
