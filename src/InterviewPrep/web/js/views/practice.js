import { bank, LEVELS, select } from '../data.js';
import { state, save, card, status, recordAnswer, overrideCorrect, addSession } from '../store.js';
import { check, aiActive, getAiStatus } from '../checker.js';
import { verdictFor } from '../grader.js';
import { icon, esc, md, ring, bar, catMark, levelTag, shuffle, toast, plural, fmtDuration, pct } from '../ui.js';

// The session lives at module level so leaving the page and coming back does not lose it.
let session = null;
let draft = { cats: null, levels: null };

const SIZES = [5, 10, 15, 20, 30];
const ORDERS = [['weak', 'Сначала слабые'], ['new', 'Только новые'], ['random', 'Случайно']];
const PRIORITY = { weak: 0, learning: 1, new: 2, mastered: 3 };

function pickQuestions({ cats, levels, size, order }) {
  let pool = select({ cats, levels });
  if (order === 'new') pool = pool.filter(q => status(q.id) === 'new');
  pool = shuffle(pool);
  if (order === 'weak') {
    pool.sort((a, b) => (PRIORITY[status(a.id)] - PRIORITY[status(b.id)]) || (card(a.id).due - card(b.id).due));
  }
  return pool.slice(0, size).map(q => q.id);
}

function start(ids, config) {
  session = { ids, i: 0, results: [], phase: 'answer', startedAt: Date.now(), qStart: Date.now(), config, answer: '' };
}

export default function practice(root, params) {
  if (params.ids) {
    start(params.ids.split(','), { cats: [], levels: [0, 1, 2, 3], single: true });
    history.replaceState(null, '', '#/practice');
  } else if (params.cats || params.levels) {
    session = null;
    draft.cats = params.cats ? params.cats.split(',') : [];
    draft.levels = params.levels ? params.levels.split(',').map(Number) : [...state.settings.levels];
    history.replaceState(null, '', '#/practice');
  }

  let timer = null;
  const render = () => {
    clearInterval(timer);
    if (!session) return renderSetup(root);
    if (session.phase === 'summary') return renderSummary(root);
    renderQuestion(root);
    if (session.phase === 'answer') {
      const t = root.querySelector('[data-timer]');
      timer = setInterval(() => { if (t) t.textContent = fmtDuration(Date.now() - session.qStart); }, 1000);
    }
  };

  async function submit(giveUp = false) {
    const id = session.ids[session.i];
    const answer = giveUp ? '' : session.answer.trim();
    if (!giveUp && answer.length < 3) { toast('Напиши ответ или нажми «Не знаю»'); return; }
    session.phase = 'checking';
    render();
    const result = await check(bank.byId.get(id), answer);
    recordAnswer(id, result.score);
    session.results.push({ id, answer, result, ms: Date.now() - session.qStart });
    session.phase = 'result';
    render();
    if (result.fallbackReason) toast(`Claude недоступен (${result.fallbackReason}). Использован офлайн-анализ.`, 'err');
  }

  function next() {
    session.i++;
    session.answer = '';
    if (session.i >= session.ids.length) {
      const avg = Math.round(session.results.reduce((a, r) => a + r.result.score, 0) / session.results.length);
      addSession({ size: session.results.length, avg, engine: session.results[0]?.result.engine, cats: session.config.cats, levels: session.config.levels });
      session.phase = 'summary';
    } else {
      session.phase = 'answer';
      session.qStart = Date.now();
    }
    render();
  }

  root.onclick = e => {
    const t = e.target.closest('[data-act],[data-cat],[data-level],[data-size],[data-order]');
    if (!t) return;
    const s = state.settings;
    if (t.dataset.cat !== undefined) {
      const id = t.dataset.cat;
      const set = new Set(draft.cats ?? s.cats);
      if (id === '*') set.clear(); else set.has(id) ? set.delete(id) : set.add(id);
      draft.cats = [...set];
      return render();
    }
    if (t.dataset.level !== undefined) {
      const l = Number(t.dataset.level);
      const set = new Set(draft.levels ?? s.levels);
      if (set.has(l) && set.size === 1) return toast('Нужен хотя бы один уровень');
      set.has(l) ? set.delete(l) : set.add(l);
      draft.levels = [...set].sort();
      return render();
    }
    if (t.dataset.size) { s.size = Number(t.dataset.size); save(); return render(); }
    if (t.dataset.order) { s.order = t.dataset.order; save(); return render(); }
    switch (t.dataset.act) {
      case 'start': {
        const cfg = { cats: draft.cats ?? s.cats, levels: draft.levels ?? s.levels, size: s.size, order: s.order };
        const ids = pickQuestions(cfg);
        if (!ids.length) return toast('По выбранным фильтрам вопросов нет');
        s.cats = cfg.cats; s.levels = cfg.levels; save();
        start(ids, cfg);
        return render();
      }
      case 'submit': return submit(false);
      case 'giveup': return submit(true);
      case 'next': return next();
      case 'override': {
        const r = session.results.at(-1);
        overrideCorrect(r.id);
        r.result = { ...r.result, score: 100, verdict: 'strong', overridden: true };
        toast('Ответ засчитан как верный');
        return render();
      }
      case 'quit': if (!session.results.length || confirm('Завершить тренировку? Уже данные ответы сохранятся.')) { session = null; render(); } return;
      case 'again': session = null; return render();
      case 'retry': {
        const weak = session.results.filter(r => r.result.score < 75).map(r => r.id);
        start(shuffle(weak), session.config);
        return render();
      }
    }
  };

  root.oninput = e => { if (e.target.matches('[data-answer]')) { session.answer = e.target.value; updateCounter(root); } };

  const onKey = e => {
    if (!session) {
      if (e.key === 'Enter' && !e.target.closest?.('input,textarea')) root.querySelector('[data-act=start]')?.click();
      return;
    }
    if (session.phase === 'answer' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(false); }
    else if (session.phase === 'result' && e.key === 'Enter' && !e.target.closest?.('textarea')) { e.preventDefault(); next(); }
  };
  document.addEventListener('keydown', onKey);
  render();
  return () => { clearInterval(timer); document.removeEventListener('keydown', onKey); root.onclick = root.oninput = null; };
}

