// Persistent user state: spaced-repetition boxes, attempts, sessions, activity, settings.
// Stored in WebView2 localStorage (%LOCALAPPDATA%\InterviewPrep). Versioned for future migrations.
//
// Everything read from storage or from an imported file goes through `sanitize`, so a hand-edited,
// truncated or older file can never put NaN boxes, missing settings or wrong types into the app.

const KEY = 'interviewprep.state.v2';
const DAY = 86_400_000;
// Leitner intervals in days for boxes 0..5. Box >= 3 counts as «освоено».
const INTERVALS = [0, 1, 3, 7, 16, 35];
export const MASTERED_BOX = 3;
export const MAX_BOX = INTERVALS.length - 1;
const MAX_SESSIONS = 200;
const LEVEL_IDS = [0, 1, 2, 3];

const defaults = () => ({
  version: 2,
  cards: {},       // id -> { box, due, attempts, best, last, lastAt, prev }
  favorites: {},   // id -> true
  sessions: [],    // { at, size, avg, cats, levels, engine }
  activity: {},    // 'YYYY-MM-DD' (local date) -> answered count
  settings: { theme: 'system', lang: 'auto', contentLang: 'auto', engine: 'auto', size: 10, levels: [0, 1, 2, 3], cats: [], order: 'weak' },
});

// ---------- validation ----------

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const score100 = v => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), 0, 100) : null);
const boxOf = v => clamp(Math.trunc(finite(v, 0)), 0, MAX_BOX);

function sanitizeCard(c) {
  if (!isObj(c)) return null;
  const out = {
    box: boxOf(c.box),
    due: finite(c.due, 0),
    attempts: Math.max(0, Math.trunc(finite(c.attempts, 0))),
    best: score100(c.best),
    last: score100(c.last),
    lastAt: finite(c.lastAt, 0),
  };
  if (c.prev != null) out.prev = boxOf(c.prev);
  return out;
}

function sanitizeSettings(raw) {
  const d = defaults().settings;
  const s = { ...d, ...(isObj(raw) ? raw : {}) }; // unknown keys are kept: newer views may add settings
  if (!['system', 'light', 'dark'].includes(s.theme)) s.theme = d.theme;
  if (typeof s.engine !== 'string' || !s.engine) s.engine = d.engine;
  s.size = Number.isInteger(s.size) && s.size > 0 && s.size <= 500 ? s.size : d.size;
  const levels = Array.isArray(s.levels) ? [...new Set(s.levels.map(Number).filter(l => LEVEL_IDS.includes(l)))].sort() : [];
  s.levels = levels.length ? levels : d.levels;
  s.cats = Array.isArray(s.cats) ? [...new Set(s.cats.filter(c => typeof c === 'string' && c))] : [];
  if (!['weak', 'new', 'random'].includes(s.order)) s.order = d.order;
  return s;
}

/** Builds a complete, well-typed state from anything that claims to be version 2. */
function sanitize(raw) {
  const d = defaults();
  const out = { ...raw, ...d }; // unknown top-level keys survive (forward compatibility)
  if (isObj(raw.cards)) {
    for (const [id, c] of Object.entries(raw.cards)) { const s = sanitizeCard(c); if (s) out.cards[id] = s; }
  }
  if (isObj(raw.favorites)) {
    for (const [id, v] of Object.entries(raw.favorites)) if (v) out.favorites[id] = true;
  }
  if (Array.isArray(raw.sessions)) {
    out.sessions = raw.sessions.filter(s => isObj(s) && Number.isFinite(s.at)).slice(-MAX_SESSIONS);
  }
  if (isObj(raw.activity)) {
    for (const [day, n] of Object.entries(raw.activity)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(n) && n > 0) out.activity[day] = Math.round(n);
    }
  }
  out.settings = sanitizeSettings(raw.settings);
  return out;
}

// ---------- storage ----------

function storage() {
  try { return globalThis.localStorage ?? null; } catch { return null; } // access itself can throw
}

/** Keeps unreadable data aside instead of letting the next save overwrite it. */
function backupRaw(text) {
  try { storage()?.setItem(`${KEY}.backup-${Date.now()}`, text); } catch { /* nothing more we can do */ }
}

function load() {
  let text = null;
  try { text = storage()?.getItem(KEY) ?? null; } catch { return defaults(); }
  if (text == null) return defaults();
  try {
    const raw = JSON.parse(text);
    if (isObj(raw) && raw.version === 2) return sanitize(raw);
  } catch { /* corrupted: fall through */ }
  // corrupted, or written by a newer version of the app: start clean, but keep the original
  backupRaw(text);
  return defaults();
}

export const state = load();
const listeners = new Set();
let saveError = null;

/** The last storage failure (quota, private mode…), or null when the last save succeeded. */
export const storageError = () => saveError;

function persist() {
  const ls = storage();
  if (!ls) { saveError = new Error('Хранилище недоступно'); return false; }
  try {
    ls.setItem(KEY, JSON.stringify(state));
    saveError = null;
    return true;
  } catch (err) {
    // quota: drop old session history (the least valuable data) and try once more
    if (state.sessions.length > 20) {
      state.sessions = state.sessions.slice(-20);
      try { ls.setItem(KEY, JSON.stringify(state)); saveError = null; return true; } catch { /* below */ }
    }
    saveError = err instanceof Error ? err : new Error(String(err));
    return false;
  }
}

