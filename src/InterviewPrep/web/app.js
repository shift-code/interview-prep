'use strict';

const LEVELS = [
  { name: 'Стажёр', exp: 'без опыта / стажировка', c: 'var(--l0)' },
  { name: 'Junior', exp: 'до 1 года опыта', c: 'var(--l1)' },
  { name: 'Middle', exp: '1–3 года опыта', c: 'var(--l2)' },
  { name: 'Senior', exp: '3+ лет опыта', c: 'var(--l3)' },
];

const S = {
  cats: [], all: [], byId: {},
  cat: 'all', levels: new Set([0, 1, 2, 3]), query: '', view: 'home',
  deck: null, quiz: null,
};

// ---------- storage ----------
const KEY = 'interviewprep.v1';
let store = { status: {}, fav: {}, quiz: [], theme: 'dark', seen: 0 };
try { Object.assign(store, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { } };

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pct = (a, b) => b ? Math.round(a * 100 / b) : 0;
const bar = p => `<div class="bar"><i style="width:${p}%"></i></div>`;
const lvlBadge = l => `<span class="badge l${l}">${LEVELS[l].name}</span>`;

function md(text, hl) {
  const parts = String(text).split('```');
  return parts.map((p, i) => {
    if (i % 2) return `<pre><code>${esc(p.replace(/^\n/, '').replace(/\n$/, ''))}</code></pre>`;
    let h = esc(p).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
    if (hl) h = highlight(h, hl);
    return h;
  }).join('');
}
function highlight(html, q) {
  const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
  return html.replace(/(<[^>]+>)|([^<]+)/g, (m, tag, txt) => tag || txt.replace(re, '<mark>$1</mark>'));
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800);
}
function setTheme(t) {
  store.theme = t; save();
  document.documentElement.dataset.theme = t;
  try { window.chrome?.webview?.postMessage('theme:' + t); } catch { }
}

// ---------- data ----------
async function load() {
  const ids = await (await fetch('data/index.json')).json();
  const cats = await Promise.all(ids.map(id => fetch(`data/${id}.json`).then(r => r.json())));
  for (const c of cats) {
    c.questions.forEach((q, i) => {
      q.id = `${c.id}-${i}`; q.cat = c.id;
      S.all.push(q); S.byId[q.id] = q;
    });
  }
  S.cats = cats;
}
const catById = id => S.cats.find(c => c.id === id);

function filtered({ useQuery = true, cat = S.cat } = {}) {
  const q = S.query.trim().toLowerCase();
  return S.all.filter(x =>
    (cat === 'all' || x.cat === cat) && S.levels.has(x.l) &&
    (!useQuery || !q || x.q.toLowerCase().includes(q) || x.a.toLowerCase().includes(q)));
}
const known = list => list.filter(q => store.status[q.id] === 'known').length;

// ---------- chrome ----------
function renderCats() {
  const allK = known(S.all);
  let h = `<button class="cat ${S.cat === 'all' ? 'active' : ''}" data-cat="all">
    <span class="ico">🗂️</span><span class="name">Все категории</span><span class="cnt">${S.all.length}</span>${bar(pct(allK, S.all.length))}</button>`;
  for (const c of S.cats) {
    const k = known(c.questions);
    h += `<button class="cat ${S.cat === c.id ? 'active' : ''}" data-cat="${c.id}">
      <span class="ico">${c.icon}</span><span class="name">${esc(c.name)}</span><span class="cnt">${k}/${c.questions.length}</span>${bar(pct(k, c.questions.length))}</button>`;
  }
  $('#cats').innerHTML = h;
}
function renderLevels() {
  $('#levels').innerHTML = LEVELS.map((l, i) =>
    `<button class="chip ${S.levels.has(i) ? 'on' : ''}" data-l="${i}" title="${l.exp}">${l.name}</button>`).join('');
}
function renderCrumb() {
  const c = S.cat === 'all' ? null : catById(S.cat);
  $('#crumb').textContent = c ? `${c.icon} ${c.name}` : '🗂️ Все категории';
}
function go(view) {
  S.view = view;
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  render();
}
function render() {
  renderCats(); renderLevels(); renderCrumb();
  const v = $('#view'); v.scrollTop = 0;
  ({ home: viewHome, cards: viewCards, quiz: viewQuiz, list: viewList, favorites: viewFav, stats: viewStats })[S.view](v);
}

