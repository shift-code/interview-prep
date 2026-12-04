import { bank, LEVELS } from '../data.js';
import { state, status, toggleFavorite } from '../store.js';
import { icon, esc, md, catMark, levelTag } from '../ui.js';
import { t } from '../i18n.js';
import { normalize, stem } from '../text.js';
import { navigate } from '../main.js';

// Question library: ranked RU/EN search over questions and answers, persistent filters,
// lazily rendered answers, keyboard navigation (↑/↓, Home/End, Esc, Ctrl+K or / to search).

const PAGE = 50;
const PREFS_KEY = 'interviewprep.library.v1';
const ALL_LEVELS = LEVELS.map(l => l.id);
const STATUSES = ['all', 'new', 'learning', 'weak', 'mastered', 'fav'];

// Survives navigation within a session; cat/levels/status also survive restarts (see loadPrefs).
const filter = { query: '', cat: '', levels: new Set(ALL_LEVELS), status: 'all', limit: PAGE };
const opened = new Set();
let prefsLoaded = false;

function loadPrefs() {
  if (prefsLoaded) return;
  prefsLoaded = true;
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY));
    if (!p) return;
    if (bank.catById.has(p.cat)) filter.cat = p.cat;
    const lv = Array.isArray(p.levels) ? p.levels.filter(l => ALL_LEVELS.includes(l)) : [];
    if (lv.length) filter.levels = new Set(lv);
    if (STATUSES.includes(p.status)) filter.status = p.status;
  } catch { /* ignore corrupted prefs */ }
}
function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ cat: filter.cat, levels: [...filter.levels], status: filter.status })); } catch { /* storage unavailable */ }
}

// ---------- search ----------

const hayCache = new Map(); // id -> normalized { q, a }
function hay(q) {
  let h = hayCache.get(q.id);
  if (!h) hayCache.set(q.id, h = { q: normalize(q.q), a: normalize(q.a) });
  return h;
}

// i18n-ignore-start (search works on both Russian and English bank text: letter classes and stemming)
/** Light English stemmer for search: «threads» → «thread», «caching» → «cach». Never leaves fewer than 4 letters. */
function stemLatin(w) {
  for (const end of ['ing', 'ies', 'ed', 'es', 's']) {
    if (!w.endsWith(end) || w.length - end.length < 4) continue;
    if (end === 's' && w.endsWith('ss')) continue;
    return w.slice(0, -end.length);
  }
  return w;
}

