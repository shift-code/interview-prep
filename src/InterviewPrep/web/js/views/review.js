import { bank, select } from '../data.js';
import { state, save, today, card, isDue, status, recordRecall, toggleFavorite, MASTERED_BOX } from '../store.js';
import { icon, esc, md, catMark, levelTag, shuffle, plural, bar, pct, ring, toast } from '../ui.js';
import { navigate } from '../main.js';

// Flashcard review driven by the Leitner schedule.
// Space — show the answer, 1/2/3 — grade, Ctrl+Z / Backspace — undo the last grade.

const NEW_BATCH = 20;
const MODES = { due: 'Повторение по расписанию', new: 'Новые карточки', favorites: 'Избранное', retry: 'Работа над ошибками' };
// Mirrors store.recordRecall: which Leitner box a grade moves the card to.
const GRADES = [
  { label: 'Не помню', next: box => 0 },
  { label: 'Сомневаюсь', next: box => Math.max(1, box) },
  { label: 'Помню', next: box => Math.min(5, box + 1) },
];
const BOX_HINT = ['сегодня', 'через 1 день', 'через 3 дня', 'через неделю', 'через 16 дней', 'через 35 дней'];
const RETURN_HINT = ['вернётся сегодня', 'вернётся завтра', 'через 3 дня', 'через неделю', 'через 16 дней', 'через 35 дней'];

let deck = null; // survives navigation, so an interrupted session can be resumed

const exists = id => bank.byId.has(id);
const dueIds = () => bank.questions.filter(q => isDue(q.id)).sort((a, b) => card(a.id).due - card(b.id).due).map(q => q.id);
const freshPool = () => select({ cats: state.settings.cats, levels: state.settings.levels }).filter(q => status(q.id) === 'new');
const favIds = () => Object.keys(state.favorites).filter(exists);

function build(mode, ids) {
  if (!ids) {
    if (mode === 'due') ids = dueIds();
    else if (mode === 'favorites') ids = shuffle(favIds());
    else ids = shuffle(freshPool()).slice(0, NEW_BATCH).map(q => q.id);
  }
  ids = ids.filter(exists);
  deck = ids.length ? { mode, ids, i: 0, shown: false, grades: [], undo: [] } : null;
  return deck;
}

export default function review(root) {
  let alive = true;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const render = (focus = true) => {
    if (!alive) return;
    if (!deck) renderStart(root);
    else if (deck.i >= deck.ids.length) renderDone(root);
    else renderCard(root);
    if (focus) root.querySelector('[data-autofocus]')?.focus({ preventScroll: true });
  };

  const start = (mode, ids) => {
    if (!build(mode, ids)) { toast('Подходящих карточек нет', 'err'); return render(); }
    render();
  };

  const reveal = () => {
    if (!deck || deck.shown || deck.i >= deck.ids.length) return;
    deck.shown = true;
    render();
    const ans = root.querySelector('.rv-answer');
    if (ans && !reduceMotion) ans.classList.add('rv-flip');
  };

  const grade = g => {
    const id = deck.ids[deck.i];
    const t = today();
    // snapshot what recordRecall touches, so the grade can be taken back exactly
    deck.undo.push({ id, card: state.cards[id] ? { ...state.cards[id] } : null, day: t, act: state.activity[t] });
    if (deck.undo.length > 50) deck.undo.shift();
    recordRecall(id, g);
    deck.grades.push(g);
    deck.i++;
    deck.shown = false;
    render();
  };

  const undo = () => {
    const u = deck?.undo.pop();
    if (!u) return;
    if (u.card) state.cards[u.id] = u.card; else delete state.cards[u.id];
    if (u.act) state.activity[u.day] = u.act; else delete state.activity[u.day];
    save();
    deck.grades.pop();
    deck.i = Math.max(0, deck.i - 1);
    deck.shown = true; // you already saw the answer; regrade right away
    render();
    toast('Оценка отменена');
  };

  root.onclick = e => {
    const t = e.target.closest('[data-mode],[data-act],[data-grade],[data-fav]');
    if (!t) return;
    if (t.dataset.mode) return start(t.dataset.mode);
    if (t.dataset.grade) return deck?.shown && grade(Number(t.dataset.grade));
    if (t.dataset.fav) {
      const on = toggleFavorite(t.dataset.fav);
      t.classList.toggle('on', on);
      t.setAttribute('aria-pressed', on);
      t.title = on ? 'Убрать из избранного' : 'В избранное';
      return;
    }
    switch (t.dataset.act) {
      case 'show': return reveal();
      case 'undo': return undo();
      case 'close': deck = null; return render();
      case 'retry': {
        const missed = deck.ids.filter((id, i) => deck.grades[i] === 0);
        return start('retry', shuffle(missed));
      }
      case 'more-new': return start('new');
      case 'practice': return navigate('practice', { ids: deck.ids[deck.i] });
    }
  };

  const onKey = e => {
    if (!deck || e.repeat || e.altKey || e.metaKey) return;
    if (e.target.closest?.('input,textarea,select,[contenteditable]')) return;
    if ((e.ctrlKey && e.code === 'KeyZ') || (!e.ctrlKey && e.key === 'Backspace')) {
      if (deck.undo.length) { e.preventDefault(); undo(); }
      return;
    }
    if (e.ctrlKey || deck.i >= deck.ids.length) return;
    if (e.code === 'Space' || (e.key === 'Enter' && !deck.shown && !e.target.closest?.('button,a'))) {
      if (!deck.shown) { e.preventDefault(); reveal(); }
      else if (e.code === 'Space') e.preventDefault(); // don't scroll or re-click a focused button
    } else if (deck.shown && ['1', '2', '3'].includes(e.key)) {
      e.preventDefault();
      grade(Number(e.key) - 1);
    } else if (e.key === 'Escape') {
      deck = null;
      render();
    }
  };
  document.addEventListener('keydown', onKey);

  if (deck && !deck.ids.every(exists)) deck = null; // bank changed under a saved deck
  render(false);
  return () => { alive = false; document.removeEventListener('keydown', onKey); root.onclick = null; };
}

