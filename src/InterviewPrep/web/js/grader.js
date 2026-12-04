// Offline answer analysis.
//
// Every question carries `k`: the key concepts a good answer should cover.
// A concept is a list of alternatives separated by «|», e.g. "подсчет ссылок|refcount|reference counting".
// An alternative matches when all of its content words occur in the answer (any word form, any order).
//
// score = 80% concept coverage + 20% vocabulary overlap with the reference answer,
// with penalties for answers that are too short or just restate the question.

import { normalize, stem, stems, stemMatch, tokenize, isStop } from './text.js';
import { t } from './i18n.js';

// Give-up phrases in Russian and English; matched against the whole (trimmed, lower-cased) answer.
const GIVE_UP = /^(?:(?:я\s+)?(?:не\s*знаю|не\s*помню|забыл[аи]?|не\s*уверен[а]?)(?:\s*,?\s*(?:честно|точно|если\s+честно))?|хз|пас|без\s*понятия|понятия\s+не\s+имею|(?:i\s+)?(?:do\s*n.?t|do\s+not)\s+know|dunno|(?:i\s+have\s+)?no\s+idea|idk|skip|pass|\?+|-+)$/i; // i18n-ignore

/** «не знаю», «хз», «?», «I don't know», «idk», «skip» and similar: the user gave up rather than answered. */
export const isGiveUp = text => {
  const s = String(text ?? '').trim().toLowerCase().replace(/ё/g, 'е').replace(/[\s.!…)(]+$/u, '').trim(); // i18n-ignore
  return !s || GIVE_UP.test(s);
};

export const VERDICTS = [
  { min: 75, id: 'strong', tone: 'ok', get title() { return t('grader.verdict.strong'); } },
  { min: 45, id: 'partial', tone: 'warn', get title() { return t('grader.verdict.partial'); } },
  { min: 0, id: 'weak', tone: 'err', get title() { return t('grader.verdict.weak'); } },
];
export const verdictFor = score => VERDICTS.find(v => score >= v.min) ?? VERDICTS.at(-1); // NaN / undefined → weak

function hasStem(pool, s) {
  for (const p of pool) if (stemMatch(p, s)) return true;
  return false;
}

