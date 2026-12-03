// Offline answer analysis.
//
// Every question carries `k`: the key concepts a good answer should cover.
// A concept is a list of alternatives separated by «|», e.g. "подсчет ссылок|refcount|reference counting".
// An alternative matches when all of its content words occur in the answer (any word form, any order).
//
// score = 80% concept coverage + 20% vocabulary overlap with the reference answer,
// with penalties for answers that are too short or just restate the question.

import { normalize, stem, stems, stemMatch, tokenize, isStop } from './text.js';

const GIVE_UP = /^(не\s*знаю|хз|не\s*помню|пас|без\s*понятия|\?+|-+|idk)$/i;

export const VERDICTS = [
  { min: 75, id: 'strong', title: 'Сильный ответ', tone: 'ok' },
  { min: 45, id: 'partial', title: 'Частично верно', tone: 'warn' },
  { min: 0, id: 'weak', title: 'Нужно подтянуть', tone: 'err' },
];
export const verdictFor = score => VERDICTS.find(v => score >= v.min);

function hasStem(pool, s) {
  for (const p of pool) if (stemMatch(p, s)) return true;
  return false;
}

// Keys are stored as stems («экранир»). For display, find how the reference answer spells them
// («экранирование»), so the user sees real words; fall back to the stem itself.
const WORD = /[0-9A-Za-zА-Яа-яЁё_][0-9A-Za-zА-Яа-яЁё_+#.\-]*/g;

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
function deriveConcepts(reference) {
  const code = [...reference.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
  const words = tokenize(reference).filter(w => !isStop(w) && w.length > 5);
  const uniq = [...new Set([...code, ...words])];
  return uniq.slice(0, 6);
}

export function gradeOffline(question, answerText) {
  const answer = String(answerText || '').trim();
  const concepts = question.k?.length ? question.k : deriveConcepts(question.a);

  if (!answer || GIVE_UP.test(answer)) {
    return result(0, [], concepts.map(c => conceptLabel(c, question.a)), 'Ответ не дан — изучи эталон и попробуй ещё раз позже.');
  }

  const questionStems = new Set(stems(question.q));
  const answerList = stems(answer);
  const answerStems = new Set(answerList);
  const answerTokens = new Set(tokenize(answer));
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
  if (ownWords.length < 4) { raw *= 0.35; notes.push('Ответ слишком короткий — на собеседовании нужно раскрыть мысль.'); }
  else if (ownWords.length < 8 && coverage < 1) { raw *= 0.8; notes.push('Попробуй ответить развёрнутее: определение, как работает, пример.'); }
  if (ownWords.length >= 4 && coverage === 0) notes.push('Ключевые понятия не прозвучали. Сравни свой ответ с эталоном.');

  const score = Math.max(0, Math.min(100, Math.round(raw * 100)));
  if (!notes.length) {
    notes.push(score >= 75 ? 'Основные моменты раскрыты.' : 'Часть важных моментов упущена — посмотри, чего не хватает.');
  }
  return result(score, covered, missing, notes.join(' '));
}

function result(score, covered, missing, summary) {
  return { engine: 'offline', score, verdict: verdictFor(score).id, covered, missing, mistakes: [], summary };
}
