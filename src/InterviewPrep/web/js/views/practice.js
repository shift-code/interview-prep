import { bank, LEVELS, select } from '../data.js';
import { state, save, card, status, recordAnswer, overrideCorrect, addSession } from '../store.js';
import { check, aiActive, getAiStatus } from '../checker.js';
import { gradeOffline, verdictFor } from '../grader.js';
import { normalize, stem, stemMatch, tokenize, isStop } from '../text.js';
import { icon, esc, md, ring, catMark, levelTag, shuffle, toast, fmtDuration } from '../ui.js';
import { t, th } from '../i18n.js';
import { describeError } from '../bridge.js';

// ---------------------------------------------------------------------------------------------
// Module-level state: the session survives leaving the page, so the user can come back to it
// (with the draft answer and the per-question clock intact).
// ---------------------------------------------------------------------------------------------
let session = null;
let draft = { cats: null, levels: null };
let compareMode = 'side';   // result screen: 'side' (answer | reference) or 'ref' (reference only)
let mounted = null;         // { render } of the live view, null while another page is open

const SIZES = [5, 10, 15, 20, 30];
const ORDERS = ['weak', 'new', 'random'];
const PRIORITY = { weak: 0, learning: 1, new: 2, mastered: 3 };
const STRONG = 75;
const SKIP_WAIT_MS = 5000;  // after this, a slow AI check can be replaced by the offline analysis

const PRESETS = [
  { id: 'warmup', icon: 'flame', size: 5, order: 'weak' },
  { id: 'fresh', icon: 'star', size: 10, order: 'new' },
  { id: 'mistakes', icon: 'review', size: 10, order: 'mistakes' },
  { id: 'marathon', icon: 'target', size: 30, order: 'random' },
];

const words = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const toneOf = score => verdictFor(score).tone;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- question selection ----------

function poolFor(order, cats, levels) {
  let pool = select({ cats, levels });
  if (order === 'new') pool = pool.filter(q => status(q.id) === 'new');
  else if (order === 'mistakes') pool = pool.filter(q => ['weak', 'learning'].includes(status(q.id)));
  return pool;
}

function pickQuestions({ cats, levels, size, order }) {
  const pool = shuffle(poolFor(order, cats, levels));
  if (order === 'weak' || order === 'mistakes') {
    pool.sort((a, b) => (PRIORITY[status(a.id)] - PRIORITY[status(b.id)]) || (card(a.id).due - card(b.id).due));
  }
  return pool.slice(0, size).map(q => q.id);
}

// ---------- session lifecycle ----------

function start(ids, config) {
  session = {
    ids, i: 0, results: [], phase: 'answer', config, answer: '', saved: false,
    startedAt: Date.now(), qAcc: 0, qRun: Date.now(), qMs: 0, token: null,
  };
}

/** Time spent on the current question; the clock is paused while the page is not open. */
const elapsed = s => s.qAcc + (s.qRun ? Date.now() - s.qRun : 0);
function pauseClock(s) { if (s?.qRun) { s.qAcc += Date.now() - s.qRun; s.qRun = null; } }
function resumeClock(s) { if (s?.phase === 'answer' && !s.qRun) s.qRun = Date.now(); }

/** Saves the session to history once (also for sessions finished early). */
function finalize(s) {
  s.token = null;
  if (!s.saved && s.results.length) {
    const avg = Math.round(s.results.reduce((a, r) => a + r.result.score, 0) / s.results.length);
    addSession({
      size: s.results.length, avg, engine: s.results[0].result.engine,
      cats: s.config.cats || [], levels: s.config.levels || [0, 1, 2, 3],
    });
    s.saved = true;
  }
}

const rerender = () => mounted?.render();

// ---------- view ----------