// ---------- home ----------
function viewHome(v) {
  const k = known(S.all), again = S.all.filter(q => store.status[q.id] === 'again').length;
  const fav = Object.keys(store.fav).length;
  const lastQuiz = store.quiz[store.quiz.length - 1];
  v.innerHTML = `<div class="wrap">
    <h1>Готовься к собеседованию 🚀</h1>
    <p class="sub">${S.all.length} вопросов по ${S.cats.length} направлениям — от стажёра до senior. Выбери уровень и начинай.</p>
    <div class="stats-row">
      <div class="card stat"><b>${k}</b><span>выучено из ${S.all.length}</span>${bar(pct(k, S.all.length))}</div>
      <div class="card stat"><b>${again}</b><span>нужно повторить</span></div>
      <div class="card stat"><b>${fav}</b><span>в избранном</span></div>
      <div class="card stat"><b>${lastQuiz ? pct(lastQuiz.score, lastQuiz.total) + '%' : '—'}</b><span>последний тест</span></div>
    </div>
    <h2>Выбери свой уровень</h2>
    <div class="grid">${LEVELS.map((l, i) => {
      const qs = S.all.filter(q => q.l === i);
      return `<div class="card tile lvl-card" style="--c:${l.c}" data-start-level="${i}">
        <b>${l.name}</b><div class="exp">${l.exp}</div><small>${known(qs)} / ${qs.length} выучено</small>${bar(pct(known(qs), qs.length))}</div>`;
    }).join('')}</div>
    <h2>Направления</h2>
    <div class="grid">${S.cats.map(c => {
      const kk = known(c.questions);
      return `<div class="card tile" data-start-cat="${c.id}"><div class="big">${c.icon}</div><b>${esc(c.name)}</b>
        <small>${c.questions.length} вопросов · ${pct(kk, c.questions.length)}%</small>${bar(pct(kk, c.questions.length))}</div>`;
    }).join('')}</div>
    <h2>Горячие клавиши</h2>
    <div class="card kbd"><kbd>Пробел</kbd> показать ответ &nbsp; <kbd>1</kbd> не знаю &nbsp; <kbd>2</kbd> знаю &nbsp;
      <kbd>←</kbd><kbd>→</kbd> навигация &nbsp; <kbd>F</kbd> в избранное &nbsp; <kbd>Ctrl+K</kbd> поиск &nbsp; <kbd>1-4</kbd> ответ в тесте</div>
  </div>`;
}

// ---------- flashcards ----------
function newDeck(mode = 'all') {
  let qs = filtered();
  if (mode === 'new') qs = qs.filter(q => !store.status[q.id]);
  if (mode === 'again') qs = qs.filter(q => store.status[q.id] === 'again');
  if (mode === 'fav') qs = qs.filter(q => store.fav[q.id]);
  S.deck = { mode, items: shuffle(qs).map(q => q.id), i: 0, shown: false, res: { known: 0, again: 0 }, key: deckKey() };
}
const deckKey = () => [S.cat, [...S.levels].join(''), S.query].join('|');