function renderStart(root) {
  const due = dueIds().length;
  const favs = favIds().length;
  const fresh = freshPool().length;
  const tried = bank.questions.filter(q => state.cards[q.id]?.attempts);
  const boxes = [0, 0, 0, 0, 0, 0];
  for (const q of tried) boxes[Math.min(5, card(q.id).box)]++;
  const mastered = boxes.slice(MASTERED_BOX).reduce((a, b) => a + b, 0);
  const nextDue = tried.filter(q => !isDue(q.id)).reduce((m, q) => Math.min(m, card(q.id).due), Infinity);

  const dueSub = due ? 'карточки, срок которых подошёл'
    : nextDue < Infinity ? `следующие ${whenText(nextDue)}` : 'появятся после первых ответов';

  root.innerHTML = `<div class="page page-narrow rv">
    <div class="page-head"><div><h1>Повторение</h1><p>Карточки по системе интервального повторения: чем увереннее ответ, тем реже вопрос возвращается.</p></div></div>
    <div class="grid g3">
      <div class="panel kpi rv-mode ${due ? 'rv-hot' : ''}"><div class="label">К повторению сегодня</div><div class="value">${due}</div><div class="sub">${dueSub}</div>
        <button class="btn primary" data-mode="due" ${due ? 'data-autofocus' : 'disabled'}>${icon('review', 14)}Повторить</button></div>
      <div class="panel kpi rv-mode"><div class="label">Новые карточки</div><div class="value">${Math.min(NEW_BATCH, fresh)}</div>
        <div class="sub">${fresh ? `${fresh > NEW_BATCH ? `из ${fresh} · ` : ''}по фильтрам тренировки` : 'по фильтрам тренировки все изучены'}</div>
        <button class="btn" data-mode="new" ${fresh ? (due ? '' : 'data-autofocus') : 'disabled'}>${icon('spark', 14)}Изучать новые</button></div>
      <div class="panel kpi rv-mode"><div class="label">Избранное</div><div class="value">${favs}</div>
        <div class="sub">${favs ? 'в случайном порядке' : 'отмечай звёздочкой в «Вопросах»'}</div>
        <button class="btn" data-mode="favorites" ${favs ? '' : 'disabled'}>${icon('star', 14)}Пройти</button></div>
    </div>
    <h2>Распределение по коробкам</h2>
    <div class="panel pad">${tried.length ? `
      <p class="faint rv-boxes-note">Освоено ${mastered} из ${tried.length} изученных (коробка ${MASTERED_BOX} и выше).</p>
      ${boxes.map((n, b) => `<div class="rv-box">
        <span class="rv-box-name">${b === 0 ? 'Не помню' : `Коробка ${b}`}<small>${BOX_HINT[b]}</small></span>
        ${bar(pct(n, tried.length), b === 0 ? 'err' : b >= MASTERED_BOX ? 'ok' : 'warn')}
        <span class="num muted rv-box-n">${n}</span></div>`).join('')}`
      : '<div class="empty rv-empty-small"><h3>Здесь пока пусто</h3>Ответь на несколько вопросов в тренировке или начни с новых карточек.</div>'}</div>
    <p class="faint rv-keys">${icon('spark', 13)}<span><kbd>Space</kbd> показать ответ · <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> оценка · <kbd>Ctrl Z</kbd> отменить оценку · <kbd>Esc</kbd> выйти</span></p>
  </div>`;
}

