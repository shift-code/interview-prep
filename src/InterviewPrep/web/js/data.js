// Question bank loader. Question ids are content hashes, so adding or reordering
// questions in the JSON files never shifts the user's progress to another question.
// NB: the hash input (raw question text) must never change, or every user's progress is orphaned.

export const LEVELS = [
  { id: 0, name: 'Стажёр', exp: 'без опыта, стажировка' },
  { id: 1, name: 'Junior', exp: 'до 1 года' },
  { id: 2, name: 'Middle', exp: '1–3 года' },
  { id: 3, name: 'Senior', exp: '3+ лет' },
];

export const bank = { categories: [], questions: [], byId: new Map(), catById: new Map() };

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
      throw new Error(`Повреждён файл вопросов${cat?.id ? ` «${cat.id}»` : ''}`);
    }
    if (out.catById.has(cat.id)) continue; // listed twice in index.json
    const questions = [];
    for (const q of cat.questions) {
      if (!q || typeof q.q !== 'string' || typeof q.a !== 'string') continue; // skip malformed entries
      const id = questionId(cat.id, q.q, out.byId);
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

let loading = null;

/**
 * Loads all categories once. Concurrent or repeated calls share one load (no duplicated questions);
 * the bank is filled only when every file has loaded, and a failed load can be retried.
 */
export function loadBank() {
  loading ??= (async () => {
    const ids = await getJSON('data/index.json');
    if (!Array.isArray(ids)) throw new Error('data/index.json: ожидается список направлений');
    const built = buildBank(await Promise.all(ids.map(id => getJSON(`data/${id}.json`))));
    // fill in place: anything holding bank.questions / bank.byId keeps seeing the live collections
    bank.categories.splice(0, Infinity, ...built.categories);
    bank.questions.splice(0, Infinity, ...built.questions);
    for (const k of ['byId', 'catById']) { bank[k].clear(); for (const [id, v] of built[k]) bank[k].set(id, v); }
    return bank;
  })().catch(err => { loading = null; throw err; });
  return loading;
}

const fold = s => String(s).toLowerCase().replace(/ё/g, 'е');

export function select({ cats = [], levels = [0, 1, 2, 3], query = '' } = {}) {
  const q = fold(query.trim());
  const catSet = new Set(cats);
  const lvlSet = new Set(levels);
  return bank.questions.filter(x =>
    (!catSet.size || catSet.has(x.cat)) && lvlSet.has(x.l) &&
    (!q || fold(x.q).includes(q) || fold(x.a).includes(q)));
}