/** Persists the state and notifies listeners. Returns false when the data could not be written. */
export function save() {
  const ok = persist();
  for (const fn of [...listeners]) {
    try { fn(); } catch (err) { console.error(err); } // one broken listener must not break the others
  }
  return ok;
}
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));

// ---------- dates (always local time: the user's «day» is what matters for streaks and reviews) ----------

const pad = n => String(n).padStart(2, '0');
/** YYYY-MM-DD in local time. */
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Start of the local day `days` days after `now` (DST-safe: shifts calendar days, not 24h blocks). */
function dayStart(now, days) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}
/**
 * When a card in `box` becomes due. Box 0 is due right away; others at the start of the local day
 * N days later, so a card answered at 23:00 is due the next morning, not the next evening.
 */
const dueFor = (box, now) => (INTERVALS[box] ? dayStart(now, INTERVALS[box]) : now);

// ---------- cards ----------

export function card(id) {
  return state.cards[id] || { box: 0, due: 0, attempts: 0, best: null, last: null, lastAt: 0 };
}

function bump(id, box, score) {
  const c = card(id);
  const now = Date.now();
  state.cards[id] = {
    box, due: dueFor(box, now), attempts: c.attempts + 1,
    best: score == null ? c.best : Math.max(c.best ?? 0, score),
    last: score ?? c.last, lastAt: now,
    prev: c.box, // box before this answer: lets «засчитать как верный» re-grade it correctly
  };
  const t = today(new Date(now));
  state.activity[t] = (state.activity[t] || 0) + 1;
}

/** Leitner step: strong → next box; partial → one box back (never below 1); weak → box 0. */
function nextBox(box, grade) {
  if (grade === 2) return Math.min(MAX_BOX, box + 1);
  if (grade === 1) return Math.max(1, box - 1);
  return 0;
}

/** Written answer graded 0..100. */
export function recordAnswer(id, score) {
  const s = score100(typeof score === 'string' ? Number(score) : score) ?? 0;
  bump(id, nextBox(card(id).box, s >= 75 ? 2 : s >= 45 ? 1 : 0), s);
  return save();
}

/** Flashcard self-assessment: 0 — не помню, 1 — сомневаюсь, 2 — помню. */
export function recordRecall(id, grade) {
  bump(id, nextBox(card(id).box, grade === 2 ? 2 : grade === 1 ? 1 : 0), null);
  return save();
}

/**
 * The user disputes the grade of the answer just recorded and counts it as correct.
 * Re-grades from the box the card had *before* that answer (as a strong answer would) and
 * lifts it to at least «освоено». Idempotent: pressing it twice changes nothing.
 */
export function overrideCorrect(id) {
  const c = card(id);
  const before = c.prev ?? c.box;
  const box = Math.max(c.box, MASTERED_BOX, Math.min(MAX_BOX, before + 1));
  state.cards[id] = {
    ...c, box, last: 100, best: 100, attempts: Math.max(1, c.attempts),
    due: dueFor(box, c.lastAt || Date.now()),
  };
  return save();
}

export function toggleFavorite(id) {
  state.favorites[id] ? delete state.favorites[id] : (state.favorites[id] = true);
  save();
  return Boolean(state.favorites[id]);
}

export function addSession(s) {
  state.sessions.push({ at: Date.now(), ...s });
  state.sessions = state.sessions.slice(-MAX_SESSIONS);
  return save();
}

export const status = id => {
  const c = state.cards[id];
  if (!c || !c.attempts) return 'new';
  if (c.box >= MASTERED_BOX) return 'mastered';
  if (c.box === 0) return 'weak';
  return 'learning';
};
export const isDue = (id, now = Date.now()) => { const c = state.cards[id]; return Boolean(c?.attempts) && c.due <= now; };

/** Consecutive local days with at least one answer, ending today (or yesterday, if today is not started yet). */
export function streak(now = new Date()) {
  let n = 0;
  const d = new Date(now);
  if (!state.activity[today(d)]) d.setDate(d.getDate() - 1); // today not started yet: streak still alive
  while (state.activity[today(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

// ---------- import / export ----------

export function exportJSON() { return JSON.stringify(state, null, 2); }

function replaceState(next) {
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, next);
}

/** Replaces the whole state with an exported file. Throws (leaving the state untouched) on bad input. */
export function importJSON(text) {
  let data;
  try { data = JSON.parse(String(text ?? '').replace(/^﻿/, '')); } catch { throw new Error('Файл повреждён или это не JSON'); }
  if (!isObj(data) || data.version !== 2) throw new Error('Неподдерживаемый формат файла');
  if (data.cards != null && !isObj(data.cards)) throw new Error('Неподдерживаемый формат файла');
  const before = JSON.parse(JSON.stringify(state));
  replaceState(sanitize(data));
  if (!save()) {
    replaceState(before);
    save();
    throw new Error('Не удалось сохранить импортированный прогресс: хранилище недоступно или переполнено');
  }
}

export function reset() { replaceState(defaults()); return save(); }