// Keys are stored as stems («экранир»). For display, find how the reference answer spells them
// («экранирование»), so the user sees real words; fall back to the stem itself.
const WORD = /[0-9A-Za-zА-Яа-яЁё_][0-9A-Za-zА-Яа-яЁё_+#.\-]*/g; // i18n-ignore

function conceptLabel(concept, reference) {
  const words = (reference.replace(/```[\s\S]*?```/g, ' ').match(WORD) || [])
    .map(w => w.replace(/[.\-]+$/, ''))
    .map(w => ({ w, s: stem(normalize(w)) }));
  const spell = part => {
    const hit = words.find(x => x.s === part || stemMatch(x.s, part) || stemMatch(x.s, stem(part)));
    return hit?.w;
  };
  for (const alt of concept.split('|')) {
    const parts = tokenize(alt).filter(t => !isStop(t));
    if (!parts.length) continue;
    const spelled = parts.map(spell);
    if (spelled.every(Boolean)) return [...new Set(spelled)].join(' ');
  }
  return concept.split('|')[0].trim();
}

function matchConcept(concept, answerStems, answerTokens) {
  return concept.split('|').some(alt => {
    const need = tokenize(alt).filter(w => !isStop(w));
    if (!need.length) {
      // the alternative is only stop words that are keywords here («with», «for», «in»): compare raw tokens
      const raw = tokenize(alt);
      return raw.length > 0 && raw.every(t => answerTokens.has(t));
    }
    // keys are already written as stems; stemming them again can over-cut («пакет» → «пак»), so try both
    return need.every(w => hasStem(answerStems, w) || hasStem(answerStems, stem(w)));
  });
}

/** Fallback when a question has no explicit keys: the most specific words of the reference answer. */
function deriveConcepts(reference = '') {
  const code = [...reference.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
  const words = tokenize(reference).filter(w => !isStop(w) && w.length > 5);
  const uniq = [...new Set([...code, ...words])];
  return uniq.slice(0, 6);
}

const CODE = /```|[{};=]|=>|\w\(.*\)|\b(?:def|function|return|class|func|fn|var|let|const|select|from)\b/i;
// Russian verb forms: «работает», «выполняется», «запомнил», «хранить»… Used only to recognise a sentence.
const RU_VERB = /(ает|яет|ует|еет|ит|ют|ят|ится|ется|ются|ятся|атся|ать|ять|ить|еть|ил|ила|ило|или|ал|ала|али|ял|яла|ешь|ишь)$/; // i18n-ignore

/** Share of function words («и», «в», «the», «is»…) in a text: ~0 for a bare list of terms, 0.2+ for sentences. */
function stopShare(text) {
  const words = tokenize(text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' '));
  return { words, share: words.length ? words.filter(isStop).length / words.length : 0 };
}

/**
 * A bare list of key terms («tls ssl шифр сертификат 443») explains nothing. It is capped at «partial» —
 * but only when the reference itself is prose (enumeration questions like «назовите принципы ООП» are
 * legitimately answered with a list) and the answer has no code and no verb at all.
 */
function isKeywordList(answer, reference) {
  if (CODE.test(answer)) return false;
  const a = stopShare(answer);
  if (a.words.length < 5 || a.share >= 0.08) return false;
  if (a.words.some(w => w.length > 4 && RU_VERB.test(w))) return false;
  return stopShare(reference).share >= 0.15;
}

export function gradeOffline(question, answerText) {
  const answer = String(answerText ?? '').trim();
  const reference = String(question?.a ?? '');
  question = { ...question, a: reference, q: String(question?.q ?? '') };
  const concepts = question.k?.length ? question.k : deriveConcepts(reference);

  if (isGiveUp(answer)) {
    return result(0, [], concepts.map(c => conceptLabel(c, question.a)), t('grader.note.giveUp'));
  }

  const questionStems = new Set(stems(question.q));
  // «байт-код», «call-stack»: also try the hyphenated word written together («байткод»)
  const joined = (answer.match(/[0-9a-zа-яё]+(?:-[0-9a-zа-яё]+)+/gi) || []).map(w => w.replace(/-/g, '')).join(' '); // i18n-ignore
  const answerList = stems(answer);
  const answerStems = new Set([...answerList, ...stems(joined)]);
  const answerTokens = new Set([...tokenize(answer), ...tokenize(joined)]);
  const ownWords = answerList.filter(s => !hasStem(questionStems, s));

  const covered = [], missing = [];
  for (const c of concepts) (matchConcept(c, answerStems, answerTokens) ? covered : missing).push(conceptLabel(c, question.a));
  const coverage = concepts.length ? covered.length / concepts.length : 0;

  const refStems = [...new Set(stems(question.a.replace(/```[\s\S]*?```/g, ' ')))]
    .filter(s => !hasStem(questionStems, s));
  const hit = refStems.filter(s => hasStem(answerStems, s)).length;
  const overlap = refStems.length ? Math.min(1, hit / Math.min(refStems.length, 14)) : 0;

  let raw = 0.8 * coverage + 0.2 * overlap;
  const notes = [];
  if (ownWords.length < 4) { raw *= 0.35; notes.push(t('grader.note.tooShort')); }
  else if (ownWords.length < 8 && coverage < 1) { raw *= 0.8; notes.push(t('grader.note.expand')); }
  if (ownWords.length >= 4 && coverage === 0) notes.push(t('grader.note.noConcepts'));
  if (raw > 0.55 && isKeywordList(answer, reference)) {
    raw = 0.55;
    notes.push(t('grader.note.keywordList'));
  }

  const score = Math.max(0, Math.min(100, Math.round(raw * 100)));
  if (!notes.length) {
    notes.push(t(score >= 75 ? 'grader.note.good' : 'grader.note.gaps'));
  }
  return result(score, covered, missing, notes.join(' '));
}

function result(score, covered, missing, summary) {
  return { engine: 'offline', score, verdict: verdictFor(score).id, covered, missing, mistakes: [], summary };
}
