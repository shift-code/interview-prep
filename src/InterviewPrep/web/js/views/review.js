import { bank, select } from '../data.js';
import { state, save, today, card, isDue, status, recordRecall, toggleFavorite, MASTERED_BOX } from '../store.js';
import { icon, esc, md, catMark, levelTag, shuffle, bar, pct, ring, toast } from '../ui.js';
import { t, th } from '../i18n.js';
import { navigate } from '../main.js';

// Flashcard review driven by the Leitner schedule.
// Space — show the answer, 1/2/3 — grade, Ctrl+Z / Backspace — undo the last grade.

const NEW_BATCH = 20;
// Mirrors store.recordRecall: which Leitner box a grade moves the card to (labels: review.grade.<key>).
const GRADES = [
  { key: 'no', next: box => 0 },
  { key: 'maybe', next: box => Math.max(1, box) },
  { key: 'yes', next: box => Math.min(5, box + 1) },
];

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
    if (!build(mode, ids)) { toast(t('review.toast.noCards'), 'err'); return render(); }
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
    const day = today();
    // snapshot what recordRecall touches, so the grade can be taken back exactly
    deck.undo.push({ id, card: state.cards[id] ? { ...state.cards[id] } : null, day, act: state.activity[day] });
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
    toast(t('review.toast.undone'));
  };

  root.onclick = e => {
    const el = e.target.closest('[data-mode],[data-act],[data-grade],[data-fav]');
    if (!el) return;
    if (el.dataset.mode) return start(el.dataset.mode);
    if (el.dataset.grade) return deck?.shown && grade(Number(el.dataset.grade));
    if (el.dataset.fav) {
      const on = toggleFavorite(el.dataset.fav);
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on);
      el.title = t(on ? 'review.fav.remove' : 'review.fav.add');
      return;
    }
    switch (el.dataset.act) {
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

  const dueSub = due ? t('review.start.due.ready')
    : nextDue < Infinity ? nextDueText(nextDue) : t('review.start.due.none');
  const newSub = !fresh ? t('review.start.new.subNone')
    : fresh > NEW_BATCH ? t('review.start.new.subMore', { total: fresh }) : t('review.start.new.sub');
  const favSub = favs ? t('review.start.fav.sub') : t('review.start.fav.subNone', { section: t('library.title') });

  root.innerHTML = `<div class="page page-narrow rv">
    <div class="page-head"><div><h1>${esc(t('review.title'))}</h1><p>${esc(t('review.subtitle'))}</p></div></div>
    <div class="grid g3">
      <div class="panel kpi rv-mode ${due ? 'rv-hot' : ''}"><div class="label">${esc(t('review.start.due.label'))}</div><div class="value">${due}</div><div class="sub">${esc(dueSub)}</div>
        <button class="btn primary" data-mode="due" ${due ? 'data-autofocus' : 'disabled'}>${icon('review', 14)}${esc(t('review.start.due.action'))}</button></div>
      <div class="panel kpi rv-mode"><div class="label">${esc(t('review.start.new.label'))}</div><div class="value">${Math.min(NEW_BATCH, fresh)}</div>
        <div class="sub">${esc(newSub)}</div>
        <button class="btn" data-mode="new" ${fresh ? (due ? '' : 'data-autofocus') : 'disabled'}>${icon('spark', 14)}${esc(t('review.start.new.action'))}</button></div>
      <div class="panel kpi rv-mode"><div class="label">${esc(t('review.start.fav.label'))}</div><div class="value">${favs}</div>
        <div class="sub">${esc(favSub)}</div>
        <button class="btn" data-mode="favorites" ${favs ? '' : 'disabled'}>${icon('star', 14)}${esc(t('review.start.fav.action'))}</button></div>
    </div>
    <h2>${esc(t('review.start.boxes.title'))}</h2>
    <div class="panel pad">${tried.length ? `
      <p class="faint rv-boxes-note">${esc(t('review.start.boxes.note', { mastered, n: tried.length, box: MASTERED_BOX }))}</p>
      ${boxes.map((n, b) => `<div class="rv-box">
        <span class="rv-box-name">${esc(b === 0 ? t('review.grade.no') : t('review.start.boxes.box', { n: b }))}<small>${esc(t(`review.boxHint.${b}`))}</small></span>
        ${bar(pct(n, tried.length), b === 0 ? 'err' : b >= MASTERED_BOX ? 'ok' : 'warn')}
        <span class="num muted rv-box-n">${n}</span></div>`).join('')}`
      : `<div class="empty rv-empty-small"><h3>${esc(t('review.start.boxes.emptyTitle'))}</h3>${esc(t('review.start.boxes.emptyText'))}</div>`}</div>
    <p class="faint rv-keys">${icon('spark', 13)}<span>${th('review.start.keys')}</span></p>
  </div>`;
}

