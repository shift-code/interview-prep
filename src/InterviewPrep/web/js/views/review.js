import { bank, LEVELS, select } from '../data.js';
import { state, card, isDue, status, recordRecall, toggleFavorite } from '../store.js';
import { icon, esc, md, catMark, levelTag, shuffle, plural, bar, pct } from '../ui.js';
import { navigate } from '../main.js';

// Flashcard review driven by the Leitner schedule: due cards first, optionally topped up with new ones.
let deck = null;

function build(mode) {
  let ids;
  if (mode === 'due') {
    ids = bank.questions.filter(q => isDue(q.id)).sort((a, b) => card(a.id).due - card(b.id).due).map(q => q.id);
  } else if (mode === 'favorites') {
    ids = shuffle(bank.questions.filter(q => state.favorites[q.id])).map(q => q.id);
  } else {
    const s = state.settings;
    ids = shuffle(select({ cats: s.cats, levels: s.levels }).filter(q => status(q.id) === 'new')).slice(0, 20).map(q => q.id);
  }
  deck = { mode, ids, i: 0, shown: false, tally: [0, 0, 0] };
}

export default function review(root) {
  const render = () => (deck ? renderCard(root) : renderStart(root));

  const grade = g => {
    recordRecall(deck.ids[deck.i], g);
    deck.tally[g]++;
    deck.i++;
    deck.shown = false;
    render();
  };

  root.onclick = e => {
    const t = e.target.closest('[data-mode],[data-act],[data-grade],[data-fav]');
    if (!t) return;
    if (t.dataset.mode) { build(t.dataset.mode); return render(); }
    if (t.dataset.grade) return grade(Number(t.dataset.grade));
    if (t.dataset.fav) { t.classList.toggle('on', toggleFavorite(t.dataset.fav)); return; }
    if (t.dataset.act === 'show') { deck.shown = true; return render(); }
    if (t.dataset.act === 'close') { deck = null; return render(); }
    if (t.dataset.act === 'practice') navigate('practice', { ids: deck.ids[deck.i] });
  };

  const onKey = e => {
    if (!deck || deck.i >= deck.ids.length || e.target.closest?.('input,textarea')) return;
    if (e.code === 'Space' && !deck.shown) { e.preventDefault(); deck.shown = true; render(); }
    else if (deck.shown && ['1', '2', '3'].includes(e.key)) grade(Number(e.key) - 1);
  };
  document.addEventListener('keydown', onKey);
  render();
  return () => { document.removeEventListener('keydown', onKey); root.onclick = null; };
}

function renderStart(root) {
  const due = bank.questions.filter(q => isDue(q.id)).length;
  const favs = Object.keys(state.favorites).length;
  const fresh = select({ cats: state.settings.cats, levels: state.settings.levels }).filter(q => status(q.id) === 'new').length;
  const box = n => bank.questions.filter(q => state.cards[q.id]?.attempts && card(q.id).box === n).length;
  const tried = bank.questions.filter(q => state.cards[q.id]?.attempts).length;

  root.innerHTML = `<div class="page page-narrow">
    <div class="page-head"><div><h1>Повторение</h1><p>Карточки по системе интервального повторения: чем увереннее ответ, тем реже вопрос возвращается.</p></div></div>
    <div class="grid g3">
      <div class="panel kpi"><div class="label">К повторению сегодня</div><div class="value">${due}</div>
        <button class="btn primary" style="margin-top:12px" data-mode="due" ${due ? '' : 'disabled'}>${icon('review', 14)}Повторить</button></div>
      <div class="panel kpi"><div class="label">Новые карточки</div><div class="value">${Math.min(20, fresh)}</div><div class="sub">по фильтрам тренировки</div>
        <button class="btn" style="margin-top:12px" data-mode="new" ${fresh ? '' : 'disabled'}>Изучать новые</button></div>
      <div class="panel kpi"><div class="label">Избранное</div><div class="value">${favs}</div>
        <button class="btn" style="margin-top:12px" data-mode="favorites" ${favs ? '' : 'disabled'}>${icon('star', 14)}Пройти</button></div>
    </div>
    <h2>Распределение по коробкам</h2>
    <div class="panel pad">${tried ? [0, 1, 2, 3, 4, 5].map(n =>
      `<div class="row" style="margin:6px 0"><span class="faint num" style="width:110px">${n === 0 ? 'Не помню' : `Коробка ${n}`}</span>
        <div style="flex:1">${bar(pct(box(n), tried), n === 0 ? 'err' : n >= 3 ? 'ok' : 'warn')}</div><span class="num muted" style="width:40px;text-align:right">${box(n)}</span></div>`).join('')
      : '<div class="empty" style="padding:16px"><h3>Здесь пока пусто</h3>Ответь на несколько вопросов в тренировке или начни с новых карточек.</div>'}</div>
  </div>`;
}

function renderCard(root) {
  if (deck.i >= deck.ids.length) {
    const [no, maybe, yes] = deck.tally;
    root.innerHTML = `<div class="page page-narrow"><div class="panel empty">
      <h3>Колода пройдена</h3><p>${plural(deck.ids.length, 'карточка', 'карточки', 'карточек')}: помню ${yes} · сомневаюсь ${maybe} · не помню ${no}</p>
      <button class="btn primary" data-act="close">Готово</button></div></div>`;
    return;
  }
  const q = bank.byId.get(deck.ids[deck.i]);
  const cat = bank.catById.get(q.cat);
  root.innerHTML = `<div class="page page-narrow">
    <div class="session-top"><span class="num">${deck.i + 1} / ${deck.ids.length}</span>${bar(pct(deck.i, deck.ids.length))}
      <button class="btn ghost sm" data-act="close">${icon('x', 14)}Закрыть</button></div>
    <div class="panel qcard flash">
      <div class="meta">${catMark(cat, 's')}<span class="muted">${esc(cat.name)}</span>${levelTag(q.l)}<span class="spacer"></span>
        <button class="fav ${state.favorites[q.id] ? 'on' : ''}" data-fav="${q.id}" title="В избранное">${icon('star')}</button></div>
      <div class="qtext">${md(q.q)}</div>
      ${deck.shown ? `<div class="reveal">${md(q.a)}</div>
        <div class="recall"><button class="btn r0" data-grade="0">Не помню <kbd>1</kbd></button>
          <button class="btn r1" data-grade="1">Сомневаюсь <kbd>2</kbd></button><button class="btn r2" data-grade="2">Помню <kbd>3</kbd></button></div>`
        : `<div class="recall" style="grid-template-columns:1fr auto"><button class="btn primary" data-act="show">${icon('eye', 14)}Показать ответ <kbd>Space</kbd></button>
          <button class="btn" data-act="practice">${icon('practice', 14)}Ответить письменно</button></div>`}
    </div></div>`;
}