export default function practice(root, params) {
  if (params.ids) {
    const ids = params.ids.split(',').filter(id => bank.byId.has(id));
    if (session && !session.saved) finalize(session);
    if (ids.length) start(ids, { cats: [], levels: [0, 1, 2, 3], single: ids.length === 1 });
    else { session = null; toast(t('practice.toast.notFound')); }
    history.replaceState(null, '', '#/practice');
  } else if (params.cats || params.levels) {
    if (session && !session.saved) finalize(session);
    session = null;
    draft.cats = params.cats ? params.cats.split(',').filter(id => bank.catById.has(id)) : [];
    const lv = params.levels ? params.levels.split(',').map(Number).filter(l => LEVELS[l]) : [];
    draft.levels = lv.length ? lv : [...state.settings.levels];
    history.replaceState(null, '', '#/practice');
  }

  let timer = null;
  const render = () => {
    clearInterval(timer);
    timer = null;
    if (!session) return renderSetup(root);
    if (session.phase === 'summary') return renderSummary(root);
    if (session.phase === 'result') return renderResult(root);
    renderQuestion(root);
    timer = setInterval(() => tick(root), 1000);
  };

  async function submit(giveUp = false) {
    const s = session;
    if (!s || s.phase !== 'answer') return;              // double submit / wrong phase
    const text = giveUp ? '' : s.answer.trim();
    if (!giveUp && text.length < 3) {
      toast(t('practice.answer.tooShort'));
      root.querySelector('[data-answer]')?.focus();
      return;
    }
    pauseClock(s);
    s.qMs = elapsed(s);
    s.phase = 'checking';
    s.checkStartedAt = Date.now();
    s.pending = text;
    const token = s.token = {};
    render();
    const q = bank.byId.get(s.ids[s.i]);
    let result;
    try { result = await check(q, text); } catch (err) { result = { ...gradeOffline(q, text), fallbackReason: describeError(err) }; }
    accept(s, token, result);
  }

  /** Applies a grading result, unless the check was cancelled or superseded meanwhile. */
  function accept(s, token, result) {
    if (session !== s || s.phase !== 'checking' || s.token !== token) return;
    const id = s.ids[s.i];
    s.token = null;
    recordAnswer(id, result.score);
    s.results.push({ id, answer: s.pending, result, ms: s.qMs, fresh: true });
    s.phase = 'result';
    s.resultAt = Date.now();
    rerender();                                           // only if the page is still open
  }

  function skipWait() {
    const s = session;
    if (!s || s.phase !== 'checking') return;
    const q = bank.byId.get(s.ids[s.i]);
    accept(s, s.token, { ...gradeOffline(q, s.pending), skipped: true });
  }

  function next() {
    const s = session;
    if (!s || s.phase !== 'result') return;
    s.i++;
    s.answer = '';
    if (s.i >= s.ids.length) { finalize(s); s.phase = 'summary'; }
    else { s.phase = 'answer'; s.qAcc = 0; s.qRun = Date.now(); s.qMs = 0; }
    render();
    root.scrollTop = 0;
  }

  function quit(force = false) {
    const s = session;
    if (!s) return;
    if (!force && s.phase === 'answer' && s.answer.trim()) {
      const box = root.querySelector('[data-confirm]');
      if (box) { box.hidden = false; box.querySelector('[data-act=quit-yes]')?.focus(); return; }
    }
    if (!s.results.length) { session = null; return render(); }
    finalize(s);
    s.phase = 'summary';
    render();
  }

  function startWith(cfg) {
    const ids = pickQuestions(cfg);
    if (!ids.length) { toast(t('practice.toast.noQuestions')); return; }
    state.settings.cats = cfg.cats;
    state.settings.levels = cfg.levels;
    save();
    start(ids, cfg);
    render();
  }

  const currentFilters = () => ({ cats: draft.cats ?? state.settings.cats, levels: draft.levels ?? state.settings.levels });

  root.onclick = e => {
    const el = e.target.closest('[data-act],[data-cat],[data-level],[data-size],[data-order],[data-preset],[data-view]');
    if (!el || el.disabled) return;
    const s = state.settings;
    if (el.dataset.cat !== undefined) {
      const id = el.dataset.cat;
      const set = new Set(currentFilters().cats);
      if (id === '*') set.clear(); else set.has(id) ? set.delete(id) : set.add(id);
      draft.cats = [...set];
      return render();
    }
    if (el.dataset.level !== undefined) {
      const l = Number(el.dataset.level);
      const set = new Set(currentFilters().levels);
      if (set.has(l) && set.size === 1) return toast(t('practice.toast.needLevel'));
      set.has(l) ? set.delete(l) : set.add(l);
      draft.levels = [...set].sort((a, b) => a - b);
      return render();
    }
    if (el.dataset.size) { s.size = Number(el.dataset.size); save(); return render(); }
    if (el.dataset.order) { s.order = el.dataset.order; save(); return render(); }
    if (el.dataset.preset) {
      const p = PRESETS.find(x => x.id === el.dataset.preset);
      return startWith({ ...currentFilters(), size: p.size, order: p.order, preset: p.id });
    }
    if (el.dataset.view) {
      compareMode = el.dataset.view;
      const box = root.querySelector('.pr-compare');
      box?.classList.toggle('mode-ref', compareMode === 'ref');
      box?.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === compareMode));
      return;
    }
    switch (el.dataset.act) {
      case 'start': return startWith({ ...currentFilters(), size: s.size, order: s.order });
      case 'submit': return submit(false);
      case 'giveup': return submit(true);
      case 'skip-wait': return skipWait();
      case 'next': return next();
      case 'override': {
        const r = session?.results.at(-1);
        if (!r || r.result.overridden) return;
        overrideCorrect(r.id);
        r.result = { ...r.result, score: 100, verdict: 'strong', overridden: true };
        r.fresh = true;
        toast(t('practice.result.overrideToast'));
        return render();
      }
      case 'quit': return quit(false);
      case 'quit-yes': return quit(true);
      case 'quit-no': {
        const box = root.querySelector('[data-confirm]');
        if (box) box.hidden = true;
        return root.querySelector('[data-answer]')?.focus();
      }
      case 'again': session = null; return render();
      case 'same': {
        const { cats, levels, size, order, preset } = session.config;
        return startWith({ cats, levels, size, order, preset });
      }
      case 'retry': {
        const weak = session.results.filter(r => r.result.score < STRONG).map(r => r.id);
        if (!weak.length) return;
        start(shuffle([...new Set(weak)]), { ...session.config, preset: null, retry: true });
        return render();
      }
    }
  };

  root.oninput = e => {
    if (!e.target.matches('[data-answer]') || !session) return;
    session.answer = e.target.value;
    autosize(e.target);
    updateCounter(root);
  };

  const onKey = e => {
    if (e.defaultPrevented || e.isComposing) return;
    const field = e.target.closest?.('input,textarea,select');
    const button = e.target.closest?.('button,summary,a');
    if (e.key === 'Escape') {
      const box = root.querySelector('[data-confirm]');
      if (box && !box.hidden) { e.preventDefault(); box.hidden = true; root.querySelector('[data-answer]')?.focus(); }
      return;
    }
    if (e.key !== 'Enter' || e.repeat || e.altKey || e.shiftKey) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!session) {
      // Enter starts the session from anywhere on the setup screen (Space still toggles a focused chip),
      // except on the preset cards and the start button themselves, which handle it natively.
      if (field || e.target.closest?.('[data-preset],[data-act]')) return;
      e.preventDefault();
      root.querySelector('[data-act=start]')?.click();
      return;
    }
    if (session.phase === 'answer') {
      if (mod) { e.preventDefault(); submit(false); }
    } else if (session.phase === 'result') {
      if (button && !mod) return;                          // let a focused button act on its own
      if (field && !mod) return;
      if (Date.now() - (session.resultAt || 0) < 400) return; // swallow the tail of the submit keystroke
      e.preventDefault();
      next();
    }
  };

  const onVisible = () => {
    if (!session) return;
    if (document.hidden) pauseClock(session); else resumeClock(session);
  };

  mounted = { render };
  resumeClock(session);
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisible);
  render();
  return () => {
    clearInterval(timer);
    pauseClock(session);
    if (mounted?.render === render) mounted = null;
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onVisible);
    root.onclick = root.oninput = null;
  };
}