function viewCards(v) {
  if (!S.deck || S.deck.key !== deckKey()) newDeck(S.deck?.mode || 'all');
  const d = S.deck;
  const modes = [['all', 'Все'], ['new', 'Новые'], ['again', 'На повторение'], ['fav', 'Избранное']];
  const modeBar = `<div class="row" style="margin-bottom:16px">${modes.map(([m, t]) =>
    `<button class="chip ${d.mode === m ? 'on' : ''}" style="${d.mode === m ? 'background:var(--accent)' : ''}" data-deck="${m}">${t}</button>`).join('')}
    <span style="flex:1"></span><button class="ghost" data-deck="${d.mode}">🔀 Перемешать</button></div>`;

  if (!d.items.length) {
    v.innerHTML = `<div class="wrap">${modeBar}<div class="card empty">Нет вопросов по выбранным фильтрам.<br><br>Попробуй выбрать другие уровни, категорию или режим.</div></div>`;
    return;
  }
  if (d.i >= d.items.length) {
    v.innerHTML = `<div class="wrap">${modeBar}<div class="card empty"><div class="score">${pct(d.res.known, d.res.known + d.res.again)}%</div>
      <h2>Колода пройдена! 🎉</h2><p>Знаю: <b style="color:var(--good)">${d.res.known}</b> · Повторить: <b style="color:var(--bad)">${d.res.again}</b></p>
      <div class="row" style="justify-content:center"><button class="btn" data-deck="${d.mode}">Пройти ещё раз</button>
      <button class="btn sec" data-deck="again">Повторить ошибки</button></div></div></div>`;
    return;
  }
  const q = S.byId[d.items[d.i]], c = catById(q.cat), st = store.status[q.id];
  v.innerHTML = `<div class="wrap">${modeBar}
    <div class="progress-top"><span>Карточка ${d.i + 1} из ${d.items.length}</span>
      <span>✅ ${d.res.known} · 🔁 ${d.res.again}</span></div>
    ${bar(pct(d.i, d.items.length))}
    <div class="card flash" style="margin-top:14px">
      <div class="row"><span class="badge">${c.icon} ${esc(c.name)}</span>${lvlBadge(q.l)}
        ${st ? `<span class="badge" style="color:var(--${st === 'known' ? 'good' : 'bad'})">${st === 'known' ? 'знаю' : 'повторить'}</span>` : ''}
        <span style="flex:1"></span><button class="star ${store.fav[q.id] ? 'on' : ''}" data-fav="${q.id}" title="В избранное (F)">⭐</button></div>
      <div class="q">${md(q.q)}</div>
      ${d.shown ? `<div class="answer">${md(q.a)}</div>` : ''}
      <div style="flex:1"></div>
      <div class="row">
        ${d.shown
          ? `<button class="btn bad" data-rate="again">🔁 Не знаю <kbd>1</kbd></button><button class="btn good" data-rate="known">✅ Знаю <kbd>2</kbd></button>`
          : `<button class="btn" data-act="show">Показать ответ <kbd>Пробел</kbd></button>`}
        <span style="flex:1"></span>
        <button class="ghost" data-act="prev" ${d.i ? '' : 'disabled'}>← Назад</button>
        <button class="ghost" data-act="skip">Пропустить →</button>
      </div>
    </div></div>`;
}
function rate(r) {
  const d = S.deck, id = d.items[d.i];
  store.status[id] = r; save(); d.res[r]++; d.i++; d.shown = false; render();
}

