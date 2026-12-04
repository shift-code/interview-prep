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

// Longest first, so «ами» is tried before «и».
const RU_ENDINGS = [
  'иями', 'ями', 'ами', 'иях', 'ией', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ость', 'ости', 'ться', 'тся',
  'ешь', 'ишь', 'ете', 'ите', 'ует', 'уют', 'ают', 'яют', 'ает', 'яет', 'ться',
  'ых', 'их', 'ой', 'ей', 'ий', 'ый', 'ая', 'яя', 'ое', 'ее', 'ую', 'юю', 'ом', 'ем', 'ах', 'ях', 'ам', 'ям',
  'ов', 'ев', 'ым', 'им', 'ью', 'ия', 'ие', 'ии', 'ию', 'ть', 'ет', 'ит', 'ют', 'ут', 'ат', 'ят', 'ла', 'ло', 'ли', 'ся', 'сь',
  'а', 'я', 'о', 'е', 'ы', 'и', 'у', 'ю', 'ь', 'й',
];

const CYR = /[а-я]/;
const VOWEL = /[аеиоуыэюяь]/;

export function normalize(s) {
  return String(s).toLowerCase().replace(/ё/g, 'е');
}

/**
 * Splits into word tokens. Keeps symbols that matter in tech terms: c++, c#, o(1) → "o1".
 * Normalised so that different spellings of one term give the same tokens (key and answer are tokenized alike):
 *   «O(log n)» → «ologn», «O(n^2)» / «O(n²)» → «on2», «e.g.» → «eg», «i.e.» → «ie», «I/O» → «io», «HTTP/2» → «http2»,
 *   «.NET» → «dotnet», «ASP.NET» → «aspnet», «Node.js» → «nodejs», «don't» → «do not», «it's» → «it».
 * Hyphens and other slashes split words («key-value», «built-in», «CI/CD», «TCP/IP»).
 */