// ---------- shared bits ----------

function tick(root) {
  if (!session) return;
  const timerEl = root.querySelector('[data-timer]');
  if (timerEl && session.phase === 'answer') timerEl.textContent = fmtDuration(elapsed(session));
  const w = root.querySelector('[data-wait]');
  if (w && session.phase === 'checking') w.textContent = t('practice.checking.seconds', { n: Math.round((Date.now() - session.checkStartedAt) / 1000) });
}

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight + 2}px`;
}

const HINTS = [
  [0, '', 'hintEmpty'],
  [1, 'short', 'hintShort'],
  [15, 'ok', 'hintOk'],
  [160, 'long', 'hintLong'],
];

function updateCounter(root) {
  const el = root.querySelector('[data-counter]');
  if (!el || !session) return;
  const n = words(session.answer);
  const [, tone, hintKey] = HINTS.filter(([min]) => n >= min).at(-1);
  const text = t(`practice.answer.${hintKey}`);
  el.className = `pr-counter ${tone}`;
  el.innerHTML = n ? `<b class="num">${esc(t('practice.answer.words', { n }))}</b><span>${esc(text)}</span>` : `<span>${esc(text)}</span>`;
}

function engineNote() {
  if (aiActive()) {
    const model = getAiStatus().model;
    return `<span class="tag accent">${icon('spark', 12)}&nbsp;${esc(model ? t('practice.engine.claudeModel', { model }) : t('practice.engine.claude'))}</span>`;
  }
  return `<span class="tag" title="${esc(t('practice.engine.offlineTitle'))}">${esc(t('practice.engine.offline'))}</span>`;
}

function steps() {
  const s = session;
  return `<div class="pr-steps" aria-hidden="true">${s.ids.map((id, k) => {
    const r = s.results[k];
    const cls = r ? toneOf(r.result.score) : k === s.i ? 'cur' : '';
    return `<i class="${cls}"></i>`;
  }).join('')}</div>`;
}

function header() {
  const s = session, n = s.ids.length;
  const time = s.phase === 'answer' ? elapsed(s) : s.phase === 'result' ? s.results.at(-1).ms : s.qMs;
  return `<div class="pr-top">
    ${n > 1 ? steps() : ''}
    <div class="pr-top-row">
      <span class="pr-pos">${n > 1 ? th('practice.header.position', { cur: Math.min(s.i + 1, n), total: n }) : esc(t('practice.header.single'))}</span>
      ${s.config.preset ? `<span class="tag">${esc(t(`practice.preset.${s.config.preset}.title`))}</span>` : s.config.retry ? `<span class="tag warn">${esc(t('practice.header.retry'))}</span>` : ''}
      <span class="spacer"></span>
      <span class="pr-timer" title="${esc(t('practice.header.timerTitle'))}">${icon('clock', 14)}<span class="num" data-timer>${fmtDuration(time)}</span></span>
      <button class="btn ghost sm" data-act="quit" title="${esc(s.results.length ? t('practice.header.finishTitleSummary') : t('practice.header.finishTitleSetup'))}">${icon('x', 14)}${esc(t('practice.header.finish'))}</button>
    </div>
    <div class="pr-confirm" data-confirm hidden role="alertdialog" aria-label="${esc(t('practice.header.confirmLabel'))}">
      <span>${esc(s.results.length ? t('practice.header.confirmDraftSaved') : t('practice.header.confirmDraft'))}</span>
      <span class="spacer"></span>
      <button class="btn sm" data-act="quit-no">${esc(t('practice.header.keep'))} <kbd>Esc</kbd></button>
      <button class="btn sm danger" data-act="quit-yes">${esc(t('practice.header.confirmFinish'))}</button>
    </div>
  </div>`;
}

/** Opens the question panel; the caller appends content and closes the div. */
function questionCard(q, compact = false) {
  const cat = bank.catById.get(q.cat);
  const st = status(q.id), c = card(q.id);
  const stTag = st === 'new' ? `<span class="tag accent">${esc(t('practice.card.statusNew'))}</span>`
    : st === 'weak' ? `<span class="tag err">${esc(t('practice.card.statusWeak'))}</span>`
    : st === 'mastered' ? `<span class="tag ok">${esc(t('practice.card.statusMastered'))}</span>` : `<span class="tag warn">${esc(t('practice.card.statusLearning'))}</span>`;
  const best = c.best != null && session.phase === 'answer' ? `<span class="faint num" title="${esc(t('practice.card.bestTitle'))}">${esc(t('practice.card.best', { n: c.best }))}</span>` : '';
  return `<div class="panel qcard pr-q ${compact ? 'compact' : ''}">
    <div class="meta">${catMark(cat, 's')}<span class="muted">${esc(cat.name)}</span>${levelTag(q.l)}${session.phase === 'answer' ? stTag : ''}<span class="spacer"></span>${best}</div>
    <div class="qtext">${md(q.q)}</div>`;
}

// ---------- setup ----------

function renderSetup(root) {
  const s = state.settings;
  const cats = new Set(draft.cats ?? s.cats);
  const levels = new Set(draft.levels ?? s.levels);
  const lv = [...levels];
  const cs = [...cats];
  const available = select({ cats: cs, levels: lv });
  const fresh = available.filter(q => status(q.id) === 'new').length;
  const pool = poolFor(s.order, cs, lv).length;
  const n = Math.min(s.size, pool);

  const presets = PRESETS.map(p => {
    const m = poolFor(p.order, cs, lv).length;
    return `<button class="pr-preset" data-preset="${p.id}" ${m ? '' : 'disabled'}>
      <span class="pr-preset-icon">${icon(p.icon, 18)}</span>
      <b>${esc(t(`practice.preset.${p.id}.title`))}</b><span class="pr-preset-sub">${esc(t(`practice.preset.${p.id}.sub`, { n: p.size }))}</span>
      <span class="pr-preset-n num">${esc(m ? t('practice.preset.count', { n: Math.min(p.size, m), total: m }) : t('practice.preset.none'))}</span>
    </button>`;
  }).join('');

  const catChips = bank.categories.map(c => {
    const m = select({ cats: [c.id], levels: lv }).length;
    return `<button class="chip ${cats.has(c.id) ? 'on' : ''}" data-cat="${c.id}" aria-pressed="${cats.has(c.id)}">${catMark(c, 's')}${esc(c.name)}<span class="pr-count num">${m}</span></button>`;
  }).join('');

  const levelChips = LEVELS.map(l => {
    const m = select({ cats: cs, levels: [l.id] }).length;
    return `<button class="chip ${levels.has(l.id) ? 'on' : ''}" data-level="${l.id}" aria-pressed="${levels.has(l.id)}">${esc(l.name)}<span class="faint">${esc(l.exp)}</span><span class="pr-count num">${m}</span></button>`;
  }).join('');

  let note = `<b class="num">${esc(t('practice.setup.noteCount', { n }))}</b><span class="muted">${esc(t('practice.setup.noteRest', { pool, fresh }))}</span>`;
  if (!available.length) note = `<span class="muted">${esc(t('practice.setup.noteEmpty'))}</span>`;
  else if (!pool && s.order === 'new') note = `<span class="muted">${esc(t('practice.setup.noteNoNew'))}</span>`;

  root.innerHTML = `<div class="page page-narrow pr">
    <div class="page-head"><div><h1>${esc(t('practice.setup.title'))}</h1><p>${esc(t('practice.setup.lead'))}</p></div>
      <div class="actions">${engineNote()}</div></div>

    <div class="pr-section"><span>${esc(t('practice.setup.quickStart'))}</span><span class="faint">${esc(t('practice.setup.quickStartHint'))}</span></div>
    <div class="pr-presets">${presets}</div>

    <div class="pr-section"><span>${esc(t('practice.setup.custom'))}</span></div>
    <div class="panel">
      <div class="setup-block">
        <div class="label">${esc(t('practice.setup.directions'))} <span class="faint">${esc(cats.size ? t('practice.setup.directionsSelected', { n: cats.size }) : t('practice.setup.directionsAllLabel'))}</span></div>
        <div class="row"><button class="chip ${cats.size ? '' : 'on'}" data-cat="*" aria-pressed="${!cats.size}">${esc(t('practice.setup.allDirections'))}</button>${catChips}</div>
      </div>
      <div class="setup-block">
        <div class="label">${esc(t('practice.setup.levels'))}</div>
        <div class="row">${levelChips}</div>
      </div>
      <div class="setup-block pr-opts">
        <div><div class="label">${esc(t('practice.setup.size'))}</div><div class="seg">${SIZES.map(k => `<button class="${s.size === k ? 'on' : ''}" data-size="${k}">${k}</button>`).join('')}</div></div>
        <div><div class="label">${esc(t('practice.setup.order'))}</div><div class="seg">${ORDERS.map(id => `<button class="${s.order === id ? 'on' : ''}" data-order="${id}">${esc(t(`practice.order.${id}`))}</button>`).join('')}</div></div>
      </div>
      <div class="setup-block pr-start">
        <div class="pr-start-note">${note}</div>
        <span class="spacer"></span>
        <button class="btn primary lg" data-act="start" ${pool ? '' : 'disabled'}>${icon('play')}${esc(t('practice.setup.start'))} <kbd>Enter</kbd></button>
      </div>
    </div>
  </div>`;
}

// ---------- answering ----------

function renderQuestion(root) {
  const s = session;
  const q = bank.byId.get(s.ids[s.i]);
  const busy = s.phase === 'checking';
  const ai = aiActive();

  root.innerHTML = `<div class="page page-narrow pr">${header()}
    ${questionCard(q)}
      <div class="answer-box pr-answer ${busy ? 'busy' : ''}">
        <textarea class="textarea" data-answer maxlength="8000" spellcheck="true" aria-label="${esc(t('practice.answer.label'))}"
          placeholder="${esc(t('practice.answer.placeholder'))}" ${busy ? 'readonly' : ''}>${esc(busy ? s.pending : s.answer)}</textarea>
      </div>
      ${busy ? `<div class="pr-checking" role="status">
          <span class="spinner"></span>
          <span>${esc(ai ? t('practice.checking.claude') : t('practice.checking.offline'))}</span><span class="faint num" data-wait>${esc(t('practice.checking.seconds', { n: 0 }))}</span>
          <span class="spacer"></span>
          ${ai ? `<button class="btn sm pr-skip" data-act="skip-wait" style="--d:${SKIP_WAIT_MS}ms">${esc(t('practice.checking.skip'))}</button>` : ''}
        </div>`
      : `<div class="answer-foot pr-foot">
          <span class="pr-counter" data-counter></span>
          <span class="spacer"></span>
          <button class="btn ghost" data-act="giveup" title="${esc(t('practice.answer.giveUpTitle'))}">${esc(t('practice.answer.giveUp'))}</button>
          <button class="btn primary" data-act="submit">${icon('check')}${esc(t('practice.answer.submit'))} <kbd>Ctrl Enter</kbd></button>
        </div>`}
    </div></div>`;

  const ta = root.querySelector('[data-answer]');
  autosize(ta);
  if (busy) return;
  updateCounter(root);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

// ---------- result ----------

const WORD_RE = /[0-9A-Za-zА-Яа-яЁё_][0-9A-Za-zА-Яа-яЁё_+#]*/g; // i18n-ignore (matches Latin and Cyrillic words)

function stemList(texts) {
  const out = new Set();
  for (const text of texts) for (const w of tokenize(text)) if (!isStop(w) && w.length >= 3) out.add(stem(w));
  return [...out];
}

const hits = (word, list) => {
  const s = stem(normalize(word));
  return s.length >= 3 && !isStop(s) && list.some(x => stemMatch(s, x));
};

/** Wraps matching words in text nodes (outside code blocks) with <mark class="...">. */
function highlight(el, rules) {
  if (!el || !rules.some(r => r.stems.length)) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentElement.closest('pre, mark') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    let last = 0, changed = false;
    const frag = document.createDocumentFragment();
    for (const m of text.matchAll(WORD_RE)) {
      const rule = rules.find(r => hits(m[0], r.stems));
      if (!rule) continue;
      changed = true;
      frag.append(text.slice(last, m.index));
      const mark = document.createElement('mark');
      mark.className = rule.cls;
      mark.textContent = m[0];
      frag.append(mark);
      last = m.index + m[0].length;
    }
    if (!changed) continue;
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}

function animateScore(root, score) {
  const fg = root.querySelector('.pr-score .ring-fg');
  const num = root.querySelector('.pr-score [data-score]');
  if (!fg || !num || reducedMotion()) return;
  const target = fg.getAttribute('stroke-dashoffset');
  fg.style.transition = 'none';
  fg.style.strokeDashoffset = fg.getAttribute('stroke-dasharray');
  fg.getBoundingClientRect();
  fg.style.transition = '';
  requestAnimationFrame(() => { fg.style.strokeDashoffset = target; });
  const t0 = performance.now(), dur = 900;
  const step = now => {
    const k = Math.min(1, (now - t0) / dur), e = 1 - (1 - k) ** 3;
    num.textContent = Math.round(score * e);
    if (k < 1 && num.isConnected) requestAnimationFrame(step);
  };
  num.textContent = '0';
  requestAnimationFrame(step);
}

function conceptList(items, cls, ico) {
  return `<div class="concepts">${items.map(c => `<span class="concept ${cls}">${icon(ico, 13)}${esc(c)}</span>`).join('')}</div>`;
}

function renderResult(root) {
  const s = session;
  const r = s.results.at(-1);
  const { answer, result } = r;
  const q = bank.byId.get(r.id);
  const v = verdictFor(result.score);
  const last = s.i + 1 >= s.ids.length;
  const ai = result.engine === 'ai';
  const engine = ai ? `<span class="tag accent">${icon('spark', 12)}&nbsp;${esc(t('practice.result.checkedClaude'))}</span>` : `<span class="tag">${esc(t('practice.result.checkedOffline'))}</span>`;
  const title = result.overridden ? t('practice.result.overridden') : !answer ? t('practice.result.noAnswer') : v.title;
  const summary = result.overridden ? t('practice.result.overriddenSummary') : result.summary || '';

  let note = '';
  if (result.fallbackReason) note = `<div class="pr-note warn">${icon('spark', 14)}<span>${esc(t('practice.result.noteFallback', { reason: result.fallbackReason }))}</span></div>`;
  else if (result.skipped) note = `<div class="pr-note">${icon('clock', 14)}<span>${esc(t('practice.result.noteSkipped'))}</span></div>`;
  else if (!ai && answer && result.score < STRONG) note = `<div class="pr-note">${icon('eye', 14)}<span>${esc(t('practice.result.noteOffline'))}</span></div>`;

  const covered = result.covered || [], missing = result.missing || [], mistakes = result.mistakes || [];
  const conceptsHtml = answer && (covered.length || missing.length) ? `<div class="pr-concepts">
      <div class="pr-cbox ok"><div class="section-label">${esc(ai ? t('practice.result.coveredAi') : t('practice.result.covered'))} <span class="num">${covered.length}</span></div>
        ${covered.length ? conceptList(covered, 'ok', 'check') : `<div class="faint">${esc(t('practice.result.coveredNone'))}</div>`}</div>
      <div class="pr-cbox miss"><div class="section-label">${esc(t('practice.result.missing'))} <span class="num">${missing.length}</span></div>
        ${missing.length ? conceptList(missing, 'miss', 'x') : `<div class="faint">${esc(t('practice.result.missingNone'))}</div>`}</div>
    </div>` : '';

  const n = words(answer);
  const compare = `<div class="pr-compare ${answer ? '' : 'single'} ${compareMode === 'ref' ? 'mode-ref' : ''}">
      <div class="pr-compare-head">
        <div class="section-label">${esc(answer ? t('practice.result.compare') : t('practice.result.reference'))}</div><span class="spacer"></span>
        ${answer ? `<div class="seg"><button data-view="side" class="${compareMode === 'side' ? 'on' : ''}">${esc(t('practice.result.viewSide'))}</button><button data-view="ref" class="${compareMode === 'ref' ? 'on' : ''}">${esc(t('practice.result.viewRef'))}</button></div>` : ''}
      </div>
      <div class="pr-cols">
        ${answer ? `<div class="pr-col pr-mine"><div class="pr-col-head">${esc(t('practice.result.yourAnswer'))}<span class="faint num">${esc(t('practice.result.wordsTime', { words: t('practice.answer.words', { n }), time: fmtDuration(r.ms) }))}</span></div>
          <div class="yours pr-text" data-hl-answer>${esc(answer)}</div></div>` : ''}
        <div class="pr-col"><div class="pr-col-head">${esc(t('practice.result.referenceShort'))}</div><div class="reference pr-text" data-hl-ref>${md(q.a)}</div></div>
      </div>
      <div class="pr-legend">
        <span><mark class="hl-ok">${esc(t('practice.result.legendWord'))}</mark> ${esc(t('practice.result.legendOk'))}</span>
        <span><mark class="hl-miss">${esc(t('practice.result.legendWord'))}</mark> ${esc(t('practice.result.legendMiss'))}</span>
        ${answer ? `<span><mark class="hl-hit">${esc(t('practice.result.legendWord'))}</mark> ${esc(t('practice.result.legendHit'))}</span>` : ''}
      </div>
    </div>`;

  root.innerHTML = `<div class="page page-narrow pr">${header()}
    ${questionCard(q, true)}</div>
    <section class="panel pr-result" tabindex="-1" aria-live="polite">
      <div class="pr-verdict ${v.tone}">
        <div class="ring-wrap pr-score">${ring(result.score, 76, 7, v.tone)}<b data-score class="num">${result.score}</b></div>
        <div class="pr-verdict-text"><h3>${esc(title)}</h3>${summary ? `<p>${esc(summary)}</p>` : ''}</div>
        ${engine}
      </div>
      <div class="pr-body">
        ${note}
        ${conceptsHtml}
        ${mistakes.length ? `<div><div class="section-label">${esc(t('practice.result.mistakes'))}</div><ul class="ai-list pr-mistakes">${mistakes.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
        ${compare}
      </div>
      <div class="pr-actions">
        ${result.score < STRONG && answer && !result.overridden ? `<button class="btn ghost" data-act="override" title="${esc(t('practice.result.overrideTitle'))}">${icon('check', 14)}${esc(t('practice.result.override'))}</button>` : ''}
        <span class="spacer"></span>
        <button class="btn primary" data-act="next">${esc(last ? t('practice.result.toSummary') : t('practice.result.next'))} ${icon('arrowRight', 14)}<kbd>Enter</kbd></button>
      </div>
    </section></div>`;

  // Key concepts are highlighted in the reference by the offline matcher (works for both engines).
  const off = gradeOffline(q, answer);
  const okStems = stemList(result.overridden ? [...off.covered, ...off.missing] : off.covered);
  const missStems = result.overridden ? [] : stemList(off.missing).filter(x => !okStems.includes(x));
  highlight(root.querySelector('[data-hl-ref]'), [{ stems: okStems, cls: 'hl-ok' }, { stems: missStems, cls: 'hl-miss' }]);
  if (answer) {
    const refStems = stemList([q.a.replace(/```[\s\S]*?```/g, ' ')]).filter(x => x.length >= 4);
    const qStems = stemList([q.q]);
    highlight(root.querySelector('[data-hl-answer]'), [
      { stems: okStems, cls: 'hl-ok' },
      { stems: refStems.filter(x => !qStems.some(y => stemMatch(x, y))), cls: 'hl-hit' },
    ]);
  }

  // Focus the panel (not a button) so Enter goes to our handler with its double-press guard.
  root.querySelector('.pr-result')?.focus({ preventScroll: true });
  if (r.fresh) { r.fresh = false; root.scrollTop = 0; animateScore(root, result.score); }
}