function updateCounter(root) {
  const el = root.querySelector('[data-counter]');
  if (el) el.textContent = plural(session.answer.trim().split(/\s+/).filter(Boolean).length, 'слово', 'слова', 'слов');
}

function engineNote() {
  if (aiActive()) return `<span class="tag accent">${icon('spark', 12)}&nbsp;Claude · ${esc(getAiStatus().model || '')}</span>`;
  return '<span class="tag">Офлайн-анализ</span>';
}

function renderSetup(root) {
  const s = state.settings;
  const cats = new Set(draft.cats ?? s.cats);
  const levels = new Set(draft.levels ?? s.levels);
  const available = select({ cats: [...cats], levels: [...levels] });
  const fresh = available.filter(q => status(q.id) === 'new').length;

  root.innerHTML = `<div class="page page-narrow">
    <div class="page-head"><div><h1>Тренировка</h1><p>Отвечай своими словами, как на собеседовании. Ответ проверяется по ключевым понятиям.</p></div></div>
    <div class="panel">
      <div class="setup-block">
        <div class="label">Направления <button class="btn ghost sm" data-cat="*">${cats.size ? 'Сбросить' : 'Все выбраны'}</button></div>
        <div class="row">${bank.categories.map(c =>
          `<button class="chip ${cats.has(c.id) ? 'on' : ''}" data-cat="${c.id}">${catMark(c, 's')}${esc(c.name)}</button>`).join('')}</div>
      </div>
      <div class="setup-block">
        <div class="label">Уровень и стаж</div>
        <div class="row">${LEVELS.map(l =>
          `<button class="chip ${levels.has(l.id) ? 'on' : ''}" data-level="${l.id}">${l.name}<span class="faint">${l.exp}</span></button>`).join('')}</div>
      </div>
      <div class="setup-block row" style="gap:28px">
        <div><div class="label">Вопросов в сессии</div><div class="seg">${SIZES.map(n => `<button class="${s.size === n ? 'on' : ''}" data-size="${n}">${n}</button>`).join('')}</div></div>
        <div><div class="label">Порядок</div><div class="seg">${ORDERS.map(([id, t]) => `<button class="${s.order === id ? 'on' : ''}" data-order="${id}">${t}</button>`).join('')}</div></div>
      </div>
      <div class="setup-block row">
        <div class="muted">Доступно <b class="num" style="color:var(--text)">${available.length}</b> · новых ${fresh}</div>
        <span class="spacer"></span>${engineNote()}
        <button class="btn primary lg" data-act="start" ${available.length ? '' : 'disabled'}>${icon('play')}Начать <kbd>Enter</kbd></button>
      </div>
    </div>
  </div>`;
}

function header() {
  const n = session.ids.length, i = session.i;
  return `<div class="session-top">
    <span class="num">${Math.min(i + 1, n)} / ${n}</span>${bar(pct(i + (session.phase === 'result' ? 1 : 0), n))}
    <span class="row" style="gap:6px">${icon('clock', 14)}<span class="num" data-timer>${fmtDuration(Date.now() - session.qStart)}</span></span>
    <button class="btn ghost sm" data-act="quit">${icon('x', 14)}Завершить</button></div>`;
}

