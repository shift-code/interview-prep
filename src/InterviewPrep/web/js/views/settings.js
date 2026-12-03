import { state, save, exportJSON, importJSON, reset } from '../store.js';
import { bank } from '../data.js';
import { hasHost, call } from '../bridge.js';
import { refreshAiStatus, getAiStatus } from '../checker.js';
import { icon, esc, toast, plural } from '../ui.js';
import { applyTheme } from '../main.js';

const THEMES = [['system', 'Как в системе'], ['dark', 'Тёмная'], ['light', 'Светлая']];

export default function settings(root) {
  const render = () => {
    const s = state.settings;
    const ai = getAiStatus();
    const aiBlock = !hasHost
      ? '<p class="faint">Проверка через Claude доступна в приложении для Windows.</p>'
      : `<div class="radio-list">
          <label class="radio ${s.engine !== 'offline' ? 'on' : ''}"><input type="radio" name="engine" value="auto" ${s.engine !== 'offline' ? 'checked' : ''}>
            <div>Claude, если подключён<small>Глубокий разбор: что верно, чего не хватает, ошибки. Нужен API-ключ Anthropic, запросы оплачиваются по тарифам API.</small></div></label>
          <label class="radio ${s.engine === 'offline' ? 'on' : ''}"><input type="radio" name="engine" value="offline" ${s.engine === 'offline' ? 'checked' : ''}>
            <div>Только офлайн-анализ<small>Мгновенно и бесплатно, без интернета. Сравнивает ответ с ключевыми понятиями эталона.</small></div></label>
        </div>
        <div class="row" style="margin-top:14px">
          <input class="input" style="flex:1;min-width:240px" type="password" data-key placeholder="${ai.configured ? 'Ключ сохранён — введи новый, чтобы заменить' : 'sk-ant-…'}" autocomplete="off" spellcheck="false">
          <button class="btn" data-act="save-key">${icon('key', 14)}Сохранить</button>
          ${ai.configured && ai.source === 'settings' ? `<button class="btn ghost danger" data-act="remove-key">Удалить</button>` : ''}
        </div>
        <div class="status-line"><span class="dot ${ai.configured ? 'on' : ''}"></span>${ai.configured
          ? `Подключено · модель ${esc(ai.model)}${ai.source === 'env' ? ' · ключ из переменной ANTHROPIC_API_KEY' : ''}
             <button class="btn ghost sm" data-act="test">Проверить связь</button>`
          : 'Ключ не задан — используется офлайн-анализ'}</div>
        <p class="faint" style="margin-top:8px;font-size:12px">Ключ хранится только на этом компьютере в зашифрованном виде (Windows DPAPI) и не попадает в интерфейс.</p>`;

    root.innerHTML = `<div class="page page-narrow">
      <div class="page-head"><div><h1>Настройки</h1></div></div>
      <div class="panel">
        <div class="setting"><div><h4>Тема</h4><p>Оформление интерфейса.</p></div>
          <div><div class="seg">${THEMES.map(([v, t]) => `<button class="${s.theme === v ? 'on' : ''}" data-theme="${v}">${t}</button>`).join('')}</div></div></div>
        <div class="setting"><div><h4>Проверка ответов</h4><p>Как анализируются письменные ответы в тренировке.</p></div><div>${aiBlock}</div></div>
        <div class="setting"><div><h4>Данные</h4><p>Прогресс хранится локально. Можно перенести его на другой компьютер.</p></div>
          <div class="row"><button class="btn" data-act="export">${icon('download', 14)}Экспорт</button>
            <button class="btn" data-act="import">${icon('upload', 14)}Импорт</button>
            <span class="spacer"></span><button class="btn ghost danger" data-act="reset">Сбросить прогресс</button>
            <input type="file" accept="application/json" data-file hidden></div></div>
        <div class="setting"><div><h4>О приложении</h4><p>Interview Prep v2.0.0</p></div>
          <div class="muted">${plural(bank.questions.length, 'вопрос', 'вопроса', 'вопросов')}, ${plural(bank.categories.length, 'направление', 'направления', 'направлений')}.<br>
            Горячие клавиши: <kbd>Ctrl Enter</kbd> проверить ответ · <kbd>Enter</kbd> дальше · <kbd>Space</kbd> показать карточку · <kbd>1</kbd>–<kbd>3</kbd> оценка · <kbd>Ctrl K</kbd> поиск</div></div>
      </div></div>`;
  };

  root.onchange = async e => {
    if (e.target.name === 'engine') { state.settings.engine = e.target.value; save(); render(); }
    if (e.target.matches('[data-file]') && e.target.files[0]) {
      try { importJSON(await e.target.files[0].text()); toast('Прогресс импортирован'); render(); } catch (err) { toast(err.message, 'err'); }
    }
  };
  root.onclick = async e => {
    const t = e.target.closest('[data-theme],[data-act]');
    if (!t) return;
    if (t.dataset.theme) { state.settings.theme = t.dataset.theme; save(); applyTheme(); return render(); }
    const busy = label => { t.disabled = true; t.innerHTML = `<span class="spinner"></span>${label}`; };
    try {
      switch (t.dataset.act) {
        case 'save-key': {
          const key = root.querySelector('[data-key]').value.trim();
          if (!key) return toast('Введи ключ');
          busy('Проверка…');
          await call('ai.setKey', { key });
          await refreshAiStatus();
          toast('Ключ сохранён и проверен');
          return render();
        }
        case 'remove-key': await call('ai.setKey', { key: '' }); await refreshAiStatus(); toast('Ключ удалён'); return render();
        case 'test': busy('Проверка…'); await call('ai.test'); toast('Claude на связи'); return render();
        case 'export': {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([exportJSON()], { type: 'application/json' }));
          a.download = `interview-prep-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          return;
        }
        case 'import': return root.querySelector('[data-file]').click();
        case 'reset':
          if (confirm('Удалить весь прогресс, историю и избранное? Это действие нельзя отменить.')) { reset(); applyTheme(); toast('Прогресс сброшен'); render(); }
          return;
      }
    } catch (err) {
      toast(err.message, 'err');
      render();
    }
  };
  render();
  return () => { root.onclick = root.onchange = null; };
}