function renderDone(root) {
  const g = deck.grades;
  const n = g.length;
  const [no, maybe, yes] = [0, 1, 2].map(k => g.filter(x => x === k).length);
  const score = pct(yes + maybe * 0.5, n);
  const freshLeft = deck.mode === 'new' ? freshPool().length : 0;
  const head = !n ? 'Колода пуста' : no === 0 ? 'Отличная работа!' : score >= 60 ? 'Колода пройдена' : 'Есть над чем поработать';

  root.innerHTML = `<div class="page page-narrow rv"><div class="panel rv-done">
    <div class="ring-wrap">${ring(score, 96, 8, score >= 75 ? 'ok' : score >= 45 ? 'warn' : 'err')}<b>${score}%</b></div>
    <h3>${head}</h3>
    <p class="muted">${esc(MODES[deck.mode] || '')} · ${plural(n, 'карточка', 'карточки', 'карточек')}</p>
    <div class="rv-tally">
      <span class="tag ok">${icon('check', 12)}Помню ${yes}</span><span class="tag warn">Сомневаюсь ${maybe}</span><span class="tag err">${icon('x', 12)}Не помню ${no}</span>
    </div>
    ${no ? `<p class="faint">Карточки «не помню» вернутся в повторение уже сегодня.</p>` : ''}
    <div class="row rv-done-actions">
      ${no ? `<button class="btn primary" data-act="retry" data-autofocus>${icon('review', 14)}Повторить ошибки (${no})</button>` : ''}
      ${freshLeft ? `<button class="btn ${no ? '' : 'primary'}" data-act="more-new" ${no ? '' : 'data-autofocus'}>${icon('spark', 14)}Ещё новые</button>` : ''}
      <button class="btn ${no || freshLeft ? '' : 'primary'}" data-act="close" ${no || freshLeft ? '' : 'data-autofocus'}>Готово</button>
      ${deck.undo.length ? `<button class="btn ghost" data-act="undo">${icon('arrowLeft', 14)}Отменить последнюю оценку</button>` : ''}
    </div></div></div>`;
}

function renderCard(root) {
  const q = bank.byId.get(deck.ids[deck.i]);
  const cat = bank.catById.get(q.cat);
  const c = card(q.id);
  const fav = Boolean(state.favorites[q.id]);
  const [no, maybe, yes] = [0, 1, 2].map(k => deck.grades.filter(x => x === k).length);
  const total = deck.ids.length;
  const seen = c.attempts ? `Повторялась ${plural(c.attempts, 'раз', 'раза', 'раз')} · коробка ${c.box}` : 'Новая карточка';

  root.innerHTML = `<div class="page page-narrow rv">
    <div class="session-top rv-top">
      <span class="num" aria-label="Карточка ${deck.i + 1} из ${total}">${deck.i + 1} / ${total}</span>
      <div class="rv-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${deck.i}" aria-label="Пройдено карточек">${bar(pct(deck.i, total))}</div>
      <span class="rv-mini num" title="Помню · сомневаюсь · не помню"><i class="ok">${yes}</i><i class="warn">${maybe}</i><i class="err">${no}</i></span>
      <button class="btn ghost sm" data-act="undo" ${deck.undo.length ? '' : 'disabled'} title="Отменить последнюю оценку (Ctrl+Z)">${icon('arrowLeft', 14)}Назад</button>
      <button class="btn ghost sm" data-act="close" title="Завершить (Esc)">${icon('x', 14)}Закрыть</button>
    </div>
    <div class="panel qcard flash rv-card ${deck.shown ? 'is-shown' : ''}" aria-live="polite">
      <div class="meta">${catMark(cat, 's')}<span class="muted">${esc(cat.name)}</span>${levelTag(q.l)}<span class="faint rv-seen">${seen}</span><span class="spacer"></span>
        <button class="fav ${fav ? 'on' : ''}" data-fav="${esc(q.id)}" aria-pressed="${fav}" aria-label="В избранное" title="${fav ? 'Убрать из избранного' : 'В избранное'}">${icon('star')}</button></div>
      <div class="qtext" tabindex="-1" ${deck.shown ? '' : 'data-autofocus'}>${md(q.q)}</div>
      ${deck.shown ? `<div class="reveal rv-answer" tabindex="-1" data-autofocus><div class="rv-answer-label">Эталонный ответ</div>${md(q.a)}</div>
        <div class="recall" role="group" aria-label="Насколько хорошо ты помнил ответ">${GRADES.map((g, i) =>
          `<button class="btn r${i}" data-grade="${i}"><span class="rv-grade"><b>${g.label}</b><small>${RETURN_HINT[g.next(c.box)]}</small></span><kbd>${i + 1}</kbd></button>`).join('')}</div>`
        : `<div class="recall rv-ask"><button class="btn primary" data-act="show">${icon('eye', 14)}Показать ответ <kbd>Space</kbd></button>
          <button class="btn" data-act="practice">${icon('practice', 14)}Ответить письменно</button></div>`}
    </div>
    <p class="faint rv-hint">${deck.shown ? 'Оцени честно: от этого зависит, когда карточка вернётся.' : 'Вспомни ответ про себя, затем открой эталон.'}</p>
  </div>`;
}

function whenText(ts) {
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return 'позже сегодня';
  if (days === 1) return 'завтра';
  return `через ${plural(days, 'день', 'дня', 'дней')}`;
}