function renderQuestion(root) {
  const q = bank.byId.get(session.ids[session.i]);
  const cat = bank.catById.get(q.cat);
  const meta = `<div class="meta">${catMark(cat, 's')}<span class="muted">${esc(cat.name)}</span>${levelTag(q.l)}</div>`;

  if (session.phase === 'answer' || session.phase === 'checking') {
    const busy = session.phase === 'checking';
    root.innerHTML = `<div class="page page-narrow">${header()}
      <div class="panel qcard">${meta}<div class="qtext">${md(q.q)}</div>
        <div class="answer-box"><textarea class="textarea" data-answer placeholder="Твой ответ… Объясни своими словами: что это, как работает, когда применять." ${busy ? 'disabled' : ''}>${esc(session.answer)}</textarea></div>
        <div class="answer-foot"><span class="hint" data-counter></span><span class="spacer"></span>
          <button class="btn ghost" data-act="giveup" ${busy ? 'disabled' : ''}>Не знаю</button>
          <button class="btn primary" data-act="submit" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner"></span>Анализ…' : `${icon('check')}Проверить <kbd>Ctrl Enter</kbd>`}</button>
        </div></div></div>`;
    updateCounter(root);
    if (!busy) { const ta = root.querySelector('textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    return;
  }

  const { answer, result } = session.results.at(-1);
  const v = verdictFor(result.score);
  const last = session.i + 1 >= session.ids.length;
  const engine = result.engine === 'ai' ? `${icon('spark', 12)}&nbsp;Проверено Claude` : 'Офлайн-анализ по ключевым понятиям';
  root.innerHTML = `<div class="page page-narrow">${header()}
    <div class="panel qcard" style="padding-bottom:20px">${meta}<div class="qtext">${md(q.q)}</div></div>
    <div class="panel" style="margin-top:12px">
      <div class="result-head">
        <div class="ring-wrap">${ring(result.score, 64, 6, v.tone)}<b>${result.score}</b></div>
        <div style="flex:1"><h3>${result.overridden ? 'Засчитано вручную' : v.title}</h3><p>${esc(result.summary || '')}</p></div>
        <span class="tag">${engine}</span>
      </div>
      <div class="result-body">
        ${result.covered?.length ? `<div><div class="section-label">${result.engine === 'ai' ? 'Что верно' : 'Раскрыто'}</div><div class="concepts">${result.covered.map(c => `<span class="concept ok">${icon('check', 13)}${esc(c)}</span>`).join('')}</div></div>` : ''}
        ${result.missing?.length ? `<div><div class="section-label">Не хватает</div><div class="concepts">${result.missing.map(c => `<span class="concept miss">${icon('x', 13)}${esc(c)}</span>`).join('')}</div></div>` : ''}
        ${result.mistakes?.length ? `<div><div class="section-label">Ошибки и неточности</div><ul class="ai-list">${result.mistakes.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
        <div><div class="section-label">Эталонный ответ</div><div class="reference">${md(q.a)}</div></div>
        ${answer ? `<div><div class="section-label">Твой ответ</div><div class="yours">${esc(answer)}</div></div>` : ''}
        <div class="row">
          ${result.score < 75 && answer ? `<button class="btn ghost" data-act="override" title="Если анализ ошибся, а ответ был правильным">${icon('check', 14)}Мой ответ верный</button>` : ''}
          <span class="spacer"></span>
          <button class="btn primary" data-act="next">${last ? 'Итоги' : 'Следующий вопрос'} ${icon('arrowRight', 14)}<kbd>Enter</kbd></button>
        </div>
      </div>
    </div></div>`;
}

function renderSummary(root) {
  const rs = session.results;
  const avg = Math.round(rs.reduce((a, r) => a + r.result.score, 0) / rs.length);
  const v = verdictFor(avg);
  const strong = rs.filter(r => r.result.score >= 75).length;
  const total = rs.reduce((a, r) => a + r.ms, 0);
  root.innerHTML = `<div class="page page-narrow">
    <div class="panel hero">
      <div class="ring-wrap">${ring(avg, 84, 7, v.tone)}<b>${avg}</b></div>
      <div style="flex:1"><h3>${avg >= 75 ? 'Отличная сессия' : avg >= 45 ? 'Хороший прогресс' : 'Есть над чем поработать'}</h3>
        <p>${plural(rs.length, 'вопрос', 'вопроса', 'вопросов')} · сильных ответов ${strong} · время ${fmtDuration(total)}</p></div>
    </div>
    <h2>Разбор</h2>
    <div class="panel"><table><tr><th>Вопрос</th><th>Уровень</th><th class="n">Балл</th><th style="width:140px"></th></tr>
      ${rs.map(r => {
        const q = bank.byId.get(r.id), t = verdictFor(r.result.score).tone;
        return `<tr><td>${md(q.q)}</td><td>${levelTag(q.l)}</td><td class="n">${r.result.score}</td><td>${bar(r.result.score, t)}</td></tr>`;
      }).join('')}</table></div>
    <div class="row" style="margin-top:16px">
      <span class="spacer"></span>
      ${strong < rs.length ? `<button class="btn" data-act="retry">${icon('review', 14)}Повторить слабые (${rs.length - strong})</button>` : ''}
      <button class="btn primary" data-act="again">${icon('play', 14)}Новая тренировка</button>
    </div></div>`;
}
