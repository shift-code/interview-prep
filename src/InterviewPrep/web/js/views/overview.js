import { bank, LEVELS } from '../data.js';
import { state, status, isDue, streak, today } from '../store.js';
import { icon, ring, bar, pct, catMark, esc, plural } from '../ui.js';
import { navigate } from '../main.js';

function heatmap(weeks = 18) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(end.getDate() - (weeks * 7 - 1));
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // columns are Monday..Sunday
  const cells = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const n = state.activity[today(d)] || 0;
    const lvl = n === 0 ? 0 : n < 5 ? 1 : n < 12 ? 2 : n < 25 ? 3 : 4;
    cells.push(`<i class="h${lvl}" title="${d.toLocaleDateString('ru-RU')}: ${plural(n, 'ответ', 'ответа', 'ответов')}"></i>`);
  }
  return `<div class="heat">${cells.join('')}</div>`;
}

export default function overview(root) {
  const qs = bank.questions;
  const by = s => qs.filter(q => status(q.id) === s).length;
  const mastered = by('mastered'), learning = by('learning'), weak = by('weak');
  const due = qs.filter(q => isDue(q.id)).length;
  const answered = Object.values(state.activity).reduce((a, b) => a + b, 0);
  const recent = state.sessions.slice(-10);
  const avg = recent.length ? Math.round(recent.reduce((a, s) => a + s.avg, 0) / recent.length) : null;

  const catStats = bank.categories.map(c => {
    const m = c.questions.filter(q => status(q.id) === 'mastered').length;
    const tried = c.questions.filter(q => status(q.id) !== 'new').length;
    return { c, m, tried, p: pct(m, c.questions.length) };
  });
  const started = catStats.filter(x => x.tried).sort((a, b) => a.p - b.p);

  let next;
  if (due) next = { title: `На повторение ${plural(due, 'вопрос', 'вопроса', 'вопросов')}`, text: 'Интервальное повторение закрепляет ответы в долгосрочной памяти.', action: 'review', label: 'Повторить' };
  else if (!answered) next = { title: 'Начни с первой тренировки', text: 'Выбери направление и уровень, отвечай своими словами — ответ будет проанализирован.', action: 'practice', label: 'Начать тренировку' };
  else next = { title: 'Продолжим?', text: 'Новая сессия подберёт вопросы, в которых ты пока не уверен.', action: 'practice', label: 'Новая тренировка' };

  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Обзор</h1><p>${plural(qs.length, 'вопрос', 'вопроса', 'вопросов')} · ${plural(bank.categories.length, 'направление', 'направления', 'направлений')} · 4 уровня</p></div></div>

    <div class="panel hero">
      <div class="ring-wrap">${ring(pct(mastered, qs.length), 76, 7)}<b>${pct(mastered, qs.length)}%</b></div>
      <div style="flex:1"><h3>${esc(next.title)}</h3><p>${esc(next.text)}</p></div>
      <button class="btn primary lg" data-go="${next.action}">${icon(next.action === 'review' ? 'review' : 'play')}${next.label}</button>
    </div>

    <div class="grid g4" style="margin-top:12px">
      <div class="panel kpi"><div class="label">Освоено</div><div class="value">${mastered}</div><div class="sub">из ${qs.length}</div></div>
      <div class="panel kpi"><div class="label">В процессе</div><div class="value">${learning}</div><div class="sub">${weak ? `${weak} ${weak % 10 === 1 && weak % 100 !== 11 ? 'требует' : 'требуют'} внимания` : 'слабых мест нет'}</div></div>
      <div class="panel kpi"><div class="label">Средний балл</div><div class="value">${avg ?? '—'}</div><div class="sub">за последние ${plural(recent.length, 'сессию', 'сессии', 'сессий')}</div></div>
      <div class="panel kpi"><div class="label">Серия</div><div class="value">${streak()}</div><div class="sub">${plural(answered, 'ответ', 'ответа', 'ответов')} всего</div></div>
    </div>

    <h2>Активность</h2>
    <div class="panel pad row" style="gap:24px;align-items:flex-start">
      ${heatmap()}
      <div class="muted" style="font-size:13px;max-width:240px">Каждая клетка — день. Регулярные короткие сессии работают лучше, чем редкие длинные.</div>
    </div>

    <h2>Уровень</h2>
    <div class="grid g4">${LEVELS.map(l => {
      const list = qs.filter(q => q.l === l.id);
      const m = list.filter(q => status(q.id) === 'mastered').length;
      return `<div class="panel lvl-card" style="--c:var(--lvl${l.id})" data-level="${l.id}">
        <b>${l.name}</b><span class="faint" style="font-size:12px">${l.exp}</span>
        ${bar(pct(m, list.length))}<div class="faint num" style="font-size:12px;margin-top:6px">${m} / ${list.length}</div></div>`;
    }).join('')}</div>

    <div class="grid g2" style="margin-top:0">
      <div><h2>Направления</h2><div class="panel" style="padding:6px">${catStats.map(({ c, m, p }) =>
        `<div class="cat-row" data-cat="${c.id}">${catMark(c)}<div class="name">${esc(c.name)}<small>${m} из ${c.questions.length} освоено</small></div>${bar(p)}</div>`).join('')}</div></div>
      <div><h2>Слабые места</h2>${started.length ? `<div class="panel" style="padding:6px">${started.slice(0, 6).map(({ c, p, tried }) =>
        `<div class="cat-row" data-cat="${c.id}">${catMark(c)}<div class="name">${esc(c.name)}<small>освоено ${p}% · начато ${tried}</small></div>
          <span class="btn sm">${icon('practice', 14)}Тренировать</span></div>`).join('')}</div>`
        : `<div class="panel empty"><h3>Пока нет данных</h3>Пройди пару тренировок — здесь появятся темы, которые стоит подтянуть.</div>`}</div>
    </div>
  </div>`;

  root.onclick = e => {
    const t = e.target.closest('[data-go],[data-level],[data-cat]');
    if (!t) return;
    if (t.dataset.go) navigate(t.dataset.go);
    else if (t.dataset.level) navigate('practice', { levels: t.dataset.level });
    else if (t.dataset.cat) navigate('practice', { cats: t.dataset.cat });
  };
  return () => { root.onclick = null; };
}
