import { bank, LEVELS } from '../data.js';
import { state, status } from '../store.js';
import { esc, bar, pct, catMark, plural } from '../ui.js';
import { verdictFor } from '../grader.js';

function rowStats(list) {
  const m = list.filter(q => status(q.id) === 'mastered').length;
  const l = list.filter(q => status(q.id) === 'learning').length;
  const w = list.filter(q => status(q.id) === 'weak').length;
  const scores = list.map(q => state.cards[q.id]?.last).filter(v => v != null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  return { m, l, w, avg, total: list.length };
}

const tr = (label, s) => `<tr><td>${label}</td><td class="n">${s.total}</td><td class="n" style="color:var(--ok)">${s.m}</td>
  <td class="n" style="color:var(--warn)">${s.l}</td><td class="n" style="color:var(--err)">${s.w}</td>
  <td class="n">${s.avg ?? '—'}</td><td style="width:22%">${bar(pct(s.m, s.total), 'ok')}</td></tr>`;
const head = '<tr><th></th><th class="n">Всего</th><th class="n">Освоено</th><th class="n">В процессе</th><th class="n">Слабые</th><th class="n">Ср. балл</th><th></th></tr>';

export default function progress(root) {
  const sessions = state.sessions.slice().reverse();
  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Прогресс</h1><p>«Освоено» — вопрос несколько раз подряд отвечен уверенно и ушёл на редкое повторение.</p></div></div>
    <h2>По уровням</h2>
    <div class="panel"><table>${head}${LEVELS.map(l => tr(`<b>${l.name}</b> <span class="faint">${l.exp}</span>`, rowStats(bank.questions.filter(q => q.l === l.id)))).join('')}</table></div>
    <h2>По направлениям</h2>
    <div class="panel"><table>${head}${bank.categories.map(c => tr(`<span class="row">${catMark(c, 's')}${esc(c.name)}</span>`, rowStats(c.questions))).join('')}</table></div>
    <h2>История тренировок</h2>
    <div class="panel">${sessions.length ? `<table><tr><th>Дата</th><th>Направления</th><th class="n">Вопросов</th><th class="n">Средний балл</th><th>Проверка</th></tr>
      ${sessions.slice(0, 50).map(s => `<tr><td class="num">${new Date(s.at).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })}</td>
        <td>${s.cats?.length ? esc(s.cats.map(id => bank.catById.get(id)?.name || id).join(', ')) : 'Все'}</td>
        <td class="n">${s.size}</td><td class="n"><span class="tag ${verdictFor(s.avg).tone}">${s.avg}</span></td>
        <td class="faint">${s.engine === 'ai' ? 'Claude' : 'Офлайн'}</td></tr>`).join('')}</table>`
      : `<div class="empty"><h3>Тренировок пока не было</h3>${plural(bank.questions.length, 'вопрос', 'вопроса', 'вопросов')} ждут тебя.</div>`}</div>
  </div>`;
}
