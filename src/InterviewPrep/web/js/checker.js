// Chooses how a written answer is checked: Claude (through the native host, when the user
// connected an API key) or the built-in offline analyzer. Falls back to offline on any AI error.

import { call, hasHost, describeError } from './bridge.js';
import { t, locale } from './i18n.js';
import { gradeOffline, verdictFor, isGiveUp } from './grader.js';
import { state } from './store.js';
import { bank, LEVELS } from './data.js';

const OFFLINE_STATUS = { configured: false, source: null, model: null };
let aiStatus = { ...OFFLINE_STATUS };
let statusSeq = 0;

export async function refreshAiStatus() {
  if (!hasHost) return aiStatus;
  const seq = ++statusSeq; // concurrent refreshes: only the latest one may win
  let next;
  try {
    const r = await call('ai.status', {}, 5000);
    next = r && typeof r === 'object' ? { ...OFFLINE_STATUS, ...r, configured: r.configured === true } : { ...OFFLINE_STATUS };
  } catch {
    next = { ...OFFLINE_STATUS };
  }
  if (seq === statusSeq) aiStatus = next;
  return aiStatus;
}
export const getAiStatus = () => aiStatus;
export const aiActive = () => hasHost && aiStatus?.configured === true && state.settings.engine !== 'offline';

const strings = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : []);

/** Validates the host's reply; anything malformed is an error, so the caller falls back to offline. */
function fromAi(r) {
  const raw = typeof r?.score === 'string' ? Number(r.score) : r?.score;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error(t('grader.err.badAiReply'));
  const score = Math.max(0, Math.min(100, Math.round(raw)));
  return {
    engine: 'ai', score, verdict: verdictFor(score).id,
    covered: strings(r.correct_points), missing: strings(r.missing_points), mistakes: strings(r.mistakes),
    summary: typeof r.summary === 'string' ? r.summary : '',
  };
}

export async function check(question, answer) {
  const text = String(answer ?? '');
  const offline = gradeOffline(question, text);
  // «не знаю» / empty: nothing to evaluate, do not spend an API call on it
  if (!aiActive() || isGiveUp(text)) return offline;
  try {
    const r = await call('ai.grade', {
      category: bank.catById.get(question.cat)?.name ?? question.cat ?? '',
      level: LEVELS[question.l]?.name ?? '',
      question: question.q,
      reference: question.a,
      answer: text,
      lang: locale(), // interface language: the grading prompt can ask Claude to answer in it
    });
    return fromAi(r);
  } catch (err) {
    return { ...offline, fallbackReason: describeError(err) || String(err) };
  }
}