function renderDone(root) {
  const g = deck.grades;
  const n = g.length;
  const [no, maybe, yes] = [0, 1, 2].map(k => g.filter(x => x === k).length);
  const score = pct(yes + maybe * 0.5, n);
  const freshLeft = deck.mode === 'new' ? freshPool().length : 0;
  const head = t(!n ? 'review.done.headEmpty' : no === 0 ? 'review.done.headGreat' : score >= 60 ? 'review.done.headDone' : 'review.done.headWork');

  root.innerHTML = `<div class="page page-narrow rv"><div class="panel rv-done">
    <div class="ring-wrap">${ring(score, 96, 8, score >= 75 ? 'ok' : score >= 45 ? 'warn' : 'err')}<b>${score}%</b></div>
    <h3>${esc(head)}</h3>
    <p class="muted">${esc(t('review.done.summary', { mode: t(`review.mode.${deck.mode}`), n }))}</p>
    <div class="rv-tally">
      <span class="tag ok">${icon('check', 12)}${esc(t('review.done.tallyYes', { n: yes }))}</span><span class="tag warn">${esc(t('review.done.tallyMaybe', { n: maybe }))}</span><span class="tag err">${icon('x', 12)}${esc(t('review.done.tallyNo', { n: no }))}</span>
    </div>
    ${no ? `<p class="faint">${esc(t('review.done.retryNote'))}</p>` : ''}
    <div class="row rv-done-actions">
      ${no ? `<button class="btn primary" data-act="retry" data-autofocus>${icon('review', 14)}${esc(t('review.done.retry', { n: no }))}</button>` : ''}
      ${freshLeft ? `<button class="btn ${no ? '' : 'primary'}" data-act="more-new" ${no ? '' : 'data-autofocus'}>${icon('spark', 14)}${esc(t('review.done.moreNew'))}</button>` : ''}
      <button class="btn ${no || freshLeft ? '' : 'primary'}" data-act="close" ${no || freshLeft ? '' : 'data-autofocus'}>${esc(t('review.done.close'))}</button>
      ${deck.undo.length ? `<button class="btn ghost" data-act="undo">${icon('arrowLeft', 14)}${esc(t('review.done.undo'))}</button>` : ''}
    </div></div></div>`;
}

function renderCard(root) {
  const q = bank.byId.get(deck.ids[deck.i]);
  const cat = bank.catById.get(q.cat);
  const c = card(q.id);
  const fav = Boolean(state.favorites[q.id]);
  const [no, maybe, yes] = [0, 1, 2].map(k => deck.grades.filter(x => x === k).length);
  const total = deck.ids.length;
  const seen = c.attempts ? t('review.card.seen', { n: c.attempts, box: c.box }) : t('review.card.isNew');

  root.innerHTML = `<div class="page page-narrow rv">
    <div class="session-top rv-top">
      <span class="num" aria-label="${esc(t('review.card.counter', { i: deck.i + 1, total }))}">${deck.i + 1} / ${total}</span>
      <div class="rv-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${deck.i}" aria-label="${esc(t('review.card.progress'))}">${bar(pct(deck.i, total))}</div>
      <span class="rv-mini num" title="${esc(t('review.card.mini'))}"><i class="ok">${yes}</i><i class="warn">${maybe}</i><i class="err">${no}</i></span>
      <button class="btn ghost sm" data-act="undo" ${deck.undo.length ? '' : 'disabled'} title="${esc(t('review.card.undoTitle'))}">${icon('arrowLeft', 14)}${esc(t('review.card.back'))}</button>
      <button class="btn ghost sm" data-act="close" title="${esc(t('review.card.closeTitle'))}">${icon('x', 14)}${esc(t('review.card.close'))}</button>
    </div>
    <div class="panel qcard flash rv-card ${deck.shown ? 'is-shown' : ''}" aria-live="polite">
      <div class="meta">${catMark(cat, 's')}<span class="muted">${esc(cat.name)}</span>${levelTag(q.l)}<span class="faint rv-seen">${esc(seen)}</span><span class="spacer"></span>
        <button class="fav ${fav ? 'on' : ''}" data-fav="${esc(q.id)}" aria-pressed="${fav}" aria-label="${esc(t('review.fav.add'))}" title="${esc(t(fav ? 'review.fav.remove' : 'review.fav.add'))}">${icon('star')}</button></div>
      <div class="qtext" tabindex="-1" ${deck.shown ? '' : 'data-autofocus'}>${md(q.q)}</div>
      ${deck.shown ? `<div class="reveal rv-answer" tabindex="-1" data-autofocus><div class="rv-answer-label">${esc(t('review.card.answerLabel'))}</div>${md(q.a)}</div>
        <div class="recall" role="group" aria-label="${esc(t('review.card.gradeGroup'))}">${GRADES.map((g, i) =>
          `<button class="btn r${i}" data-grade="${i}"><span class="rv-grade"><b>${esc(t(`review.grade.${g.key}`))}</b><small>${esc(t(`review.returnHint.${g.next(c.box)}`))}</small></span><kbd>${i + 1}</kbd></button>`).join('')}</div>`
        : `<div class="recall rv-ask"><button class="btn primary" data-act="show">${icon('eye', 14)}${esc(t('review.card.show'))} <kbd>Space</kbd></button>
          <button class="btn" data-act="practice">${icon('practice', 14)}${esc(t('review.card.practice'))}</button></div>`}
    </div>
    <p class="faint rv-hint">${esc(t(deck.shown ? 'review.card.hintShown' : 'review.card.hintHidden'))}</p>
  </div>`;
}

/** «Next cards are due …» for the start screen: later today, tomorrow or in N days. */
function nextDueText(ts) {
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return t('review.start.due.nextLater');
  if (days === 1) return t('review.start.due.nextTomorrow');
  return t('review.start.due.nextDays', { n: days });
}