// ---------- quiz ----------
function startQuiz(n) {
  const pool = shuffle(filtered()).slice(0, n);
  if (!pool.length) { toast('Нет вопросов по выбранным фильтрам'); return; }
  const items = pool.map(q => {
    let others = S.all.filter(x => x.cat === q.cat && x.id !== q.id);
    if (others.length < 3) others = S.all.filter(x => x.id !== q.id);
    const near = shuffle(others.filter(x => Math.abs(x.l - q.l) <= 1));
    const pick = [...near, ...shuffle(others)].filter((x, i, a) => a.indexOf(x) === i).slice(0, 3);
    return { id: q.id, opts: shuffle([q.id, ...pick.map(x => x.id)]), chosen: null };
  });
  S.quiz = { items, i: 0, score: 0, done: false, n };
  render();
}
function viewQuiz(v) {
  const qz = S.quiz;
  if (!qz) {
    const n = filtered().length;
    v.innerHTML = `<div class="wrap"><h1>🎯 Тест</h1>
      <p class="sub">Выбери правильный ответ из четырёх вариантов. Вопросы берутся с учётом выбранной категории и уровней (сейчас доступно: <b>${n}</b>).</p>
      <div class="grid">${[10, 20, 30, 50].map(k => `<div class="card tile" data-quiz="${k}"><div class="big">📝</div><b>${k} вопросов</b>
        <small>≈ ${Math.ceil(k * 0.7)} мин</small></div>`).join('')}</div>
      ${store.quiz.length ? `<h2>Последние результаты</h2><div class="card">${quizTable(store.quiz.slice(-5).reverse())}</div>` : ''}</div>`;
    return;
  }
  if (qz.done) {
    const wrong = qz.items.filter(x => x.chosen !== x.id);
    v.innerHTML = `<div class="wrap"><div class="card empty"><div class="score">${qz.score} / ${qz.items.length}</div>
      <h2>${pct(qz.score, qz.items.length) >= 80 ? 'Отлично! 🏆' : pct(qz.score, qz.items.length) >= 50 ? 'Неплохо! 💪' : 'Есть над чем поработать 📖'}</h2>
      <div class="row" style="justify-content:center"><button class="btn" data-quiz="${qz.n}">Новый тест</button><button class="btn sec" data-act="quizmenu">Меню тестов</button></div></div>
      ${wrong.length ? `<h2>Ошибки (${wrong.length})</h2>` + wrong.map(x => {
        const q = S.byId[x.id];
        return `<div class="card" style="margin-bottom:10px">${lvlBadge(q.l)} <b>${md(q.q)}</b><div class="answer">${md(q.a)}</div></div>`;
      }).join('') : ''}</div>`;
    return;
  }
  const it = qz.items[qz.i], q = S.byId[it.id], c = catById(q.cat);
  v.innerHTML = `<div class="wrap">
    <div class="progress-top"><span>Вопрос ${qz.i + 1} из ${qz.items.length}</span><span>Счёт: ${qz.score}</span></div>
    ${bar(pct(qz.i, qz.items.length))}
    <div class="card flash" style="margin-top:14px">
      <div class="row"><span class="badge">${c.icon} ${esc(c.name)}</span>${lvlBadge(q.l)}</div>
      <div class="q">${md(q.q)}</div>
      <div class="opts">${it.opts.map((o, k) => {
        let cls = '';
        if (it.chosen) cls = o === it.id ? 'right' : (o === it.chosen ? 'wrong' : '');
        return `<button class="opt ${cls}" data-opt="${o}" ${it.chosen ? 'disabled' : ''}><span class="n">${k + 1}</span>${md(S.byId[o].a)}</button>`;
      }).join('')}</div>
      ${it.chosen ? `<div class="row"><span style="flex:1"></span><button class="btn" data-act="qnext">${qz.i + 1 < qz.items.length ? 'Дальше →' : 'Результат'} <kbd>Enter</kbd></button></div>` : ''}
    </div></div>`;
}
function answerQuiz(o) {
  const it = S.quiz.items[S.quiz.i];
  if (it.chosen) return;
  it.chosen = o;
  if (o === it.id) S.quiz.score++;
  else { store.status[it.id] = 'again'; save(); }
  render();
}
function nextQuiz() {
  const qz = S.quiz;
  if (qz.i + 1 < qz.items.length) { qz.i++; render(); return; }
  qz.done = true;
  store.quiz.push({ date: new Date().toISOString(), cat: S.cat, levels: [...S.levels], score: qz.score, total: qz.items.length });
  store.quiz = store.quiz.slice(-50); save(); render();
}
function quizTable(list) {
  return `<table><tr><th>Дата</th><th>Категория</th><th>Уровни</th><th>Результат</th></tr>${list.map(r =>
    `<tr><td>${new Date(r.date).toLocaleString('ru-RU')}</td><td>${r.cat === 'all' ? 'Все' : esc(catById(r.cat)?.name || r.cat)}</td>
    <td>${r.levels.map(l => LEVELS[l].name).join(', ')}</td><td><b>${r.score}/${r.total}</b> (${pct(r.score, r.total)}%)</td></tr>`).join('')}</table>`;
}

