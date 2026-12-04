// Tests for js/bridge.js, js/checker.js and js/data.js with a fake WebView2 host and a fake fetch:
// AI vs offline choice, fallback on every kind of host failure, request timeouts, bank loading and
// question-id stability.
//
// Run: node tools/test_checker.mjs   (exit code 1 on failures)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setupLocale } from './test_i18n_setup.mjs';

const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'InterviewPrep', 'web');
const jsUrl = f => pathToFileURL(path.join(web, 'js', f)).href;

let failures = 0, passed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, e, msg = '') { if (JSON.stringify(a) !== JSON.stringify(e)) throw new Error(`${msg} expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`); }
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// ---------- fake environment (must exist before the modules are imported) ----------

const mem = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, writable: true,
  value: { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) },
});

/** Fake host: `handler(msg)` returns { ok, data, error } | 'never' | Promise of those. */
const host = {
  listeners: [], sent: [], handler: () => ({ ok: true, data: null }), throwOnPost: false,
  addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); },
  postMessage(msg) {
    if (this.throwOnPost) throw new Error('DataCloneError');
    this.sent.push(msg);
    if (msg.reqId == null) return;
    Promise.resolve(this.handler(msg)).then(reply => {
      if (reply === 'never') return;
      const data = { reqId: msg.reqId, ...reply };
      this.listeners.forEach(fn => fn({ data }));
    });
  },
};
globalThis.window = { chrome: { webview: host } };

await setupLocale('ru'); // host / error messages come from locales/<lang>/common.json
const bridge = await import(jsUrl('bridge.js'));
const checker = await import(jsUrl('checker.js'));
const data = await import(jsUrl('data.js'));
const store = await import(jsUrl('store.js'));

const question = { id: 'python:x', cat: 'python', l: 2, q: 'Что такое GIL и как он влияет на многопоточность?',
  k: ['блокировк|lock', 'один поток|одним потоком', 'multiprocessing|процесс'],
  a: 'Global Interpreter Lock позволяет только одному потоку выполнять байткод. Для CPU используют multiprocessing.' };
const good = 'GIL это блокировка интерпретатора: только один поток выполняет байткод, для CPU задач нужен multiprocessing';

const aiReplies = (statusReply, gradeReply) => msg => {
  if (msg.type === 'ai.status') return statusReply;
  if (msg.type === 'ai.grade') return typeof gradeReply === 'function' ? gradeReply(msg) : gradeReply;
  return { ok: false, error: 'unknown' };
};
async function enableAi(gradeReply) {
  host.handler = aiReplies({ ok: true, data: { configured: true, source: 'user', model: 'claude-test' } }, gradeReply);
  await checker.refreshAiStatus();
  store.state.settings.engine = 'auto';
}

// ---------- bridge ----------

test('bridge: request/response by reqId', async () => {
  host.handler = msg => ({ ok: true, data: { echo: msg.payload.x } });
  eq(await bridge.call('echo', { x: 5 }), { echo: 5 });
});

test('bridge: error reply rejects with the host message', async () => {
  host.handler = () => ({ ok: false, error: 'Нет ключа' });
  let msg = null;
  try { await bridge.call('x'); } catch (e) { msg = e.message; }
  eq(msg, 'Нет ключа');
});

test('bridge: timeout rejects, a late reply is ignored', async () => {
  let late = null;
  host.handler = msg => { late = msg; return 'never'; };
  let msg = null;
  try { await bridge.call('slow', {}, 20); } catch (e) { msg = e.message; }
  assert(/timed out/i.test(msg), 'timeout message (English fallback)');
  host.listeners.forEach(fn => fn({ data: { reqId: late.reqId, ok: true, data: 1 } })); // must not throw
});

test('bridge: host error codes are shown in the interface language', async () => {
  host.handler = () => ({ ok: false, error: 'Invalid API key', code: 'invalidKey' });
  let err = null;
  try { await bridge.call('x'); } catch (e) { err = e; }
  eq(err.code, 'invalidKey');
  eq(bridge.describeError(err), 'Неверный API-ключ');
  host.handler = () => ({ ok: false, error: 'Answer is too long', code: 'answerTooLong', args: { max: 8000 } });
  try { await bridge.call('x'); } catch (e) { err = e; }
  assert(/8000/.test(bridge.describeError(err)), 'params substituted');
  host.handler = () => ({ ok: false, error: 'Brand new problem', code: 'neverHeardOfIt' });
  try { await bridge.call('x'); } catch (e) { err = e; }
  eq(bridge.describeError(err), 'Brand new problem', 'unknown code falls back to the English message');
  await setupLocale('en');
  host.handler = () => ({ ok: false, error: 'x', code: 'rateLimit' });
  try { await bridge.call('x'); } catch (e) { err = e; }
  eq(bridge.describeError(err), 'Rate limit exceeded, try again in a minute');
  await setupLocale('ru');
});

