// Persistent user state: spaced-repetition boxes, attempts, sessions, activity, settings.
// Stored in WebView2 localStorage (%LOCALAPPDATA%\InterviewPrep). Versioned for future migrations.

const KEY = 'interviewprep.state.v2';
const DAY = 86_400_000;
// Leitner intervals in days for boxes 0..5. Box >= 3 counts as «освоено».
const INTERVALS = [0, 1, 3, 7, 16, 35];
export const MASTERED_BOX = 3;

const defaults = () => ({
  version: 2,
  cards: {},       // id -> { box, due, attempts, best, last, lastAt }
  favorites: {},   // id -> true
  sessions: [],    // { at, size, avg, cats, levels, engine }
  activity: {},    // 'YYYY-MM-DD' -> answered count
  settings: { theme: 'system', engine: 'auto', size: 10, levels: [0, 1, 2, 3], cats: [], order: 'weak' },
});

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw?.version === 2) {
      const d = defaults();
      return { ...d, ...raw, settings: { ...d.settings, ...raw.settings } };
    }
  } catch { /* corrupted or unavailable storage: start clean */ }
  return defaults();
}

export const state = load();
const listeners = new Set();

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* quota / private mode */ }
  listeners.forEach(fn => fn());
}
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));

export const today = (d = new Date()) => d.toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time

export function card(id) {
  return state.cards[id] || { box: 0, due: 0, attempts: 0, best: null, last: null, lastAt: 0 };
}

function bump(id, box, score) {
  const c = card(id);
  const now = Date.now();
  state.cards[id] = {
    box, due: now + INTERVALS[box] * DAY, attempts: c.attempts + 1,
    best: score == null ? c.best : Math.max(c.best ?? 0, score),
    last: score ?? c.last, lastAt: now,
  };
  const t = today();
  state.activity[t] = (state.activity[t] || 0) + 1;
}

/** Written answer graded 0..100. */
export function recordAnswer(id, score) {
  const c = card(id);
  const box = score >= 75 ? Math.min(5, c.box + 1) : score >= 45 ? Math.max(1, c.box) : 0;
  bump(id, box, score);
  save();
}

/** Flashcard self-assessment: 0 — не помню, 1 — сомневаюсь, 2 — помню. */
export function recordRecall(id, grade) {
  const c = card(id);
  const box = grade === 2 ? Math.min(5, c.box + 1) : grade === 1 ? Math.max(1, c.box) : 0;
  bump(id, box, null);
  save();
}

export function overrideCorrect(id) {
  const c = card(id);
  state.cards[id] = { ...c, box: Math.max(c.box, MASTERED_BOX), last: 100, best: 100, due: Date.now() + INTERVALS[MASTERED_BOX] * DAY };
  save();
}

export function toggleFavorite(id) {
  state.favorites[id] ? delete state.favorites[id] : (state.favorites[id] = true);
  save();
  return Boolean(state.favorites[id]);
}

export function addSession(s) {
  state.sessions.push({ at: Date.now(), ...s });
  state.sessions = state.sessions.slice(-200);
  save();
}

export const status = id => {
  const c = state.cards[id];
  if (!c || !c.attempts) return 'new';
  if (c.box >= MASTERED_BOX) return 'mastered';
  if (c.box === 0) return 'weak';
  return 'learning';
};
export const isDue = id => { const c = state.cards[id]; return Boolean(c?.attempts) && c.due <= Date.now(); };

export function streak() {
  let n = 0;
  const d = new Date();
  if (!state.activity[today(d)]) d.setDate(d.getDate() - 1); // today not started yet: streak still alive
  while (state.activity[today(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export function exportJSON() { return JSON.stringify(state, null, 2); }
export function importJSON(text) {
  const data = JSON.parse(text);
  if (data?.version !== 2) throw new Error('Неподдерживаемый формат файла');
  Object.assign(state, defaults(), data);
  save();
}
export function reset() { Object.assign(state, defaults()); save(); }