// ---------- summary ----------

function renderSummary(root) {
  const s = session;
  const rs = s.results;
  const avg = Math.round(rs.reduce((a, r) => a + r.result.score, 0) / rs.length);
  const v = verdictFor(avg);
  const by = tone => rs.filter(r => toneOf(r.result.score) === tone).length;
  const weak = rs.filter(r => r.result.score < STRONG).length;
  const total = rs.reduce((a, r) => a + r.ms, 0);
  const early = rs.length < s.ids.length;
  const headline = avg >= STRONG ? t('practice.summary.headlineStrong') : avg >= 45 ? t('practice.summary.headlineGood') : t('practice.summary.headlineWeak');

  const items = rs.map((r, k) => {
    const q = bank.byId.get(r.id), tone = toneOf(r.result.score);
    const missing = r.result.missing || [];
    return `<details class="pr-item ${tone}">
      <summary><span class="pr-badge ${tone} num">${r.result.score}</span>
        <span class="pr-item-q">${md(q.q)}</span>
        ${levelTag(q.l)}<span class="faint num pr-item-time">${fmtDuration(r.ms)}</span>${icon('chevron', 14)}</summary>
      <div class="pr-item-body">
        ${r.result.overridden ? `<div class="faint">${esc(t('practice.result.overridden'))}</div>` : ''}
        ${missing.length && !r.result.overridden ? `<div><div class="section-label">${esc(t('practice.summary.wasMissing'))}</div>${conceptList(missing, 'miss', 'x')}</div>` : ''}
        ${r.answer ? `<div><div class="section-label">${esc(t('practice.result.yourAnswer'))}</div><div class="yours pr-text">${esc(r.answer)}</div></div>` : `<div class="faint">${esc(t('practice.result.noAnswer'))}</div>`}
        <div><div class="section-label">${esc(t('practice.result.referenceShort'))}</div><div class="reference pr-text">${md(q.a)}</div></div>
      </div>
    </details>`;
  }).join('');

  const canRepeat = !s.config.single && !s.config.retry && s.config.size;

  root.innerHTML = `<div class="page page-narrow pr">
    <div class="panel hero pr-hero">
      <div class="ring-wrap pr-score">${ring(avg, 92, 8, v.tone)}<b data-score class="num">${avg}</b></div>
      <div style="flex:1;min-width:0">
        <h3>${esc(headline)}</h3>
        <p>${esc(early ? t('practice.summary.lineEarly', { done: rs.length, all: s.ids.length, total: fmtDuration(total), avg: fmtDuration(total / rs.length) }) : t('practice.summary.lineFull', { n: rs.length, total: fmtDuration(total), avg: fmtDuration(total / rs.length) }))}</p>
        <div class="pr-tally">
          <span class="ok num">${th('practice.summary.tallyStrong', { n: by('ok') })}</span>
          <span class="warn num">${th('practice.summary.tallyPartial', { n: by('warn') })}</span>
          <span class="err num">${th('practice.summary.tallyWeak', { n: by('err') })}</span>
        </div>
      </div>
    </div>
    <div class="pr-section"><span>${esc(t('practice.summary.review'))}</span><span class="faint">${esc(t('practice.summary.reviewHint'))}</span></div>
    <div class="panel pr-items">${items}</div>
    <div class="pr-actions bottom">
      <span class="spacer"></span>
      ${weak ? `<button class="btn" data-act="retry">${icon('review', 14)}${esc(t('practice.summary.retry', { n: weak }))}</button>` : ''}
      ${canRepeat ? `<button class="btn" data-act="same">${icon('play', 14)}${esc(t('practice.summary.same'))}</button>` : ''}
      <button class="btn primary" data-act="again">${esc(t('practice.summary.again'))} ${icon('arrowRight', 14)}</button>
    </div></div>`;

  if (!s.summaryShown) { s.summaryShown = true; animateScore(root, avg); }
}