// ---------- list / favorites ----------
function qList(qs, empty) {
  if (!qs.length) return `<div class="card empty">${empty}</div>`;
  const hl = S.query.trim();
  return qs.map(q => {
    const c = catById(q.cat);
    return `<div class="qitem" data-id="${q.id}"><div class="qhead" data-toggle>
      <span class="dot ${store.status[q.id] || ''}"></span><span class="t">${md(q.q, hl)}</span>
      ${S.cat === 'all' ? `<span class="badge">${c.icon} ${esc(c.name)}</span>` : ''}${lvlBadge(q.l)}
      <button class="star ${store.fav[q.id] ? 'on' : ''}" data-fav="${q.id}">⭐</button></div>
      <div class="qbody">${md(q.a, hl)}<div class="row" style="margin-top:12px">
        <button class="ghost" data-mark="known">✅ Знаю</button><button class="ghost" data-mark="again">🔁 Повторить</button>
        <button class="ghost" data-mark="">Сбросить</button></div></div></div>`;
  }).join('');
}
function viewList(v) {
  const qs = filtered();
  v.innerHTML = `<div class="wrap"><div class="row" style="margin-bottom:14px"><h1 style="margin:0">📚 Вопросы</h1>
    <span class="badge">${qs.length}</span><span style="flex:1"></span>
    <button class="ghost" data-act="expand">Развернуть все</button><button class="ghost" data-act="collapse">Свернуть</button></div>
    ${qList(qs, 'Ничего не найдено. Измени поиск или фильтры.')}</div>`;
  if (S.query.trim()) v.querySelectorAll('.qitem').forEach(e => e.classList.add('open'));
}
function viewFav(v) {
  const qs = filtered().filter(q => store.fav[q.id]);
  v.innerHTML = `<div class="wrap"><div class="row" style="margin-bottom:14px"><h1 style="margin:0">⭐ Избранное</h1><span class="badge">${qs.length}</span>
    <span style="flex:1"></span>${qs.length ? '<button class="btn" data-act="favdeck">Учить карточками</button>' : ''}</div>
    ${qList(qs, 'Здесь пока пусто. Нажми ⭐ у вопроса, чтобы добавить его в избранное.')}</div>`;
}

// ---------- stats ----------
function viewStats(v) {
  const row = (name, qs) => {
    const k = known(qs), a = qs.filter(q => store.status[q.id] === 'again').length;
    return `<tr><td>${name}</td><td>${qs.length}</td><td style="color:var(--good)">${k}</td><td style="color:var(--bad)">${a}</td>
      <td style="width:30%">${bar(pct(k, qs.length))}</td><td>${pct(k, qs.length)}%</td></tr>`;
  };
  const head = '<tr><th>Название</th><th>Всего</th><th>Знаю</th><th>Повторить</th><th>Прогресс</th><th></th></tr>';
  v.innerHTML = `<div class="wrap"><h1>📊 Статистика</h1><p class="sub">Твой прогресс сохраняется автоматически на этом компьютере.</p>
    <h2>По уровням</h2><div class="card"><table>${head}${LEVELS.map((l, i) => row(`${l.name} <small style="color:var(--muted)">(${l.exp})</small>`, S.all.filter(q => q.l === i))).join('')}</table></div>
    <h2>По направлениям</h2><div class="card"><table>${head}${S.cats.map(c => row(`${c.icon} ${esc(c.name)}`, c.questions)).join('')}</table></div>
    <h2>История тестов</h2><div class="card">${store.quiz.length ? quizTable(store.quiz.slice().reverse()) : '<div class="empty" style="padding:20px">Ты ещё не проходил тесты</div>'}</div>
    <h2>Данные</h2><div class="row"><button class="btn sec" data-act="export">⬇️ Экспорт прогресса</button>
      <button class="btn bad" data-act="reset">Сбросить прогресс</button></div></div>`;
}

