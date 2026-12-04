import { loadBank, bank } from './data.js';
import { state, save, onChange, isDue, streak, today } from './store.js';
import { icon, esc } from './ui.js';
import { notify } from './bridge.js';
import { refreshAiStatus } from './checker.js';
import { initI18n, resolveContentLang, t } from './i18n.js';
import { VERSION } from './version.js';

import overview from './views/overview.js';
import practice from './views/practice.js';
import review from './views/review.js';
import library from './views/library.js';
import progress from './views/progress.js';
import settings from './views/settings.js';

// `title` / group labels are locale keys: they are resolved while rendering, never at module load.
const ROUTES = {
  overview: { view: overview, title: 'common.nav.overview', icon: 'overview', group: 'learn' },
  practice: { view: practice, title: 'common.nav.practice', icon: 'practice', group: 'learn' },
  review: { view: review, title: 'common.nav.review', icon: 'review', group: 'learn' },
  library: { view: library, title: 'common.nav.library', icon: 'library', group: 'base' },
  progress: { view: progress, title: 'common.nav.progress', icon: 'progress', group: 'base' },
  settings: { view: settings, title: 'common.nav.settings', icon: 'settings', group: 'foot' },
};
const GROUPS = [['learn', 'common.nav.groupLearn'], ['base', 'common.nav.groupBase']];

const main = document.getElementById('main');
let cleanup = null;
let enterTimer = 0;

export function navigate(route, params = {}) {
  const qs = new URLSearchParams(params).toString();
  location.hash = `#/${route}${qs ? `?${qs}` : ''}`;
}

function parseHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  return { route: ROUTES[path] ? path : 'overview', params: Object.fromEntries(new URLSearchParams(qs || '')) };
}

function navLink(id, r, active, extra = '') {
  const on = id === active;
  const title = esc(t(r.title));
  return `<a href="#/${id}" class="${on ? 'active' : ''}" data-label="${title}" ${on ? 'aria-current="page"' : ''}>${icon(r.icon)}<span>${title}</span>${extra}</a>`;
}

/** Fills the static texts of index.html: [data-i18n] → text, [data-i18n-aria-label] → aria-label. */
function applyStaticI18n() {
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-aria-label]')) el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
}

function lastWeek() {
  const days = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(state.activity[today(d)] > 0); }
  return days;
}

function renderNav(active) {
  const due = bank.questions.filter(q => isDue(q.id)).length;
  const routes = Object.entries(ROUTES);
  document.getElementById('nav').innerHTML = GROUPS.map(([g, label]) =>
    `<div class="nav-label">${esc(t(label))}</div>` + routes.filter(([, r]) => r.group === g).map(([id, r]) => {
      const count = id === 'review' && due ? `<span class="count hot" title="${esc(t('common.nav.dueTitle'))}">${due}</span>`
        : id === 'library' ? `<span class="count">${bank.questions.length}</span>` : '';
      return navLink(id, r, active, count);
    }).join('')).join('');

  const s = streak();
  const dark = document.documentElement.dataset.theme !== 'light';
  document.getElementById('sideFoot').innerHTML = `
    <div class="side-card">
      <div class="streak">${icon('flame', 14)}${esc(s ? t('common.side.streak', { n: s }) : t('common.side.streakStart'))}</div>
      <div class="streak-dots" title="${esc(t('common.side.activity'))}">${lastWeek().map(on => `<i class="${on ? 'on' : ''}"></i>`).join('')}</div>
    </div>
    ${navLink('settings', ROUTES.settings, active, `<span class="version">v${VERSION}</span>`)}
    <button class="side-btn" data-theme-toggle data-label="${esc(t(dark ? 'common.side.themeLight' : 'common.side.themeDark'))}" aria-label="${esc(t(dark ? 'common.side.themeToLight' : 'common.side.themeToDark'))}">
      ${icon(dark ? 'sun' : 'moon')}<span class="label">${esc(t(dark ? 'common.side.themeLight' : 'common.side.themeDark'))}</span></button>`;
}

function route() {
  const { route: id, params } = parseHash();
  cleanup?.();
  renderNav(id);
  main.scrollTop = 0;
  if (document.activeElement?.closest?.('.side')) document.activeElement.blur();
  document.title = t('common.app.title', { page: t(ROUTES[id].title) });
  cleanup = ROUTES[id].view(main, params) || null;
  main.classList.remove('route-enter');
  void main.offsetWidth; // restart the entrance animation
  main.classList.add('route-enter');
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => main.classList.remove('route-enter'), 300);
}

export function applyTheme() {
  const pref = state.settings.theme;
  const dark = pref === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : pref === 'dark';
  const root = document.documentElement;
  const next = dark ? 'dark' : 'light';
  if (root.dataset.theme !== next) {
    // Switch all colours in one frame instead of animating every transition.
    root.classList.add('theme-switching');
    root.dataset.theme = next;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
    if (bank.questions.length) renderNav(parseHash().route);
  }
  notify('theme', { dark });
}

function toggleTheme() {
  state.settings.theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme();
  save();
  if (parseHash().route === 'settings') route();
}

async function boot() {
  applyTheme();
  await initI18n(state.settings.lang);
  applyStaticI18n();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  try {
    await loadBank(resolveContentLang(state.settings.contentLang));
  } catch (err) {
    main.innerHTML = `<div class="boot">${esc(t('common.app.loadFailed', { message: err.message }))}</div>`;
    return;
  }
  refreshAiStatus();
  onChange(() => renderNav(parseHash().route));
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); navigate('library', { focus: 1 }); }
  });
  document.getElementById('sideFoot').addEventListener('click', e => {
    if (e.target.closest('[data-theme-toggle]')) toggleTheme();
  });
  route();
}

boot();
