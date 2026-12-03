// Question bank loader. Question ids are content hashes, so adding or reordering
// questions in the JSON files never shifts the user's progress to another question.

export const LEVELS = [
  { id: 0, name: 'Стажёр', exp: 'без опыта, стажировка' },
  { id: 1, name: 'Junior', exp: 'до 1 года' },
  { id: 2, name: 'Middle', exp: '1–3 года' },
  { id: 3, name: 'Senior', exp: '3+ лет' },
];

export const bank = { categories: [], questions: [], byId: new Map(), catById: new Map() };

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

export async function loadBank() {
  const ids = await getJSON('data/index.json');
  const cats = await Promise.all(ids.map(id => getJSON(`data/${id}.json`)));
  for (const cat of cats) {
    cat.questions = cat.questions.map(q => ({ ...q, id: `${cat.id}:${fnv1a(q.q)}`, cat: cat.id }));
    bank.categories.push(cat);
    bank.catById.set(cat.id, cat);
    for (const q of cat.questions) { bank.questions.push(q); bank.byId.set(q.id, q); }
  }
  return bank;
}

export function select({ cats = [], levels = [0, 1, 2, 3], query = '' } = {}) {
  const q = query.trim().toLowerCase();
  const catSet = new Set(cats);
  const lvlSet = new Set(levels);
  return bank.questions.filter(x =>
    (!catSet.size || catSet.has(x.cat)) && lvlSet.has(x.l) &&
    (!q || x.q.toLowerCase().includes(q) || x.a.toLowerCase().includes(q)));
}
