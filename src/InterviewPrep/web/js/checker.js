// Chooses how a written answer is checked: Claude (through the native host, when the user
// connected an API key) or the built-in offline analyzer. Falls back to offline on any AI error.

import { call, hasHost } from './bridge.js';
import { gradeOffline, verdictFor } from './grader.js';
import { state } from './store.js';
import { bank, LEVELS } from './data.js';

let aiStatus = { configured: false, source: null, model: null };

export async function refreshAiStatus() {
  if (!hasHost) return aiStatus;
  try { aiStatus = await call('ai.status', {}, 5000); } catch { aiStatus = { configured: false }; }
  return aiStatus;
}
export const getAiStatus = () => aiStatus;
export const aiActive = () => hasHost && aiStatus.configured && state.settings.engine !== 'offline';

export async function check(question, answer) {
  const offline = gradeOffline(question, answer);
  if (!aiActive() || offline.score === 0 && !answer.trim()) return offline;
  try {
    const r = await call('ai.grade', {
      category: bank.catById.get(question.cat)?.name,
      level: LEVELS[question.l].name,
      question: question.q,
      reference: question.a,
      answer,
    });
    const score = Math.max(0, Math.min(100, Math.round(r.score)));
    return {
      engine: 'ai', score, verdict: verdictFor(score).id,
      covered: r.correct_points || [], missing: r.missing_points || [], mistakes: r.mistakes || [],
      summary: r.summary || '',
    };
  } catch (err) {
    return { ...offline, fallbackReason: err.message };
  }
}
