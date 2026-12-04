// i18n-ignore-file (stop words and stem endings are language data, not UI text)
// Text normalisation shared by the offline grader and search.
// Light-weight Russian/English stemming: good enough to match word forms
// («сборщик» / «сборщика» / «сборщиком», «threads» / «thread»), without a dictionary.

const RU_STOP = 'и в во на не ни что это как для по с со к ко о об обо от до из за у же ли а но или то бы был была было были быть ' +
  'есть так также тоже при если чтобы когда где который которая которое которые его ее её их он она оно они мы вы я ты ' +
  'этот эта эти тот та те все всё весь вся свой своя свои можно нужно нет да очень более менее чем уже еще ещё только ' +
  'просто может могут будет будут это там тут здесь под над через между после перед без про вот всего каждый любой';

// English function words and very generic verbs/adverbs. Deliberately NOT here: «new», «null», «none», «true»,
// «false», «type», «set», «get»-like HTTP verbs besides «get» (see below), «put», «post», «delete» — they are tech words.
// Words that are keywords in some question («in», «is», «as», «not», «or», «and», «with», «for», «get») stay stop words:
// grader.matchConcept falls back to comparing raw tokens when a key alternative consists only of stop words.
const EN_STOP = 'the a an of to is are was were be been being am in on at by for with as from into onto over under about above below ' +
  'between through during before after against within without upon off up down out and or but nor so yet if then else than too ' +
  'it its this that these those there here he she they them their theirs his her hers him we us our ours you your yours i me my mine ' +
  'who whom whose which what when where why how whether while whereas although though because since unless until ' +
  'not no can could will would shall should may might must do does did done doing have has had having ' +
  'use uses used using make makes made making get gets got getting went going ' +
  'also just very really quite rather even still only already always often usually sometimes maybe perhaps ' +
  'such each every any all some other another both either neither more most less least many much few lot lots ' +
  'one thing things something anything nothing everything ways kind like etc eg ie vs via per ' +
  'well however therefore thus hence basically actually simply generally typically mainly mostly ' +
  'yes okay ok need needs needed want wants wanted allow allows allowed ' +
  'cannot whilst amongst towards onto';

const STOP_WORDS = new Set((RU_STOP + ' ' + EN_STOP).split(' ').filter(Boolean));

const CYR = /[а-я]/;
const VOWEL = /[аеиоуыэюяь]/;

export function normalize(s) {
  return String(s).toLowerCase().replace(/ё/g, 'е');
}

/** Splits into word tokens. Keeps symbols that matter in tech terms: c++, c#, .net, o(1) → "o1". */
export function tokenize(s) {
  // «O(log n)» → «ologn», other brackets separate words: «MAX(salary)» → «max salary»
  const text = normalize(s)
    .replace(/(^|[^a-zа-я0-9_])o\(([^)]{1,10})\)/g, (_, pre, x) => pre + 'o' + x.replace(/[^a-z0-9]/g, ''))
    .replace(/[()]/g, ' ');
  // «__enter__» → «enter»: dunder names should match the plain word
  return (text.match(/[a-zа-я0-9_]+(?:[+#]+)?/g) || []).map(t => t.replace(/^_+|_+$/g, '')).filter(Boolean);
}

export function stem(word) {
  if (word.length <= 3 || /\d/.test(word)) return word;
  const endings = CYR.test(word) ? RU_ENDINGS : EN_ENDINGS;
  for (const end of endings) {
    if (word.endsWith(end) && word.length - end.length >= 3) return word.slice(0, -end.length);
  }
  return word;
}

export const isStop = w => STOP_WORDS.has(w);

/** Content stems of a text (stop words removed). */
export function stems(s) {
  return tokenize(s).filter(w => !isStop(w)).map(stem);
}

function lev1(a, b) {
  // true when edit distance <= 1 (typo tolerance)
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Do two stems refer to the same word? Handles prefixes («поток»/«потоков») and single typos. */
export function stemMatch(a, b) {
  if (a === b) return true;
  const min = Math.min(a.length, b.length);
  if (min >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  // typo tolerance needs the same first letter: «синхронн» / «асинхронн» are antonyms, not a typo
  if (min >= 6 && a[0] === b[0] && lev1(a, b)) return true;
  // one typo inside a longer common prefix: «исключени» / «исклюение»
  if (min >= 7 && lev1(a.slice(0, min), b.slice(0, min))) return true;
  // same Russian root, different part of speech: «завершени» / «завершила», «сохранени» / «сохраняет».
  // Both tails after a common root of 6+ letters must be short and start with a vowel (an inflection or
  // suffix like -ени/-ила/-ять), so «конструктор» / «конструкц» or «производительн» / «производн» stay apart.
  if (min >= 6 && CYR.test(a)) {
    let p = 0;
    while (p < min && a[p] === b[p]) p++;
    if (p >= 6) {
      const ta = a.slice(p), tb = b.slice(p);
      if (ta.length <= 3 && tb.length <= 3 && (!ta || VOWEL.test(ta[0])) && (!tb || VOWEL.test(tb[0]))) return true;
    }
  }
  return false;
}
