import { bank, LEVELS, select } from '../data.js';
import { state, status, toggleFavorite } from '../store.js';
import { icon, esc, md, catMark, levelTag, plural } from '../ui.js';
import { navigate } from '../main.js';

const PAGE = 60;
const STATUSES = [['all', 'Любой статус'], ['new', 'Новые'], ['learning', 'В процессе'], ['weak', 'Слабые'], ['mastered', 'Освоенные'], ['fav', 'Избранное']];
const filter = { query: '', cat: '', levels: new Set([0, 1, 2, 3]), status: 'all', limit: PAGE };

export default function library(root, params) {
  if (params.cat) filter.cat = params.cat;

  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Вопросы</h1><p>Вся база с эталонными ответами. Поиск идёт по вопросам и ответам.</p></div></div>
    <div class="filters">
      <label class="search">${icon('search')}<input class="input" data-f="query" placeholder="Поиск… (Ctrl+K)" value="${esc(filter.query)}"></label>
      <select class="input" data-f="cat"><option value="">Все направления</option>${bank.categories.map(c =>
        `<option value="${c.id}" ${filter.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select class="input" data-f="status">${STATUSES.map(([v, t]) => `<option value="${v}" ${filter.status === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    </div>
    <div class="row" style="margin-bottom:16px" data-levels></div>
    <div data-list></div>
  </div>`;

  const list = root.querySelector('[data-list]');
  const levelsEl = root.querySelector('[data-levels]');

  const renderList = () => {
    levelsEl.innerHTML = LEVELS.map(l => `<button class="chip ${filter.levels.has(l.id) ? 'on' : ''}" data-level="${l.id}">${l.name}</button>`).join('') +
      '<span class="spacer"></span><span class="faint num" data-total></span>';
    let qs = select({ cats: filter.cat ? [filter.cat] : [], levels: [...filter.levels], query: filter.query });
    if (filter.status === 'fav') qs = qs.filter(q => state.favorites[q.id]);
    else if (filter.status !== 'all') qs = qs.filter(q => status(q.id) === filter.status);
    levelsEl.querySelector('[data-total]').textContent = plural(qs.length, 'вопрос', 'вопроса', 'вопросов');
    if (!qs.length) { list.innerHTML = '<div class="panel empty"><h3>Ничего не найдено</h3>Измени запрос или фильтры.</div>'; return; }
    const hl = filter.query.trim();
    list.innerHTML = `<div class="panel">${qs.slice(0, filter.limit).map(q => {
      const c = bank.catById.get(q.cat);
      return `<div class="qrow ${hl ? 'open' : ''}" data-id="${q.id}">
        <div class="qrow-head" data-toggle><span class="chev">${icon('chevron', 14)}</span><span class="dot ${status(q.id)}" title="${statusTitle(q.id)}"></span>
          <span class="t">${md(q.q, hl)}</span>${filter.cat ? '' : catMark(c, 's')}${levelTag(q.l)}
          <button class="fav ${state.favorites[q.id] ? 'on' : ''}" data-fav="${q.id}" title="В избранное">${icon('star', 15)}</button></div>
        <div class="qrow-body">${md(q.a, hl)}<div class="row"><button class="btn sm" data-practice="${q.id}">${icon('practice', 13)}Ответить письменно</button></div></div>
      </div>`;
    }).join('')}</div>${qs.length > filter.limit ? `<div class="more"><button class="btn" data-more>Показать ещё (${qs.length - filter.limit})</button></div>` : ''}`;
  };

  let t;
  root.oninput = e => {
    const f = e.target.dataset.f;
    if (!f) return;
    clearTimeout(t);
    t = setTimeout(() => { filter[f] = e.target.value; filter.limit = PAGE; renderList(); }, f === 'query' ? 150 : 0);
  };
  root.onclick = e => {
    const el = e.target.closest('[data-fav],[data-practice],[data-more],[data-level],[data-toggle]');
    if (!el) return;
    if (el.dataset.fav) { e.stopPropagation(); el.classList.toggle('on', toggleFavorite(el.dataset.fav)); return; }
    if (el.dataset.practice) return navigate('practice', { ids: el.dataset.practice });
    if (el.dataset.more !== undefined) { filter.limit += PAGE; return renderList(); }
    if (el.dataset.level !== undefined) {
      const l = Number(el.dataset.level);
      if (filter.levels.has(l) && filter.levels.size === 1) return;
      filter.levels.has(l) ? filter.levels.delete(l) : filter.levels.add(l);
      filter.limit = PAGE;
      return renderList();
    }
    el.closest('.qrow').classList.toggle('open');
  };

  renderList();
  if (params.focus) root.querySelector('[data-f=query]').focus();
  return () => { root.oninput = root.onclick = null; clearTimeout(t); };
}

function statusTitle(id) {
  return { new: 'Новый', learning: 'В процессе', weak: 'Слабый', mastered: 'Освоен' }[status(id)];
}