// ---------- events ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button, [data-start-level], [data-start-cat], [data-quiz], [data-toggle]');
  if (!t) return;
  const ds = t.dataset;
  if (ds.view) return go(ds.view);
  if (ds.cat) { S.cat = ds.cat; S.deck = null; if (S.view === 'home') S.view = 'cards'; return go(S.view); }
  if (ds.l !== undefined && t.classList.contains('chip')) {
    const l = +ds.l;
    if (S.levels.has(l) && S.levels.size === 1) return toast('Нужен хотя бы один уровень');
    S.levels.has(l) ? S.levels.delete(l) : S.levels.add(l); S.deck = null; return render();
  }
  if (ds.startLevel !== undefined) { S.levels = new Set([+ds.startLevel]); S.deck = null; return go('cards'); }
  if (ds.startCat) { S.cat = ds.startCat; S.deck = null; return go('cards'); }
  if (ds.deck) { newDeck(ds.deck); return render(); }
  if (ds.rate) return rate(ds.rate);
  if (ds.quiz) return startQuiz(+ds.quiz);
  if (ds.opt) return answerQuiz(ds.opt);
  if (ds.fav) {
    e.stopPropagation();
    store.fav[ds.fav] ? delete store.fav[ds.fav] : (store.fav[ds.fav] = true); save();
    t.classList.toggle('on'); toast(store.fav[ds.fav] ? 'Добавлено в избранное' : 'Убрано из избранного');
    if (S.view === 'favorites') render();
    return;
  }
  if (ds.mark !== undefined) {
    const id = t.closest('.qitem').dataset.id;
    ds.mark ? (store.status[id] = ds.mark) : delete store.status[id]; save();
    t.closest('.qitem').querySelector('.dot').className = 'dot ' + (ds.mark || '');
    renderCats(); toast('Сохранено'); return;
  }
  if (ds.toggle !== undefined) return t.closest('.qitem').classList.toggle('open');
  switch (ds.act) {
    case 'show': S.deck.shown = true; return render();
    case 'skip': S.deck.i++; S.deck.shown = false; return render();
    case 'prev': S.deck.i = Math.max(0, S.deck.i - 1); S.deck.shown = false; return render();
    case 'qnext': return nextQuiz();
    case 'quizmenu': S.quiz = null; return render();
    case 'expand': return document.querySelectorAll('.qitem').forEach(x => x.classList.add('open'));
    case 'collapse': return document.querySelectorAll('.qitem').forEach(x => x.classList.remove('open'));
    case 'favdeck': newDeck('fav'); return go('cards');
    case 'reset':
      if (confirm('Сбросить весь прогресс, избранное и историю тестов? Это нельзя отменить.')) {
        store.status = {}; store.fav = {}; store.quiz = []; save(); S.deck = null; render(); toast('Прогресс сброшен');
      }
      return;
    case 'export': {
      const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'interview-prep-progress.json'; a.click();
      return;
    }
  }
});

let searchTimer;
$('#search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    S.query = e.target.value; S.deck = null;
    if (S.query.trim() && !['list', 'favorites'].includes(S.view)) go('list'); else render();
  }, 200);
});
$('#themeBtn').addEventListener('click', () => setTheme(store.theme === 'dark' ? 'light' : 'dark'));

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#search').focus(); return; }
  if (e.target.tagName === 'INPUT') { if (e.key === 'Escape') e.target.blur(); return; }
  if (S.view === 'cards' && S.deck && S.deck.i < S.deck.items.length) {
    const d = S.deck;
    if (e.code === 'Space') { e.preventDefault(); if (!d.shown) { d.shown = true; render(); } return; }
    if (d.shown && e.key === '1') return rate('again');
    if (d.shown && e.key === '2') return rate('known');
    if (e.key === 'ArrowRight') { d.i++; d.shown = false; return render(); }
    if (e.key === 'ArrowLeft' && d.i) { d.i--; d.shown = false; return render(); }
    if (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'а') { $('[data-fav]')?.click(); return; }
  }
  if (S.view === 'quiz' && S.quiz && !S.quiz.done) {
    const it = S.quiz.items[S.quiz.i];
    if (!it.chosen && /^[1-4]$/.test(e.key)) return answerQuiz(it.opts[+e.key - 1]);
    if (it.chosen && (e.key === 'Enter' || e.code === 'Space')) { e.preventDefault(); return nextQuiz(); }
  }
});

// ---------- boot ----------
setTheme(store.theme || 'dark');
load().then(render).catch(err => {
  $('#view').innerHTML = `<div class="card empty">Не удалось загрузить вопросы: ${esc(err.message)}</div>`;
});
