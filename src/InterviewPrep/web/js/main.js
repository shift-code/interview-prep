import { loadBank, bank } from './data.js';
import { state, onChange, isDue, streak } from './store.js';
import { icon, esc, plural } from './ui.js';
import { notify } from './bridge.js';
import { refreshAiStatus } from './checker.js';

import overview from './views/overview.js';
import practice from './views/practice.js';
import review from './views/review.js';
import library from './views/library.js';
import progress from './views/progress.js';
import settings from './views/settings.js';

const ROUTES = {
  overview: { view: overview, title: 'Обзор', icon: 'overview' },
  practice: { view: practice, title: 'Тренировка', icon: 'practice' },
  review: { view: review, title: 'Повторение', icon: 'review' },
  library: { view: library, title: 'Вопросы', icon: 'library' },
  progress: { view: progress, title: 'Прогресс', icon: 'progress' },
  settings: { view: settings, title: 'Настройки', icon: 'settings' },
};

const main = document.getElementById('main');
let cleanup = null;

export function navigate(route, params = {}) {
  const qs = new URLSearchParams(params).toString();
  location.hash = `#/${route}${qs ? `?${qs}` : ''}`;
}

function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  return { route: ROUTES[path] ? path : 'overview', params: Object.fromEntries(new URLSearchParams(qs || '')) };
}

function renderNav(active) {
  const due = bank.questions.filter(q => isDue(q.id)).length;
  document.getElementById('nav').innerHTML = Object.entries(ROUTES).map(([id, r]) => {
    const count = id === 'review' && due ? `<span class="count hot">${due}</span>`
      : id === 'library' ? `<span class="count">${bank.questions.length}</span>` : '';
    return `<a href="#/${id}" class="${id === active ? 'active' : ''}">${icon(r.icon)}<span>${r.title}</span>${count}</a>`;
  }).join('');
  const s = streak();
  document.getElementById('sideFoot').innerHTML =
    `<div class="streak">${icon('flame', 14)}${s ? `Серия: ${esc(plural(s, 'день', 'дня', 'дней'))}` : 'Начни серию сегодня'}</div><div>v2.0.0</div>`;
}

function route() {
  const { route: id, params } = parseHash();
  cleanup?.();
  renderNav(id);
  main.scrollTop = 0;
  document.title = `${ROUTES[id].title} — Interview Prep`;
  cleanup = ROUTES[id].view(main, params) || null;
}

export function applyTheme() {
  const pref = state.settings.theme;
  const dark = pref === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : pref === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  notify('theme', { dark });
}

async function boot() {
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  try {
    await loadBank();
  } catch (err) {
    main.innerHTML = `<div class="boot">Не удалось загрузить вопросы: ${esc(err.message)}</div>`;
    return;
  }
  refreshAiStatus();
  onChange(() => renderNav(parseHash().route));
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); navigate('library', { focus: 1 }); }
  });
  route();
}

boot();