test('bridge: postMessage failure rejects immediately (no timer leak)', async () => {
  host.throwOnPost = true;
  const t0 = Date.now();
  let err = null;
  try { await bridge.call('x', {}, 5000); } catch (e) { err = e; } finally { host.throwOnPost = false; }
  assert(err && Date.now() - t0 < 1000, 'rejected right away');
});

test('bridge: string messages (PostWebMessageAsString) are parsed, junk is ignored', async () => {
  host.handler = () => 'never';
  const p = bridge.call('x', {}, 1000);
  const reqId = host.sent.at(-1).reqId;
  host.listeners.forEach(fn => fn({ data: 'not json' }));
  host.listeners.forEach(fn => fn({ data: null }));
  host.listeners.forEach(fn => fn({ data: JSON.stringify({ reqId, ok: true, data: 'str' }) }));
  eq(await p, 'str');
});

// ---------- checker ----------

test('checker: AI not configured → offline', async () => {
  host.handler = aiReplies({ ok: true, data: { configured: false } });
  await checker.refreshAiStatus();
  assert(!checker.aiActive(), 'inactive');
  const r = await checker.check(question, good);
  eq(r.engine, 'offline');
});

test('checker: AI configured → AI result, normalised', async () => {
  await enableAi({ ok: true, data: { score: 87.6, correct_points: ['a', 5, ''], missing_points: null, mistakes: ['m'], summary: 'ok' } });
  assert(checker.aiActive(), 'active');
  eq(checker.getAiStatus().model, 'claude-test');
  const r = await checker.check(question, good);
  eq([r.engine, r.score, r.verdict, r.covered, r.missing, r.mistakes, r.summary], ['ai', 88, 'strong', ['a'], [], ['m'], 'ok']);
});

test('checker: score out of range is clamped', async () => {
  await enableAi({ ok: true, data: { score: 140 } });
  eq((await checker.check(question, good)).score, 100);
});

for (const [name, reply] of [
  ['non-numeric score', { ok: true, data: { score: 'abc' } }],
  ['null data', { ok: true, data: null }],
  ['NaN score', { ok: true, data: { score: NaN } }],
  ['host error', { ok: false, error: 'Неверный ключ API' }],
]) {
  test(`checker: ${name} → offline fallback with reason`, async () => {
    await enableAi(reply);
    const r = await checker.check(question, good);
    eq(r.engine, 'offline');
    assert(Number.isFinite(r.score) && r.score >= 75, `offline score used (${r.score})`);
    assert(typeof r.fallbackReason === 'string' && r.fallbackReason, 'reason given');
  });
}

test('checker: a coded host error becomes a localized fallbackReason; payload carries the UI language', async () => {
  let payload = null;
  await enableAi(msg => { payload = msg.payload; return { ok: false, error: 'Rate limit', code: 'rateLimit' }; });
  const r = await checker.check(question, good);
  eq(r.engine, 'offline');
  eq(r.fallbackReason, 'Превышен лимит запросов, попробуй через минуту');
  eq(payload.lang, 'ru');
});

test('checker: «не знаю» and empty answers do not call the AI', async () => {
  let calls = 0;
  await enableAi(() => { calls++; return { ok: true, data: { score: 50 } }; });
  for (const a of ['не знаю', 'Не знаю.', '', '   ', undefined]) {
    const r = await checker.check(question, a);
    eq([r.engine, r.score], ['offline', 0], `answer ${JSON.stringify(a)}`);
  }
  eq(calls, 0);
});

test('checker: engine = offline setting is respected', async () => {
  let calls = 0;
  await enableAi(() => { calls++; return { ok: true, data: { score: 50 } }; });
  store.state.settings.engine = 'offline';
  eq((await checker.check(question, good)).engine, 'offline');
  eq(calls, 0);
  store.state.settings.engine = 'auto';
});

test('checker: unknown level/category still sends a well-formed request', async () => {
  let payload = null;
  await enableAi(msg => { payload = msg.payload; return { ok: true, data: { score: 60 } }; });
  const r = await checker.check({ ...question, l: 9, cat: 'nope' }, good);
  eq(r.engine, 'ai');
  eq([payload.level, payload.category], ['', 'nope']);
});

test('checker: ai.status failure or garbage → not configured, aiActive never throws', async () => {
  host.handler = aiReplies({ ok: false, error: 'x' });
  await checker.refreshAiStatus();
  eq(checker.aiActive(), false);
  host.handler = aiReplies({ ok: true, data: null });
  await checker.refreshAiStatus();
  eq(checker.aiActive(), false);
  host.handler = aiReplies({ ok: true, data: { configured: 'yes' } });
  await checker.refreshAiStatus();
  eq(checker.aiActive(), false, 'only a real true enables AI');
});

