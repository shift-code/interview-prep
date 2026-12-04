import { state, save, exportJSON, importJSON, reset, MASTERED_BOX } from '../store.js';
import { bank, LEVELS } from '../data.js';
import { hasHost, call } from '../bridge.js';
import { refreshAiStatus, getAiStatus } from '../checker.js';
import { icon, esc, toast, plural } from '../ui.js';
import { applyTheme } from '../main.js';

const VERSION = '2.0.0';
const THEMES = [['system', 'Как в системе', 'overview'], ['dark', 'Тёмная', 'moon'], ['light', 'Светлая', 'sun']];
const MAX_IMPORT = 20 * 1024 * 1024;
const SHORTCUTS = [
  ['Ctrl K', 'поиск по вопросам'], ['/', 'поиск, когда открыт список вопросов'],
  ['Ctrl Enter', 'проверить письменный ответ'], ['Enter', 'следующий вопрос'],
  ['Space', 'показать ответ на карточке'], ['1 – 3', 'оценить карточку'], ['Ctrl Z', 'отменить оценку карточки'],
];

// Transient UI state of this screen (not persisted).
const ui = { checking: false, keyMsg: null, testMsg: null, confirmReset: false, confirmRemove: false, pendingImport: null };

const fmtTime = d => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Parses and sanity-checks a backup. Returns { data, summary } or throws with a user-facing message. */
function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Файл повреждён или это не JSON.'); }
  if (!isObj(data)) throw new Error('В файле нет данных Interview Prep.');
  if (data.version !== 2) {
    throw new Error(data.version == null ? 'Это не файл экспорта Interview Prep: нет поля version.'
      : `Версия файла ${String(data.version).slice(0, 20)} не поддерживается (ожидается 2).`);
  }
  for (const [k, check, name] of [['cards', isObj, 'объект'], ['favorites', isObj, 'объект'], ['activity', isObj, 'объект'], ['sessions', Array.isArray, 'массив'], ['settings', isObj, 'объект']]) {
    if (k in data && !check(data[k])) throw new Error(`Поле «${k}» повреждено: ожидается ${name}.`);
  }
  const cards = Object.entries(data.cards || {}).filter(([, c]) => isObj(c));
  const known = cards.filter(([id]) => bank.byId.has(id)).length;
  const clean = {
    version: 2,
    cards: Object.fromEntries(cards),
    favorites: data.favorites || {},
    sessions: (data.sessions || []).filter(isObj),
    activity: data.activity || {},
    settings: { ...state.settings, ...(data.settings || {}) },
  };
  return {
    data: clean,
    summary: { cards: cards.length, known, favs: Object.keys(clean.favorites).length, sessions: clean.sessions.length },
  };
}

function progressSummary() {
  const tried = Object.entries(state.cards).filter(([, c]) => c?.attempts);
  return {
    answers: tried.reduce((s, [, c]) => s + c.attempts, 0),
    tried: tried.length,
    mastered: tried.filter(([, c]) => c.box >= MASTERED_BOX).length,
    favs: Object.keys(state.favorites).length,
    sessions: state.sessions.length,
  };
}

const msg = (m, extra = '') => m ? `<div class="st-msg ${m.tone}" role="${m.tone === 'err' ? 'alert' : 'status'}">${icon(m.tone === 'err' ? 'x' : 'check', 14)}<span>${esc(m.text)}${extra}</span></div>` : '';