export function tokenize(s) {
  let text = normalize(s).replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\u00b2/g, '2').replace(/\u00b3/g, '3');
  // «O(log n)» → «ologn», other brackets separate words: «MAX(salary)» → «max salary»
  text = text.replace(/(^|[^a-zа-я0-9_])o\(([^)]{1,10})\)/g, (_, pre, x) => pre + 'o' + x.replace(/[^a-z0-9]/g, ''));
  if (/[a-z]/.test(text)) {
    text = text
      .replace(/\bcan't\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/\bshan't\b/g, 'shall not')
      .replace(/([a-z])n't\b/g, '$1 not')
      .replace(/([a-z])'(?:s|re|ll|ve|d|m)\b/g, '$1')
      .replace(/\be\.g\./g, ' eg ').replace(/\bi\.e\./g, ' ie ')
      .replace(/\bi\/o\b/g, ' io ')
      .replace(/([a-z])\/(\d)/g, '$1$2')
      .replace(/\basp\.net\b/g, 'aspnet')
      .replace(/(^|[^a-z0-9_])\.net\b/g, '$1dotnet')
      .replace(/\b([a-z0-9]+)\.js\b/g, '$1js');
  }
  text = text.replace(/[()]/g, ' ');
  // «__enter__» → «enter»: dunder names should match the plain word
  return (text.match(/[a-zа-я0-9_]+(?:[+#]+)?/g) || []).map(t => t.replace(/^_+|_+$/g, '')).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// English stemmer. Goal: one comparable form for inflections of the same word, WITHOUT collapsing different tech terms.
// It is a conservative Porter-like suffix stripper with explicit lists, applied once, never recursively:
//   plurals (-ies/-es/-s, -ves only via the irregular table), -ing/-ed (with consonant undoubling: running → run),
//   -ly, -ness, -ment, -ation/-tion/-sion (→ the verb stem: migration/migrate → migrat), -ional, -ical/-ically,
//   -able/-ible/-ability (→ root when the root is ≥ 4 letters: scalable → scal, but mutable → mutabl),
//   then a final «e» is dropped and consonant+«y» becomes «i» (query/queries → queri, cache/cached/caching → cach).
// NOT stripped on purpose: -er/-or («server», «processor», «parser» keep their own stem; stemMatch joins them with the
// base word by prefix: process ~ processor ~ processing, work ~ worker, but serve ≁ server is also joined, that is fine),
// -al, -ic, -ity, -ive, -ous, -ize («synchronous» stays distinct from «asynchronous», «mutable» from «immutable»),
// and no prefix stripping at all (un-/in-/de-/en-/a-: public ≠ private, encode ≠ decode, sync ≠ async, inline ≠ online).
// British spellings are folded to American first (optimise → optimize, behaviour → behavior, centre → center).
// ---------------------------------------------------------------------------------------------------------------

// Abbreviations → full word (tech shorthand people write in answers).
const EN_ABBR = {
  config: 'configuration', configs: 'configuration', conf: 'configuration', db: 'database', dbs: 'database',
  repo: 'repository', repos: 'repository', env: 'environment', envs: 'environment', app: 'application', apps: 'application',
  func: 'function', funcs: 'function', fn: 'function', fns: 'function', param: 'parameter', params: 'parameter',
  arg: 'argument', args: 'argument', impl: 'implementation', lib: 'library', libs: 'library', dir: 'directory', dirs: 'directory',
  info: 'information', obj: 'object', objs: 'object', prod: 'production', perf: 'performance', dep: 'dependency', deps: 'dependency',
  k8s: 'kubernetes', js: 'javascript', mem: 'memory', ptr: 'pointer', ptrs: 'pointer', regexp: 'regex', regexes: 'regex',
  asynchronously: 'asynchronous', synchronously: 'synchronous', tbd: 'tbd',
};

// British → American (whole words; verb/noun forms are listed because the generic rules run later).
const EN_SPELLING = {
  grey: 'gray', programme: 'program', programmes: 'program', cheque: 'check', tyre: 'tire', mould: 'mold', skeptic: 'skeptic', sceptic: 'skeptic',
  catalogue: 'catalog', catalogues: 'catalog', dialogue: 'dialog', dialogues: 'dialog', analogue: 'analog',
  centre: 'center', centres: 'center', metre: 'meter', metres: 'meter', litre: 'liter', fibre: 'fiber', calibre: 'caliber',
  defence: 'defense', offence: 'offense', licence: 'license', licences: 'license', pretence: 'pretense',
  practise: 'practice', practised: 'practiced', practising: 'practicing',
  judgement: 'judgment', acknowledgement: 'acknowledgment', ageing: 'aging', artefact: 'artifact', artefacts: 'artifact',
  analyse: 'analyze', analysed: 'analyzed', analyses: 'analysis', analysing: 'analyzing', analyser: 'analyzer',
  paralyse: 'paralyze', cancelled: 'canceled', cancelling: 'canceling', labelled: 'labeled', labelling: 'labeling',
  modelled: 'modeled', modelling: 'modeling', travelled: 'traveled', travelling: 'traveling', signalling: 'signaling',
  signalled: 'signaled', levelled: 'leveled', levelling: 'leveling', fuelled: 'fueled', fuelling: 'fueling',
  tunnelled: 'tunneled', tunnelling: 'tunneling', channelled: 'channeled', channelling: 'channeling',
  enrol: 'enroll', instal: 'install', fulfil: 'fulfill', skilful: 'skillful', learnt: 'learned', spelt: 'spelled',
  analysis: 'analysis', behaviour: 'behavior', behaviours: 'behavior', behavioural: 'behavioral',
};
// -ise / -isation families (optimise, serialisation, synchronised…): only roots that are known to take -ize,
// so «raise», «exercise», «promise», «advise» are left alone.
const IZE_ROOT = '(?:optim|normal|serial|initial|synchron|organ|util|minim|maxim|summar|special|general|character|standard|categor|visual|' +
  'final|local|custom|author|recogn|real|memor|parallel|virtual|central|capital|moderni|priorit|sanit|token|vector|container|material|' +
  'stabil|emphas|digit|penal|personal|random|rational|trivial|aggregat|formal|ideal|legal|mobil|national|neutral|' +
  'polar|popular|social|synthes|system|theor|urban|vocal|scal|cach|compartmental)';
const IZE_RE = new RegExp('^(' + IZE_ROOT + ')is(e|ed|es|ing|er|ers|ation|ations)$');
const OUR_RE = /^(behavi|col|favo|hon|neighb|lab|flav|hum|rum|harb|vap|arm|savi|endeav|rig|tum|splend)our(s|ed|ing|ite|ites|al)?$/;

// Irregular forms → base word (then the usual rules run on the base).
const EN_IRREGULAR = {
  children: 'child', people: 'person', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse', geese: 'goose',
  indices: 'index', vertices: 'vertex', matrices: 'matrix', appendices: 'appendix', criteria: 'criterion', phenomena: 'phenomenon',
  theses: 'thesis', hypotheses: 'hypothesis', axes: 'axis', leaves: 'leaf', halves: 'half', lives: 'life', knives: 'knife',
  wolves: 'wolf', shelves: 'shelf', loaves: 'loaf', selves: 'self', proofs: 'proof', roofs: 'roof',
  ran: 'run', built: 'build', got: 'get', gotten: 'get', made: 'make', wrote: 'write', written: 'write', sent: 'send',
  held: 'hold', kept: 'keep', lost: 'lose', found: 'find', took: 'take', taken: 'take', gave: 'give', given: 'give',
  knew: 'know', known: 'know', thought: 'think', chose: 'choose', chosen: 'choose', broke: 'break', broken: 'break',
  began: 'begin', begun: 'begin', hid: 'hide', hidden: 'hide', shown: 'show', saw: 'see', seen: 'see', came: 'come',
  gone: 'go', spent: 'spend', stood: 'stand', understood: 'understand', fell: 'fall', fallen: 'fall', drove: 'drive',
  driven: 'drive', rose: 'rise', risen: 'rise', threw: 'throw', thrown: 'throw', grew: 'grow', grown: 'grow', drew: 'draw',
  drawn: 'draw', led: 'lead', met: 'meet', paid: 'pay', said: 'say', told: 'tell', sold: 'sell', lent: 'lend', taught: 'teach',
  caught: 'catch', bought: 'buy', brought: 'bring', fed: 'feed', stuck: 'stick', swept: 'sweep', slept: 'sleep', dealt: 'deal',
  meant: 'mean', left: 'leave', ate: 'eat', eaten: 'eat', sat: 'sit', wound: 'wind',
};

// Words that must not be touched by suffix rules.
const EN_KEEP = new Set(('class process address access status bus canvas alias atlas gas bias series species lens news this has was is does yes plus ' +
  'minus less unless always perhaps across various previous serious obvious basis axis thesis analysis hypothesis ' +
  'business witness harness fitness chess guess princess success press stress progress congress express compress ' +
  'embed speed feed need seed bleed breed proceed exceed succeed indeed hundred sacred shed bed red ' +
  'document element argument moment segment comment instrument experiment implement supplement increment decrement ' +
  'fragment augment treatment department parliament cement ' +
  'only family reply apply supply assembly anomaly early daily fly july italy rely multiply ally lily belly jelly bully ugly holy silly imply comply ' +
  'string thing king ring spring bring sing wing sting swing evening morning ceiling during nothing something anything everything ' +
  'always sometimes news physics mathematics economics').split(' '));
const LY_KEEP = new Set('only family reply apply supply assembly anomaly early daily fly july italy rely multiply ally lily belly jelly bully ugly holy silly imply comply monopoly poly'.split(' '));
const MENT_KEEP = new Set('document element argument moment segment comment instrument experiment implement supplement increment decrement fragment augment treatment department parliament cement ornament sentiment compliment'.split(' '));
const DOUBLE_L = /^(cancel|label|model|travel|signal|fuel|level|marshal|channel|tunnel|counsel|dial|enrol|instal|fulfil)l$/;
const VOWEL_EN = /[aeiouy]/;

function undouble(w) {
  // running → run, embedd → embed; «ss»/«ll»/«ff»/«zz» are real endings (process, call, buffer-ff…), left alone
  if (w.length >= 4 && /([bdgmnprt])\1$/.test(w)) return w.slice(0, -1);
  return w;
}

function stemEn(w0) {
  let w = EN_ABBR[w0] ?? w0;
  if (w !== w0) w0 = w;
  w = EN_SPELLING[w] ?? w;
  w = EN_IRREGULAR[w] ?? w;
  { const m = IZE_RE.exec(w); if (m) w = m[1] + 'iz' + m[2]; }
  { const m = OUR_RE.exec(w); if (m) w = w.replace('our', 'or'); }
  { const m = /^(.+)isations?$/.exec(w); if (m && IZE_RE.test(m[1] + 'ise')) w = w.replace('isation', 'ization'); }
  if (EN_KEEP.has(w)) return w;
  if (w.length <= 3) return w;

  // plurals / 3rd person
  if (/ies$/.test(w) && w.length > 4) w = w.slice(0, -2);              // queries → queri
  else if (/(?:ss|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);          // processes → process, boxes → box
  else if (/[^s]s$/.test(w) && !/(?:us|is)$/.test(w) && w.length > 3) w = w.slice(0, -1); // types → type, threads → thread
  if (EN_KEEP.has(w)) return w;

  // -ing / -ed
  if (/ing$/.test(w) && w.length - 3 >= 3 && VOWEL_EN.test(w.slice(0, -3))) {
    w = undouble(w.slice(0, -3));
  } else if (/ed$/.test(w) && w.length - 2 >= 3 && VOWEL_EN.test(w.slice(0, -2))) {
    w = undouble(w.slice(0, -2));
  }
  if (DOUBLE_L.test(w)) w = w.slice(0, -1);

  // derivational suffixes (one pass, conservative)
  if (/ically$/.test(w) && w.length > 8) w = w.slice(0, -4);                         // automatically → automatic
  else if (/ical$/.test(w) && w.length > 6) w = w.slice(0, -2);                       // logical → logic
  else if (/(?:abil|ibil)ity$/.test(w)) { const b = w.slice(0, -7); w = b.length >= 4 ? b : b + 'abl'; } // scalability → scal, mutability → mutabl
  else if (/(?:a|i)bly$/.test(w)) w = w.slice(0, -1) + 'e';
  if (/(?:ab|ib)le$/.test(w)) { const b = w.slice(0, -4); w = b.length >= 4 ? b : b + 'abl'; } // scalable → scal, readable → read, table → tabl
  else if (/ional$/.test(w) && w.length > 7) w = w.slice(0, -2);                       // functional → function
  if (/[ts]ion$/.test(w) && w.length - 3 >= 3) w = w.slice(0, -3);                    // connection → connect, migration → migrat
  else if (/ment$/.test(w) && w.length - 4 >= 3 && !MENT_KEEP.has(w)) w = w.slice(0, -4); // deployment → deploy
  else if (/ness$/.test(w) && w.length - 4 >= 3) w = w.slice(0, -4);                  // robustness → robust
  else if (/ly$/.test(w) && w.length - 2 >= 4 && !LY_KEEP.has(w)) w = w.slice(0, -2); // quickly → quick, easily → easi

  if (/e$/.test(w) && w.length > 3) w = w.slice(0, -1);                               // cache → cach, type → typ
  if (/[^aeiou]y$/.test(w) && w.length >= 3) w = w.slice(0, -1) + 'i';               // query → queri
  return w;
}

export function stem(word) {
  if (CYR.test(word)) {
    if (word.length <= 3 || /\d/.test(word)) return word;
    for (const end of RU_ENDINGS) {
      if (word.endsWith(end) && word.length - end.length >= 3) return word.slice(0, -end.length);
    }
    return word;
  }
  // abbreviations (db, config, repo…) must be expanded even when short
  if (/^[a-z]+$/.test(word)) return stemEn(word);
  return word;
}

export const isStop = w => STOP_WORDS.has(w);

/** Content stems of a text (stop words removed). */
export function stems(s) {
  return tokenize(s).filter(w => !isStop(w)).map(stem);
}

function lev1(a, b) {
  // true when edit distance <= 1 (typo tolerance); an adjacent swap («recieve» / «receive») counts as one typo too
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length === b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; continue; } // swap
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

// Pairs of English stems one typo apart that are different words: never treat them as a typo of each other.
const EN_CONFUSABLE = new Set(['thread|threat', 'string|strong', 'pointer|printer', 'pointer|pointed', 'module|modulo', 'client|cliche',
  'inline|online', 'insert|inset', 'delete|deplete', 'public|pubic', 'access|assess', 'select|reject', 'stack|stick', 'parent|patent',
  'static|statik', 'compile|complie', 'loop|loom', 'valid|solid', 'object|objext', 'except|accept', 'effect|affect', 'serial|aerial']
  .filter(p => !/complie|statik|objext/.test(p)));
const confusable = (a, b) => EN_CONFUSABLE.has(a < b ? a + '|' + b : b + '|' + a);

// What may follow a shared English stem for two words to count as the same word (process ~ processor,
// work ~ worker, secur ~ security, inherit ~ inheritance), while class ≁ classic, data ≁ database, state ≁ static.
const EN_TAIL_SHORT = new Set(['s', 'es', 'er', 'ers', 'or', 'ors', 'ed', 'ing', 'ly']);
const EN_TAIL_LONG = new Set(['ity', 'ive', 'ing', 'ion', 'ize', 'ous', 'ate', 'ant', 'ent', 'ful', 'ness', 'ment', 'ance', 'ence', 'enci', 'anci', 'ist', 'ism', 'ical', 'ics', 'ers', 'ors']);
function enPrefixOk(min, tail) {
  if (min >= 4 && EN_TAIL_SHORT.has(tail)) return true;
  if (min >= 5 && tail.length <= 2 && tail !== 'ic') return true;
  if (min >= 5 && EN_TAIL_LONG.has(tail)) return true;
  return min >= 7 && tail.length <= 3;
}

/** Do two stems refer to the same word? Handles prefixes («поток»/«потоков») and single typos. */
export function stemMatch(a, b) {
  if (a === b) return true;
  const min = Math.min(a.length, b.length);
  const cyr = CYR.test(a) || CYR.test(b);
  if (!cyr) {
    // English / identifiers: stricter prefix rule (tail must look like a suffix), typo tolerance on longer stems only
    if (min < 4 || confusable(a, b)) return false;
    if (a.startsWith(b) || b.startsWith(a)) return enPrefixOk(min, (a.length > b.length ? a : b).slice(min));
    if (min >= 6 && a[0] === b[0] && lev1(a, b)) return true;
    return min >= 7 && lev1(a.slice(0, min), b.slice(0, min));
  }
  if (min >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  // typo tolerance needs the same first letter: «синхронн» / «асинхронн» are antonyms, not a typo
  if (min >= 6 && a[0] === b[0] && lev1(a, b)) return true;
  // one typo inside a longer common prefix: «исключени» / «исклюение»
  if (min >= 7 && lev1(a.slice(0, min), b.slice(0, min))) return true;
  // same Russian root, different part of speech: «завершени» / «завершила», «сохранени» / «сохраняет».
  // Both tails after a common root of 6+ letters must be short and start with a vowel (an inflection or
  // suffix like -ени/-ила/-ять), so «конструктор» / «конструкц» or «производительн» / «производн» stay apart.
  if (min >= 6) {
    let p = 0;
    while (p < min && a[p] === b[p]) p++;
    if (p >= 6) {
      const ta = a.slice(p), tb = b.slice(p);
      if (ta.length <= 3 && tb.length <= 3 && (!ta || VOWEL.test(ta[0])) && (!tb || VOWEL.test(tb[0]))) return true;
    }
  }
  return false;
}