test('checker: concurrent status refreshes — the latest wins', async () => {
  let n = 0;
  host.handler = msg => {
    if (msg.type !== 'ai.status') return { ok: false };
    const first = ++n === 1;
    return tick(first ? 40 : 5).then(() => ({ ok: true, data: { configured: first } }));
  };
  const a = checker.refreshAiStatus(), b = checker.refreshAiStatus();
  await Promise.all([a, b]);
  eq(checker.getAiStatus().configured, false, 'slow stale reply must not overwrite');
});

// ---------- data ----------

// Reference implementation of the id hash as shipped in v2.0.0: ids must never change.
function fnv1aV2(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

test('data: ids are cat:fnv1a(text), identical to v2.0.0', async () => {
  const b = data.buildBank([{ id: 'python', questions: [{ q: 'Что такое GIL?', a: 'x', l: 1 }] }]);
  eq(b.questions[0].id, `python:${fnv1aV2('Что такое GIL?')}`);
  const real = JSON.parse(fs.readFileSync(path.join(web, 'data', 'python.json'), 'utf8'));
  const built = data.buildBank([real]);
  for (const q of built.questions.filter(x => !x.id.includes('~'))) assert(q.id === `python:${fnv1aV2(q.q)}`, q.q);
});

test('data: duplicates, malformed entries, repeated categories', async () => {
  const b = data.buildBank([
    { id: 'a', questions: [{ q: 'same', a: '1', l: 0 }, { q: 'same', a: '2', l: 0 }, { q: 5 }, null, { q: 'other', a: '3', l: 1 }] },
    { id: 'a', questions: [{ q: 'dup cat', a: '', l: 0 }] },
  ]);
  eq(b.questions.map(q => q.id), [`a:${fnv1aV2('same')}`, `a:${fnv1aV2('same')}~2`, `a:${fnv1aV2('other')}`]);
  eq(b.byId.size, 3, 'every question reachable by id');
  eq(b.categories.length, 1);
  let threw = false;
  try { data.buildBank([{ id: 'x' }]); } catch { threw = true; }
  assert(threw, 'category without questions rejected');
});

test('data: every question in the real bank has a unique id', async () => {
  const ids = JSON.parse(fs.readFileSync(path.join(web, 'data', 'index.json'), 'utf8'));
  const cats = ids.map(id => JSON.parse(fs.readFileSync(path.join(web, 'data', `${id}.json`), 'utf8')));
  const b = data.buildBank(cats);
  eq(b.byId.size, b.questions.length);
  const dups = b.questions.filter(q => q.id.includes('~')).map(q => `${q.cat}: ${q.q}`);
  if (dups.length) console.log(`      note: duplicate question texts in the bank: ${dups.join(' | ')}`);
});

test('data: loadBank — concurrent calls load once; failure can be retried', async () => {
  let fail = true, fetches = 0;
  globalThis.fetch = async url => {
    fetches++;
    await tick(5);
    if (url === 'data/index.json') return { ok: true, status: 200, json: async () => ['a'] };
    if (fail) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ id: 'a', name: 'A', questions: [{ q: 'q1', a: 'a1', l: 0 }] }) };
  };
  let err = null;
  try { await data.loadBank(); } catch (e) { err = e; }
  assert(err && /HTTP 500/.test(err.message), 'first load fails');
  eq(data.bank.questions.length, 0, 'nothing half-loaded');
  fail = false;
  const [b1, b2] = await Promise.all([data.loadBank(), data.loadBank()]);
  assert(b1 === b2 && b1 === data.bank, 'same bank object');
  eq(data.bank.questions.length, 1, 'no duplicates');
  const before = fetches;
  await data.loadBank();
  eq(fetches, before, 'cached after success');
});

test('data: select filters and search ignores ё/е and case', async () => {
  Object.assign(data.bank, data.buildBank([{ id: 'a', questions: [
    { q: 'Что такое объём памяти?', a: 'x', l: 0 }, { q: 'Second', a: 'Ещё', l: 3 }] }]));
  eq(data.select({ query: 'ОБЪЕМ' }).length, 1);
  eq(data.select({ query: 'еще' }).length, 1);
  eq(data.select({ levels: [3] }).length, 1);
  eq(data.select({ cats: ['zzz'] }).length, 0);
});

// ---------- run ----------

for (const t of tests) {
  try { await t.fn(); passed++; } catch (err) { failures++; console.log(`FAIL  ${t.name}\n      ${err.message}`); }
}
console.log(`checker/bridge/data: ${passed} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