export default function settings(root) {
  let alive = true;

  const aiBlock = () => {
    const s = state.settings;
    const ai = getAiStatus();
    if (!hasHost) {
      return `<div class="st-note">${icon('key', 16)}<div><b>Недоступно в браузере</b>
        Проверка через Claude работает только в приложении для Windows: ключ хранится и используется нативной частью приложения.
        Здесь ответы проверяет офлайн-анализ.</div></div>`;
    }
    const auto = s.engine !== 'offline';
    const statusLine = ui.checking ? '<span class="spinner"></span>Проверяем подключение…'
      : ai.configured
        ? `<span class="dot on"></span><span>Ключ подключён · модель <b>${esc(ai.model || '—')}</b> · ${ai.source === 'env' ? 'из переменной окружения ANTHROPIC_API_KEY' : 'сохранён в приложении'}</span>`
        : '<span class="dot"></span><span>Ключ не задан</span>';
    const note = auto && !ai.configured && !ui.checking ? '<p class="st-warn">Пока ключа нет, ответы проверяет офлайн-анализ.</p>'
      : !auto && ai.configured ? '<p class="faint st-small">Ключ сохранён, но не используется: выбран офлайн-анализ.</p>' : '';
    return `<div class="radio-list" role="radiogroup" aria-label="Способ проверки">
        <label class="radio ${auto ? 'on' : ''}"><input type="radio" name="engine" value="auto" ${auto ? 'checked' : ''}>
          <div>Claude, если подключён<small>Глубокий разбор: что верно, чего не хватает, ошибки. Нужен API-ключ Anthropic, запросы оплачиваются по тарифам API. При сбое сети — автоматически офлайн-анализ.</small></div></label>
        <label class="radio ${!auto ? 'on' : ''}"><input type="radio" name="engine" value="offline" ${!auto ? 'checked' : ''}>
          <div>Только офлайн-анализ<small>Мгновенно и бесплатно, без интернета. Сравнивает ответ с ключевыми понятиями эталона.</small></div></label>
      </div>
      <div class="status-line st-status" aria-live="polite">${statusLine}
        ${ai.configured && !ui.checking ? `<span class="spacer"></span><button class="btn ghost sm" data-act="test">Проверить связь</button>` : ''}</div>
      ${msg(ui.testMsg)}${note}
      <form class="st-key" data-keyform autocomplete="off">
        <label class="st-label" for="st-key">${ai.configured ? 'Заменить ключ' : 'API-ключ Anthropic'}</label>
        <div class="row">
          <div class="st-key-field"><input class="input" id="st-key" type="password" data-key placeholder="sk-ant-…" autocomplete="off" spellcheck="false"
            aria-describedby="st-key-help" ${ui.keyMsg?.tone === 'err' ? 'aria-invalid="true"' : ''}>
            <button type="button" class="btn ghost icon sm" data-act="reveal-key" aria-label="Показать ключ" title="Показать ключ">${icon('eye', 14)}</button></div>
          <button class="btn" type="submit" data-act="save-key">${icon('key', 14)}Сохранить</button>
          ${ai.configured && ai.source === 'settings' ? (ui.confirmRemove
            ? `<span class="st-confirm-inline">Удалить ключ?<button type="button" class="btn sm danger" data-act="remove-key">Удалить</button><button type="button" class="btn ghost sm" data-act="cancel-remove" data-autofocus>Отмена</button></span>`
            : `<button type="button" class="btn ghost danger" data-act="ask-remove">Удалить ключ</button>`) : ''}
        </div>
        ${msg(ui.keyMsg)}
        <p class="faint st-small" id="st-key-help">Ключ проверяется перед сохранением и хранится только на этом компьютере в зашифрованном виде (Windows DPAPI). В интерфейс он не возвращается.
          Получить ключ: console.anthropic.com → API Keys.</p>
      </form>`;
  };

  const dataBlock = () => {
    const p = progressSummary();
    const imp = ui.pendingImport;
    let html = `<p class="faint st-small st-data-sum">${p.tried
      ? `Сейчас: ${plural(p.tried, 'изученный вопрос', 'изученных вопроса', 'изученных вопросов')}, ${plural(p.answers, 'ответ', 'ответа', 'ответов')}, освоено ${p.mastered}, в избранном ${p.favs}.`
      : p.favs ? `Сейчас: в избранном ${p.favs}, ответов ещё не было.` : 'Прогресса пока нет.'}</p>
      <div class="row"><button class="btn" data-act="export">${icon('download', 14)}Экспорт в файл</button>
        <button class="btn" data-act="import">${icon('upload', 14)}Импорт из файла</button>
        <span class="spacer"></span><button class="btn ghost danger" data-act="ask-reset" ${ui.confirmReset ? 'hidden' : ''}>Сбросить прогресс…</button>
        <input type="file" accept=".json,application/json" data-file hidden></div>`;
    if (imp) {
      const s = imp.summary;
      html += `<div class="st-confirm" role="alertdialog" aria-labelledby="st-imp-h">
        <b id="st-imp-h">Импортировать «${esc(imp.name)}»?</b>
        <p>В файле: ${plural(s.cards, 'карточка', 'карточки', 'карточек')}${s.cards !== s.known ? ` (из них в текущей базе ${s.known})` : ''},
          ${s.favs} в избранном, ${plural(s.sessions, 'сессия', 'сессии', 'сессий')}. Текущий прогресс будет <b>заменён</b>.</p>
        <div class="row"><button class="btn primary" data-act="do-import" data-autofocus>Заменить прогресс</button>
          <button class="btn ghost" data-act="cancel-import">Отмена</button></div></div>`;
    }
    if (ui.confirmReset) {
      html += `<div class="st-confirm danger" role="alertdialog" aria-labelledby="st-reset-h">
        <b id="st-reset-h">Удалить весь прогресс?</b>
        <p>${p.tried || p.favs ? `Будут удалены ответы по ${plural(p.tried, 'вопросу', 'вопросам', 'вопросам')}, история ${plural(p.sessions, 'сессии', 'сессий', 'сессий')}, серия и ${p.favs} в избранном.` : 'Будут удалены история и избранное.'}
          Настройки сохранятся. Отменить это нельзя — сначала можно сделать экспорт.</p>
        <div class="row"><button class="btn danger-solid" data-act="do-reset">Удалить прогресс</button>
          <button class="btn" data-act="export">${icon('download', 14)}Сначала экспорт</button>
          <button class="btn ghost" data-act="cancel-reset" data-autofocus>Отмена</button></div></div>`;
    }
    return html;
  };

  const aboutBlock = () => {
    const perLevel = LEVELS.map(l => `${l.name} ${bank.questions.filter(q => q.l === l.id).length}`).join(' · ');
    return `<dl class="st-about">
        <dt>Версия</dt><dd>Interview Prep ${VERSION}${hasHost ? '' : ' · браузерный режим разработки'}</dd>
        <dt>База</dt><dd>${plural(bank.questions.length, 'вопрос', 'вопроса', 'вопросов')} в ${plural(bank.categories.length, 'направлении', 'направлениях', 'направлениях')}<br><span class="faint">${perLevel}</span></dd>
        <dt>Данные</dt><dd>${hasHost ? 'Локально, в профиле WebView2: <code>%LOCALAPPDATA%\\InterviewPrep</code>' : 'В localStorage этого браузера'}</dd>
      </dl>
      <div class="st-label">Горячие клавиши</div>
      <dl class="st-keys">${SHORTCUTS.map(([k, d]) => `<dt>${k.split(' ').map(x => (x === '–' ? '–' : `<kbd>${esc(x)}</kbd>`)).join(' ')}</dt><dd>${d}</dd>`).join('')}</dl>`;
  };

  const render = (autofocus = false) => {
    if (!alive) return;
    const s = state.settings;
    const focusSel = document.activeElement?.closest?.('[data-act],[data-theme]') && root.contains(document.activeElement)
      ? (document.activeElement.dataset.act ? `[data-act="${document.activeElement.dataset.act}"]` : `[data-theme="${document.activeElement.dataset.theme}"]`) : null;
    root.innerHTML = `<div class="page page-narrow st">
      <div class="page-head"><div><h1>Настройки</h1><p>Оформление, проверка ответов и ваши данные.</p></div></div>
      <div class="panel">
        <section class="setting"><div><h4>Тема</h4><p>Оформление интерфейса. «Как в системе» следует теме Windows.</p></div>
          <div><div class="seg" role="group" aria-label="Тема">${THEMES.map(([v, t, ic]) =>
            `<button class="${s.theme === v ? 'on' : ''}" data-theme="${v}" aria-pressed="${s.theme === v}">${icon(ic, 13)}${t}</button>`).join('')}</div></div></section>
        <section class="setting"><div><h4>Проверка ответов</h4><p>Как анализируются письменные ответы в тренировке.</p></div><div>${aiBlock()}</div></section>
        <section class="setting"><div><h4>Данные</h4><p>Прогресс хранится локально. Экспорт позволяет сделать резервную копию или перенести его на другой компьютер.</p></div>
          <div>${dataBlock()}</div></section>
        <section class="setting"><div><h4>О приложении</h4><p>Тренажёр вопросов для собеседований.</p></div><div>${aboutBlock()}</div></section>
      </div></div>`;
    const target = (autofocus && root.querySelector('[data-autofocus]')) || (focusSel && root.querySelector(focusSel));
    target?.focus({ preventScroll: true });
  };

  const refresh = async () => {
    if (!hasHost) return;
    ui.checking = true; render();
    await refreshAiStatus();
    ui.checking = false; render();
  };

  const busy = (el, label) => { el.disabled = true; el.innerHTML = `<span class="spinner"></span>${label}`; };

  const saveKey = async btn => {
    const input = root.querySelector('[data-key]');
    const key = input.value.trim();
    ui.testMsg = null;
    if (!key) { ui.keyMsg = { tone: 'err', text: 'Вставь ключ в поле выше.' }; render(); return root.querySelector('[data-key]')?.focus(); }
    if (/\s/.test(key)) { ui.keyMsg = { tone: 'err', text: 'В ключе не должно быть пробелов и переносов строк.' }; render(); return; }
    if (!key.startsWith('sk-ant-')) { ui.keyMsg = { tone: 'err', text: 'Похоже, это не ключ Anthropic: он начинается с «sk-ant-».' }; render(); return; }
    ui.keyMsg = null;
    root.querySelectorAll('.st-msg').forEach(m => m.remove());
    busy(btn, 'Проверяем ключ…');
    input.disabled = true;
    try {
      await call('ai.setKey', { key }, 30_000);
      await refreshAiStatus();
      ui.keyMsg = { tone: 'ok', text: 'Ключ проверен и сохранён.' };
      if (state.settings.engine === 'offline') { state.settings.engine = 'auto'; save(); ui.keyMsg.text += ' Проверка через Claude включена.'; }
    } catch (err) {
      ui.keyMsg = { tone: 'err', text: `Ключ не сохранён: ${err.message}` };
    }
    render();
  };

  root.onsubmit = e => {
    if (!e.target.matches('[data-keyform]')) return;
    e.preventDefault();
    saveKey(root.querySelector('[data-act="save-key"]'));
  };

  root.onchange = async e => {
    if (e.target.name === 'engine') { state.settings.engine = e.target.value; save(); ui.testMsg = null; render(); root.querySelector(`input[name=engine][value="${e.target.value}"]`)?.focus(); return; }
    if (!e.target.matches('[data-file]')) return;
    const file = e.target.files[0];
    e.target.value = ''; // allow picking the same file again
    if (!file) return;
    ui.confirmReset = false;
    try {
      if (file.size > MAX_IMPORT) throw new Error('Файл слишком большой для экспорта Interview Prep.');
      const { data, summary } = parseBackup(await file.text());
      ui.pendingImport = { name: file.name, data, summary };
    } catch (err) {
      ui.pendingImport = null;
      toast(`Импорт не выполнен: ${err.message}`, 'err');
    }
    render(true);
  };

  root.onclick = async e => {
    const t = e.target.closest('[data-theme],[data-act]');
    if (!t || t.disabled) return;
    if (t.dataset.theme) { state.settings.theme = t.dataset.theme; save(); applyTheme(); return render(); }
    switch (t.dataset.act) {
      case 'save-key': return; // handled by form submit
      case 'reveal-key': {
        const input = root.querySelector('[data-key]');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        t.setAttribute('aria-label', show ? 'Скрыть ключ' : 'Показать ключ');
        t.title = t.getAttribute('aria-label');
        return input.focus();
      }
      case 'ask-remove': ui.confirmRemove = true; return render(true);
      case 'cancel-remove': ui.confirmRemove = false; return render();
      case 'remove-key':
        ui.testMsg = null;
        busy(t, 'Удаляем…');
        try {
          await call('ai.setKey', { key: '' }, 10_000);
          await refreshAiStatus();
          ui.keyMsg = { tone: 'ok', text: getAiStatus().configured ? 'Сохранённый ключ удалён. Используется ключ из переменной окружения.' : 'Ключ удалён. Ответы проверяет офлайн-анализ.' };
        } catch (err) { ui.keyMsg = { tone: 'err', text: `Не удалось удалить ключ: ${err.message}` }; }
        ui.confirmRemove = false;
        return render();
      case 'test':
        busy(t, 'Проверяем…');
        try {
          await call('ai.test', {}, 30_000);
          ui.testMsg = { tone: 'ok', text: `Claude на связи · ${fmtTime(new Date())}` };
        } catch (err) { ui.testMsg = { tone: 'err', text: `Нет связи с Claude: ${err.message}` }; }
        return render();
      case 'export': {
        const url = URL.createObjectURL(new Blob([exportJSON()], { type: 'application/json' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: `interview-prep-${new Date().toLocaleDateString('sv-SE')}.json` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        toast('Файл экспорта сохранён в «Загрузки»');
        return;
      }
      case 'import': ui.confirmReset = false; return root.querySelector('[data-file]').click();
      case 'cancel-import': ui.pendingImport = null; return render();
      case 'do-import':
        try {
          importJSON(JSON.stringify(ui.pendingImport.data));
          applyTheme();
          toast(`Прогресс импортирован: ${plural(ui.pendingImport.summary.cards, 'карточка', 'карточки', 'карточек')}`);
        } catch (err) { toast(`Импорт не выполнен: ${err.message}`, 'err'); }
        ui.pendingImport = null;
        return render();
      case 'ask-reset': ui.confirmReset = true; ui.pendingImport = null; return render(true);
      case 'cancel-reset': ui.confirmReset = false; return render();
      case 'do-reset': {
        const keep = { ...state.settings };
        reset();
        state.settings = keep; // «сбросить прогресс» не трогает тему и способ проверки
        save();
        ui.confirmReset = false;
        toast('Прогресс сброшен');
        return render();
      }
    }
  };

  render();
  refresh();
  return () => {
    alive = false;
    Object.assign(ui, { checking: false, keyMsg: null, testMsg: null, confirmReset: false, confirmRemove: false, pendingImport: null });
    root.onclick = root.onchange = root.onsubmit = null;
  };
}