/** Query → unique search terms. Long words are stemmed so «потоков» finds «поток», «threads» finds «thread». */
function parseTerms(query) {
  const words = normalize(query).split(/\s+/)
    .map(w => w.replace(/^[^a-zа-я0-9_.#+]+|[^a-zа-я0-9_#+]+$/g, ''))
    .filter(Boolean)
    .map(w => (/^[a-z]+$/.test(w) && w.length > 4 ? stemLatin(w) : /^[а-я]+$/.test(w) && w.length > 4 ? stem(w) : w));
  // drop terms contained in another term: «пот поток» → «поток»
  return [...new Set(words)].filter((w, _, all) => !all.some(o => o !== w && o.includes(w)));
}
// i18n-ignore-end

function search(terms) {
  const cats = filter.cat ? new Set([filter.cat]) : null;
  const all = [], some = [];
  for (const q of bank.questions) {
    if (cats && !cats.has(q.cat)) continue;
    if (!filter.levels.has(q.l)) continue;
    if (filter.status === 'fav' ? !state.favorites[q.id] : filter.status !== 'all' && status(q.id) !== filter.status) continue;
    if (!terms.length) { all.push({ q, score: 0 }); continue; }
    const h = hay(q);
    let score = 0, hits = 0, inQ = 0;
    for (const term of terms) {
      const iq = h.q.indexOf(term);
      if (iq >= 0) { hits++; inQ++; score += iq === 0 || !/[a-zа-я0-9]/.test(h.q[iq - 1]) ? 12 : 8; } // i18n-ignore
      else if (h.a.includes(term)) { hits++; score += 1; }
    }
    if (!hits) continue;
    const row = { q, score: score + hits * 100, inQ: inQ === hits };
    (hits === terms.length ? all : some).push(row);
  }
  // Every word must match; if nothing does, fall back to the best partial matches.
  const out = all.length || terms.length < 2 ? all : some;
  out.partial = out === some;
  if (terms.length) out.sort((a, b) => b.score - a.score); // stable: ties keep bank order
  return out;
}

// i18n-ignore-start
function termRegex(terms) {
  if (!terms.length) return null;
  const alt = terms
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/е/g, '[её]'))
    .sort((a, b) => b.length - a.length).join('|');
  // highlight the whole word the term starts, not just the stem: «поток» → «потоков», «thread» → «threads»
  return new RegExp(`(?:${alt})[a-zа-яё0-9_]*`, 'gi');
}
// i18n-ignore-end

/** Wraps matches in <mark>, touching only text nodes of already-escaped HTML. */
function highlight(html, re) {
  if (!re) return html;
  return html.replace(/(<[^>]+>|&[#\w]+;)|([^<&]+)/g, (m, tag, txt) => tag || txt.replace(re, '<mark>$&</mark>'));
}

function snippet(q, terms, re) {
  const a = hay(q).a;
  let at = -1;
  for (const term of terms) { const i = a.indexOf(term); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return '';
  const from = Math.max(0, at - 70);
  let text = q.a.slice(from, at + 130).replace(/```/g, ' ').replace(/`/g, '').replace(/\s+/g, ' ').trim();
  if (from > 0) text = '…' + text.replace(/^\S*\s/, '');
  if (at + 130 < q.a.length) text = text.replace(/\s\S*$/, '') + '…';
  return `<span class="lib-snippet">${highlight(esc(text), re)}</span>`;
}

// ---------- view ----------

export default function library(root, params) {
  loadPrefs();
  if (params.cat && bank.catById.has(params.cat)) { filter.cat = params.cat; filter.limit = PAGE; savePrefs(); }

  root.innerHTML = `<div class="page lib">
    <div class="page-head"><div><h1>${esc(t('library.title'))}</h1><p>${esc(t('library.subtitle'))}</p></div></div>
    <div class="filters" role="search">
      <label class="search lib-search">${icon('search')}
        <input class="input" type="search" data-f="query" placeholder="${esc(t('library.search.placeholder'))}" aria-label="${esc(t('library.search.label'))}"
          value="${esc(filter.query)}" autocomplete="off" spellcheck="false">
        <kbd class="lib-kbd" aria-hidden="true">Ctrl K</kbd></label>
      <select class="input" data-f="cat" aria-label="${esc(t('library.filter.category'))}"><option value="">${esc(t('library.filter.allCategories'))}</option>${bank.categories.map(c =>
        `<option value="${esc(c.id)}" ${filter.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select class="input" data-f="status" aria-label="${esc(t('library.filter.status'))}">${STATUSES.map(v => `<option value="${v}" ${filter.status === v ? 'selected' : ''}>${esc(t(`library.status.${v}`))}</option>`).join('')}</select>
    </div>
    <div class="row lib-bar">
      <div class="row" role="group" aria-label="${esc(t('library.filter.level'))}" data-levels></div>
      <button class="btn ghost sm" data-reset hidden>${icon('x', 13)}${esc(t('library.filter.reset'))}</button>
      <span class="spacer"></span><span class="faint num" data-total aria-live="polite"></span>
    </div>
    <div data-list></div>
  </div>`;

  const list = root.querySelector('[data-list]');
  const levelsEl = root.querySelector('[data-levels]');
  const totalEl = root.querySelector('[data-total]');
  const resetEl = root.querySelector('[data-reset]');
  const input = root.querySelector('[data-f=query]');
  let results = [], terms = [], re = null;

  const isFiltered = () => Boolean(filter.cat || filter.status !== 'all' || filter.levels.size !== ALL_LEVELS.length);

  const renderLevels = () => {
    levelsEl.innerHTML = LEVELS.map(l => {
      const on = filter.levels.has(l.id);
      return `<button class="chip ${on ? 'on' : ''}" data-level="${l.id}" aria-pressed="${on}" title="${esc(l.exp)}">${esc(l.name)}</button>`;
    }).join('');
    resetEl.hidden = !isFiltered();
  };

  const rowHtml = ({ q, inQ }) => {
    const c = bank.catById.get(q.cat);
    const st = status(q.id);
    const open = opened.has(q.id);
    const fav = Boolean(state.favorites[q.id]);
    const stateName = t(`library.state.${st}`);
    const uid = q.id.replace(/[^\w-]/g, '_');
    return `<div class="qrow ${open ? 'open' : ''}" data-id="${esc(q.id)}">
      <div class="qrow-head" data-head>
        <button class="lib-toggle" data-toggle aria-expanded="${open}" aria-controls="qa-${uid}" aria-labelledby="qt-${uid}">
          <span class="chev">${icon('chevron', 14)}</span></button>
        <span class="dot ${st}" title="${esc(stateName)}"></span>
        <span class="t" id="qt-${uid}"><span class="lib-sr">${esc(stateName)}. </span>${highlight(md(q.q), re)}${terms.length && !inQ && !open ? snippet(q, terms, re) : ''}</span>
        ${filter.cat ? '' : catMark(c, 's')}${levelTag(q.l)}
        <button class="fav ${fav ? 'on' : ''}" data-fav="${esc(q.id)}" aria-pressed="${fav}" aria-label="${esc(t('library.fav.add'))}" title="${esc(t(fav ? 'library.fav.remove' : 'library.fav.add'))}">${icon('star', 15)}</button>
      </div>
      <div class="qrow-body" id="qa-${uid}" role="region" aria-label="${esc(t('library.answer.region'))}">${open ? bodyHtml(q) : ''}</div>
    </div>`;
  };
  const bodyHtml = q => `${highlight(md(q.a), re)}
    <div class="row"><button class="btn sm" data-practice="${esc(q.id)}">${icon('practice', 13)}${esc(t('library.answer.practice'))}</button>
    <span class="faint lib-meta">${esc(bank.catById.get(q.cat)?.name || '')}</span></div>`;

  const emptyHtml = () => {
    if (filter.status === 'fav' && !Object.keys(state.favorites).some(id => bank.byId.has(id)))
      return `<div class="panel empty">${icon('star', 22)}<h3>${esc(t('library.empty.favTitle'))}</h3>${esc(t('library.empty.favText'))}</div>`;
    const why = esc(filter.query.trim() ? t('library.empty.noQuery', { query: filter.query.trim() }) : t('library.empty.noFilters'));
    return `<div class="panel empty">${icon('search', 22)}<h3>${why}</h3>
      <p>${esc(t(isFiltered() ? 'library.empty.hintFilters' : 'library.empty.hint'))}</p>
      <div class="row lib-empty-actions">${filter.query.trim() ? `<button class="btn" data-clear>${esc(t('library.empty.clearSearch'))}</button>` : ''}
      ${isFiltered() ? `<button class="btn" data-reset>${esc(t('library.filter.reset'))}</button>` : ''}</div></div>`;
  };

  const renderList = () => {
    const shown = results.slice(0, filter.limit);
    const rest = results.length - shown.length;
    list.innerHTML = !results.length ? emptyHtml()
      : `${results.partial ? `<p class="lib-partial">${icon('search', 14)}${esc(t('library.partial'))}</p>` : ''}
        <div class="panel lib-list">${shown.map(rowHtml).join('')}</div>${rest > 0
        ? `<div class="more"><button class="btn" data-more>${esc(t('library.more.show', { n: Math.min(PAGE, rest) }))}</button><span class="faint num">${esc(t('library.more.left', { n: rest }))}</span></div>` : ''}`;
  };

  const update = () => {
    terms = parseTerms(filter.query);
    re = termRegex(terms);
    results = search(terms);
    const total = bank.questions.length;
    totalEl.textContent = results.length === total ? t('library.total.all', { n: total }) : t('library.total.of', { n: results.length, total });
    renderLevels();
    renderList();
  };

  const applyFilters = () => {
    filter.query = input.value;
    filter.cat = root.querySelector('[data-f=cat]').value;
    filter.status = root.querySelector('[data-f=status]').value;
    filter.limit = PAGE;
    savePrefs();
    update();
  };

  const resetFilters = () => {
    filter.cat = ''; filter.status = 'all'; filter.levels = new Set(ALL_LEVELS); filter.limit = PAGE;
    root.querySelector('[data-f=cat]').value = '';
    root.querySelector('[data-f=status]').value = 'all';
    savePrefs();
    update();
  };

  const toggleRow = row => {
    const id = row.dataset.id;
    const open = !opened.has(id);
    open ? opened.add(id) : opened.delete(id);
    row.classList.toggle('open', open);
    row.querySelector('[data-toggle]').setAttribute('aria-expanded', open);
    const body = row.querySelector('.qrow-body');
    if (open && !body.firstChild) body.innerHTML = bodyHtml(bank.byId.get(id));
    row.querySelector('.lib-snippet')?.toggleAttribute('hidden', open);
  };

  let timer;
  root.oninput = e => {
    if (!e.target.dataset.f) return;
    clearTimeout(timer);
    if (e.target.dataset.f === 'query') timer = setTimeout(applyFilters, 160);
    else applyFilters();
  };

  root.onclick = e => {
    const el = e.target.closest('[data-fav],[data-practice],[data-more],[data-level],[data-toggle],[data-reset],[data-clear],[data-head]');
    if (!el) return;
    if (el.dataset.fav) {
      const on = toggleFavorite(el.dataset.fav);
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on);
      el.title = t(on ? 'library.fav.remove' : 'library.fav.add');
      return;
    }
    if (el.dataset.practice) return navigate('practice', { ids: el.dataset.practice });
    if (el.hasAttribute('data-more')) {
      const first = filter.limit;
      filter.limit += PAGE;
      renderList();
      list.querySelectorAll('[data-toggle]')[first]?.focus({ preventScroll: true });
      return;
    }
    if (el.hasAttribute('data-reset')) return resetFilters();
    if (el.hasAttribute('data-clear')) { input.value = ''; applyFilters(); input.focus(); return; }
    if (el.dataset.level !== undefined) {
      const l = Number(el.dataset.level);
      if (filter.levels.has(l) && filter.levels.size === 1) filter.levels = new Set(ALL_LEVELS); // last one: back to all
      else filter.levels.has(l) ? filter.levels.delete(l) : filter.levels.add(l);
      filter.limit = PAGE;
      savePrefs();
      return update();
    }
    // whole header row is clickable, but don't toggle when the user is selecting text
    if (el.hasAttribute('data-head') && getSelection()?.toString()) return;
    toggleRow(el.closest('.qrow'));
  };

  const toggles = () => [...list.querySelectorAll('[data-toggle]')];
  root.onkeydown = e => {
    if (e.target === input) {
      if (e.key === 'Escape') {
        if (input.value) { e.preventDefault(); input.value = ''; clearTimeout(timer); applyFilters(); } else input.blur();
      } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
        clearTimeout(timer);
        if (input.value !== filter.query) applyFilters();
        const first = toggles()[0];
        if (first) { e.preventDefault(); first.focus(); }
      }
      return;
    }
    if (!e.target.matches('[data-toggle]')) return;
    const all = toggles();
    const i = all.indexOf(e.target);
    let next = null;
    if (e.key === 'ArrowDown') next = all[i + 1] || root.querySelector('[data-more]');
    else if (e.key === 'ArrowUp') next = i > 0 ? all[i - 1] : input;
    else if (e.key === 'Home') next = all[0];
    else if (e.key === 'End') next = all[all.length - 1];
    else if (e.key === 'ArrowRight' && !opened.has(e.target.closest('.qrow').dataset.id)) { e.preventDefault(); return toggleRow(e.target.closest('.qrow')); }
    else if (e.key === 'ArrowLeft' && opened.has(e.target.closest('.qrow').dataset.id)) { e.preventDefault(); return toggleRow(e.target.closest('.qrow')); }
    if (next) { e.preventDefault(); next.focus(); next.scrollIntoView?.({ block: 'nearest' }); }
  };

  // Ctrl+K while already on this screen: main.js would only rewrite the hash (no re-render),
  // so handle it here first. «/» focuses search too, like in most search UIs.
  const onGlobalKey = e => {
    const ctrlK = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k' || (e.ctrlKey && e.code === 'KeyK');
    const slash = e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.target.closest?.('input,textarea,select,[contenteditable]');
    if (!ctrlK && !slash) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    input.focus();
    input.select();
  };
  window.addEventListener('keydown', onGlobalKey, true);

  update();
  if (params.focus) {
    input.focus();
    input.select();
    // drop ?focus=1 so a reload or Back doesn't steal focus again
    const clean = location.hash.replace(/([?&])focus=1&?/, '$1').replace(/[?&]$/, '');
    history.replaceState(null, '', clean || '#/library');
  }
  return () => {
    clearTimeout(timer);
    window.removeEventListener('keydown', onGlobalKey, true);
    root.oninput = root.onclick = root.onkeydown = null;
  };
}
