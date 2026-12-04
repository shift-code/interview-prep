// Tests for js/store.js: Leitner boxes, due dates, streak, migration of corrupted data, import/export,
// storage failures. Runs store.js against a fake localStorage; each scenario gets a fresh module instance.
//
// Run: node tools/test_store.mjs   (exit code 1 on failures)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupLocale } from './test_i18n_setup.mjs';

await setupLocale('ru'); // error messages come from locales/<lang>/common.json

const storeUrl = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)),
  '..', 'src', 'InterviewPrep', 'web', 'js', 'store.js')).href;

const KEY = 'interviewprep.state.v2';
const DAY = 86_400_000;

// ---------- harness ----------

let failures = 0, passed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(actual, expected, msg = '') {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e}, got ${a}`);
}

class FakeStorage {
  constructor(init = {}) { this.data = new Map(Object.entries(init)); this.failWrites = false; this.quota = Infinity; }
  getItem(k) { return this.data.has(k) ? this.data.get(k) : null; }
  setItem(k, v) {
    if (this.failWrites) throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
    if (String(v).length > this.quota) throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
    this.data.set(k, String(v));
  }
  removeItem(k) { this.data.delete(k); }
  keys() { return [...this.data.keys()]; }
}

let instance = 0;
const realNow = Date.now;
let fakeNow = null;
Date.now = () => (fakeNow ?? realNow());
const at = iso => { fakeNow = new Date(iso).getTime(); return fakeNow; };

/** Fresh store module over the given storage (or a throwing localStorage when `ls === 'throw'`). */
async function freshStore(ls = new FakeStorage()) {
  if (ls === 'throw') {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  } else {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: ls, writable: true });
  }
  const mod = await import(`${storeUrl}?i=${++instance}`);
  return { s: mod, ls };
}
const saved = ls => JSON.parse(ls.getItem(KEY));
const localMidnight = (y, m, d) => new Date(y, m - 1, d).getTime();

// ---------- loading & migration ----------

test('empty storage → defaults', async () => {
  const { s } = await freshStore();
  eq(s.state.version, 2);
  eq(s.state.cards, {});
  eq(s.state.settings.levels, [0, 1, 2, 3]);
  eq(s.state.settings.size, 10);
});

test('corrupted JSON → clean start, original kept in a backup key', async () => {
  const ls = new FakeStorage({ [KEY]: '{"version":2,"cards":{' });
  const { s } = await freshStore(ls);
  eq(s.state.cards, {});
  const backups = ls.keys().filter(k => k.startsWith(KEY + '.backup-'));
  eq(backups.length, 1, 'backup count');
  eq(ls.getItem(backups[0]), '{"version":2,"cards":{', 'backup content');
});

test('state from a newer app version is not silently overwritten', async () => {
  const future = JSON.stringify({ version: 3, cards: { a: { box: 9 } } });
  const ls = new FakeStorage({ [KEY]: future });
  const { s } = await freshStore(ls);
  eq(s.state.version, 2);
  s.save();
  assert(ls.keys().some(k => k.startsWith(KEY + '.backup-') && ls.getItem(k) === future), 'v3 data backed up');
});

test('malformed v2 fields are sanitized, unknown keys survive', async () => {
  const ls = new FakeStorage({
    [KEY]: JSON.stringify({
      version: 2,
      cards: {
        ok: { box: 2, due: 5, attempts: 3, best: 80, last: 60, lastAt: 7 },
        big: { box: 9, due: 'x', attempts: -2, best: 'a', last: 250 },
        nan: { box: null, due: null },
        junk: 'string',
      },
      favorites: { a: true, b: false, c: 1 },
      sessions: 'nope',
      activity: { '2026-12-01': 3, 'garbage': 1, '2026-12-02': -1, '2026-12-03': 'x' },
      settings: { levels: 'abc', size: -5, theme: 'neon', order: 'bogus', cats: ['go', 5, null, 'go'], futureFlag: true },
      notes: { kept: 1 },
    }),
  });
  const { s } = await freshStore(ls);
  eq(s.state.cards.ok, { box: 2, due: 5, attempts: 3, best: 80, last: 60, lastAt: 7 });
  eq(s.state.cards.big, { box: 5, due: 0, attempts: 0, best: null, last: 100, lastAt: 0 });
  eq(s.state.cards.nan.box, 0);
  assert(!('junk' in s.state.cards), 'non-object card dropped');
  eq(s.state.favorites, { a: true, c: true });
  eq(s.state.sessions, []);
  eq(s.state.activity, { '2026-12-01': 3 });
  eq(s.state.settings.levels, [0, 1, 2, 3]);
  eq(s.state.settings.size, 10);
  eq(s.state.settings.theme, 'system');
  eq(s.state.settings.order, 'weak');
  eq(s.state.settings.cats, ['go']);
  eq(s.state.settings.futureFlag, true, 'unknown setting kept');
  eq(s.state.notes, { kept: 1 }, 'unknown top-level key kept');
  eq(s.status('big'), 'new', 'card with 0 attempts is new');
});

test('settings partially missing (older file) get defaults merged in', async () => {
  const ls = new FakeStorage({ [KEY]: JSON.stringify({ version: 2, settings: { theme: 'dark', levels: [2, '3', 7] } }) });
  const { s } = await freshStore(ls);
  eq(s.state.settings.theme, 'dark');
  eq(s.state.settings.levels, [2, 3]);
  eq(s.state.settings.engine, 'auto');
  eq(s.state.cards, {});
});

test('localStorage that throws on access → defaults, save reports failure', async () => {
  const { s } = await freshStore('throw');
  eq(s.state.cards, {});
  let called = 0;
  s.onChange(() => called++);
  eq(s.save(), false);
  assert(s.storageError(), 'storageError set');
  eq(called, 1, 'listeners still notified');
});

// ---------- dates ----------

test('today() is the local calendar date, not UTC', async () => {
  process.env.TZ = 'Asia/Yerevan'; // UTC+4
  const { s } = await freshStore();
  eq(s.today(new Date('2026-12-04T22:30:00Z')), '2026-12-05');
  process.env.TZ = 'America/Los_Angeles'; // UTC-8
  eq(s.today(new Date('2026-12-05T03:00:00Z')), '2026-12-04');
  process.env.TZ = 'Asia/Yerevan';
});

test('activity is counted on the local day of the answer', async () => {
  process.env.TZ = 'Asia/Yerevan';
  const { s } = await freshStore();
  at('2026-12-04T21:00:00Z'); // 01:00 on Dec 5 in Yerevan
  s.recordAnswer('q', 90);
  eq(s.state.activity, { '2026-12-05': 1 });
});

// ---------- Leitner ----------

test('box transitions: strong +1 (max 5), partial −1 (min 1), weak → 0', async () => {
  process.env.TZ = 'Asia/Yerevan';
  const { s } = await freshStore();
  at('2026-12-04T08:00:00Z');
  s.recordAnswer('q', 80); eq(s.card('q').box, 1, 'new + strong');
  s.recordAnswer('q', 75); eq(s.card('q').box, 2, 'threshold 75 is strong');
  s.recordAnswer('q', 100); s.recordAnswer('q', 100); s.recordAnswer('q', 100); s.recordAnswer('q', 100);
  eq(s.card('q').box, 5, 'capped at 5');
  s.recordAnswer('q', 60); eq(s.card('q').box, 4, 'partial from 5 drops one box');
  s.recordAnswer('q', 45); eq(s.card('q').box, 3, 'threshold 45 is partial');
  s.recordAnswer('q', 44); eq(s.card('q').box, 0, 'weak resets');
  s.recordAnswer('q', 50); eq(s.card('q').box, 1, 'partial from 0 goes to 1');
  const c = s.card('q');
  eq(c.attempts, 10);
  eq(c.best, 100);
  eq(c.last, 50);
  eq(s.status('q'), 'learning');
});

test('non-numeric scores never corrupt a card', async () => {
  const { s } = await freshStore();
  s.recordAnswer('q', NaN);
  s.recordAnswer('q', undefined);
  s.recordAnswer('q', 140);
  s.recordAnswer('r', '80');
  const c = s.card('q');
  eq([c.box, c.best, c.last], [1, 100, 100]);
  assert(Number.isFinite(c.due), 'due finite');
  eq(s.card('r').box, 1, 'numeric string accepted');
});

test('due dates fall on the start of a local day; box 0 is due immediately', async () => {
  process.env.TZ = 'Asia/Yerevan';
  const { s } = await freshStore();
  at('2026-12-04T19:00:00Z'); // 23:00 local
  s.recordAnswer('q', 90); // box 1 → tomorrow
  eq(s.card('q').due, localMidnight(2026, 12, 5));
  assert(!s.isDue('q'), 'not due the same evening');
  assert(s.isDue('q', new Date('2026-12-05T04:00:00Z').getTime()), 'due next morning (08:00 local)');
  s.recordAnswer('w', 10);
  eq(s.card('w').due, fakeNow);
  assert(s.isDue('w'), 'weak card due right away');
  assert(!s.isDue('never'), 'unanswered card is never due');
});

test('due dates across a DST change stay on local midnight', async () => {
  process.env.TZ = 'Europe/Berlin'; // DST starts 2026-03-29
  const { s } = await freshStore();
  at('2026-03-28T22:30:00Z'); // 23:30 local on Mar 28
  s.recordAnswer('a', 90); // box 1
  eq(s.card('a').due, localMidnight(2026, 3, 29));
  s.state.cards.b = { box: 1, due: 0, attempts: 1, best: 90, last: 90, lastAt: 0 };
  s.recordAnswer('b', 90); // box 2 → 3 days
  eq(s.card('b').due, localMidnight(2026, 3, 31));
  eq(new Date(s.card('b').due).getHours(), 0);
  process.env.TZ = 'Asia/Yerevan';
});

test('recall grades', async () => {
  const { s } = await freshStore();
  s.recordRecall('q', 2); s.recordRecall('q', 2); s.recordRecall('q', 2);
  eq(s.card('q').box, 3);
  s.recordRecall('q', 1); eq(s.card('q').box, 2);
  s.recordRecall('q', 0); eq(s.card('q').box, 0);
  s.recordRecall('q', 'junk'); eq(s.card('q').box, 0, 'unknown grade = не помню');
  eq(s.card('q').best, null, 'recall does not invent a score');
  eq(s.card('q').attempts, 6);
});

// ---------- overrideCorrect ----------

test('override after a weak answer re-grades from the previous box', async () => {
  const { s } = await freshStore();
  at('2026-12-04T08:00:00Z');
  for (let i = 0; i < 4; i++) s.recordAnswer('q', 90);
  eq(s.card('q').box, 4);
  s.recordAnswer('q', 20);
  eq(s.card('q').box, 0);
  s.overrideCorrect('q');
  eq(s.card('q').box, 5, 'box 4 + strong answer');
  eq([s.card('q').last, s.card('q').best], [100, 100]);
  eq(s.card('q').attempts, 5, 'override does not count as another attempt');
  const once = JSON.stringify(s.card('q'));
  s.overrideCorrect('q');
  eq(JSON.stringify(s.card('q')), once, 'idempotent');
  eq(s.card('q').due, localMidnight(2027, 1, 8), 'box 5 interval (35 days) from the answer day');
});

test('override on a new card that was answered weakly → mastered', async () => {
  const { s } = await freshStore();
  s.recordAnswer('q', 10);
  eq(s.status('q'), 'weak');
  s.overrideCorrect('q');
  eq(s.card('q').box, s.MASTERED_BOX);
  eq(s.status('q'), 'mastered');
  assert(!s.isDue('q'), 'not due right after override');
});

test('override on a legacy card without prev keeps old semantics', async () => {
  const ls = new FakeStorage({ [KEY]: JSON.stringify({ version: 2, cards: { q: { box: 0, due: 1, attempts: 2, best: 30, last: 30, lastAt: 1 } } }) });
  const { s } = await freshStore(ls);
  s.overrideCorrect('q');
  eq(s.card('q').box, 3);
  eq(s.card('q').attempts, 2);
});

test('override never lowers a higher box', async () => {
  const { s } = await freshStore();
  for (let i = 0; i < 5; i++) s.recordAnswer('q', 90);
  s.overrideCorrect('q');
  eq(s.card('q').box, 5);
});

// ---------- streak ----------

test('streak counts consecutive local days and survives an unstarted today', async () => {
  process.env.TZ = 'Asia/Yerevan';
  const { s } = await freshStore();
  const now = new Date(2026, 11, 4, 10, 0); // Dec 4, local
  s.state.activity = { '2026-12-04': 2, '2026-12-03': 1, '2026-12-02': 5, '2026-11-30': 1 };
  eq(s.streak(now), 3);
  delete s.state.activity['2026-12-04'];
  eq(s.streak(now), 2, 'today not started yet');
  delete s.state.activity['2026-12-03'];
  eq(s.streak(now), 0, 'gap of a full day breaks the streak');
  s.state.activity = {};
  eq(s.streak(now), 0);
});

test('streak across month/year boundaries and DST', async () => {
  process.env.TZ = 'Europe/Berlin';
  const { s } = await freshStore();
  s.state.activity = { '2026-01-01': 1, '2025-12-31': 1, '2025-12-30': 1 };
  eq(s.streak(new Date(2026, 0, 1, 0, 5)), 3);
  s.state.activity = { '2026-03-30': 1, '2026-03-29': 1, '2026-03-28': 1, '2026-03-27': 1 };
  eq(s.streak(new Date(2026, 2, 30, 0, 30)), 4, 'DST night does not skip or repeat a day');
  process.env.TZ = 'Asia/Yerevan';
});

test('answering just after local midnight extends the streak', async () => {
  process.env.TZ = 'Asia/Yerevan';
  const { s } = await freshStore();
  at('2026-12-03T16:00:00Z'); s.recordAnswer('a', 90); // Dec 3, 20:00 local
  at('2026-12-03T20:30:00Z'); s.recordAnswer('b', 90); // Dec 4, 00:30 local (still Dec 3 in UTC)
  eq(Object.keys(s.state.activity).sort(), ['2026-12-03', '2026-12-04']);
  eq(s.streak(new Date(fakeNow)), 2);
});

// ---------- import / export / reset ----------

test('export → import round trip', async () => {
  const { s, ls } = await freshStore();
  s.recordAnswer('q', 90); s.toggleFavorite('q'); s.addSession({ size: 1, avg: 90, cats: [], levels: [0], engine: 'offline' });
  s.state.settings.theme = 'dark'; s.save();
  const text = s.exportJSON();
  const { s: s2, ls: ls2 } = await freshStore();
  s2.importJSON(text);
  eq(JSON.parse(s2.exportJSON()), JSON.parse(text));
  eq(saved(ls2), saved(ls));
});

test('import rejects bad files and leaves state untouched', async () => {
  const { s } = await freshStore();
  s.recordAnswer('q', 90);
  const before = s.exportJSON();
  const bad = ['not json', '', 'null', '[]', '42', '{"version":1}', '{"cards":{}}', '{"version":2,"cards":[1,2]}', '{"version":2,"cards":"x"}'];
  for (const text of bad) {
    let threw = false;
    try { s.importJSON(text); } catch (err) { threw = true; assert(/[А-Яа-я]/.test(err.message), `russian message for ${text}`); }
    assert(threw, `should reject ${JSON.stringify(text)}`);
  }
  eq(s.exportJSON(), before);
});

test('import errors follow the interface language', async () => {
  const { s } = await freshStore();
  const messages = async lang => {
    await setupLocale(lang);
    const out = [];
    for (const text of ['not json', '{"version":1}']) { try { s.importJSON(text); } catch (err) { out.push(err.message); } }
    return out;
  };
  const en = await messages('en'), ru = await messages('ru');
  eq(en.length, 2); eq(ru.length, 2);
  assert(en.every(m => !/[А-Яа-я]/.test(m) && !m.startsWith('common.')), `english messages: ${en}`);
  assert(ru.every(m => /[А-Яа-я]/.test(m)), `russian messages: ${ru}`);
});

test('import sanitizes a partial file and accepts a BOM', async () => {
  const { s, ls } = await freshStore();
  s.state.custom = 1;
  s.importJSON('﻿' + JSON.stringify({ version: 2, cards: { q: { box: 3, attempts: 2, due: 0 } }, settings: { size: 15 } }));
  eq(s.card('q').box, 3);
  eq(s.state.settings.size, 15);
  eq(s.state.settings.levels, [0, 1, 2, 3]);
  eq(s.state.sessions, []);
  assert(!('custom' in s.state), 'old keys removed on import');
  eq(saved(ls).cards.q.box, 3, 'persisted');
});

test('import that cannot be persisted is rolled back', async () => {
  const { s, ls } = await freshStore();
  s.recordAnswer('q', 90);
  const before = s.exportJSON();
  ls.failWrites = true;
  let threw = false;
  try { s.importJSON(JSON.stringify({ version: 2, cards: { other: { box: 5, attempts: 1 } } })); } catch { threw = true; }
  assert(threw, 'import should fail');
  eq(s.exportJSON(), before);
});

test('reset keeps the same state object and clears everything', async () => {
  const { s, ls } = await freshStore();
  const ref = s.state;
  s.recordAnswer('q', 90); s.state.extra = 1;
  s.reset();
  assert(s.state === ref, 'same object (views hold a reference)');
  eq(s.state.cards, {});
  assert(!('extra' in s.state), 'extra keys removed');
  eq(saved(ls).cards, {});
});

// ---------- storage failures ----------

test('quota error: save() returns false, listeners still run, data stays in memory', async () => {
  const { s, ls } = await freshStore();
  let calls = 0;
  s.onChange(() => calls++);
  ls.failWrites = true;
  eq(s.recordAnswer('q', 90), false);
  assert(s.storageError()?.name === 'QuotaExceededError', 'error exposed');
  eq(calls, 1);
  eq(s.card('q').box, 1, 'in-memory state updated');
  ls.failWrites = false;
  eq(s.save(), true);
  eq(s.storageError(), null, 'error cleared after a successful save');
});

test('quota error: old session history is trimmed to make room', async () => {
  const { s, ls } = await freshStore();
  for (let i = 0; i < 150; i++) s.state.sessions.push({ at: i, size: 10, avg: 50, cats: ['python', 'javascript'], levels: [0, 1, 2, 3], engine: 'offline' });
  const full = JSON.stringify(s.state).length;
  ls.quota = full - 1000;
  eq(s.save(), true, 'saved after trimming');
  eq(s.state.sessions.length, 20);
  eq(saved(ls).sessions.length, 20);
});

test('a throwing listener does not block the others', async () => {
  const { s } = await freshStore();
  const origError = console.error; console.error = () => {};
  let ok = 0;
  s.onChange(() => { throw new Error('boom'); });
  s.onChange(() => ok++);
  try { s.save(); } finally { console.error = origError; }
  eq(ok, 1);
});

test('onChange returns an unsubscribe function', async () => {
  const { s } = await freshStore();
  let n = 0;
  const off = s.onChange(() => n++);
  s.save(); off(); s.save();
  eq(n, 1);
});

test('favorites and session cap', async () => {
  const { s } = await freshStore();
  eq(s.toggleFavorite('q'), true);
  eq(s.toggleFavorite('q'), false);
  eq(s.state.favorites, {});
  for (let i = 0; i < 230; i++) s.addSession({ size: 1, avg: i });
  eq(s.state.sessions.length, 200);
  eq(s.state.sessions.at(-1).avg, 229);
});

// ---------- run ----------

process.env.TZ = 'Asia/Yerevan';
for (const t of tests) {
  fakeNow = null;
  try { await t.fn(); passed++; } catch (err) { failures++; console.log(`FAIL  ${t.name}\n      ${err.message}`); }
}
console.log(`store: ${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
