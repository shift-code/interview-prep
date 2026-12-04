import { state, save, exportJSON, importJSON, reset, MASTERED_BOX } from '../store.js';
import { bank, LEVELS } from '../data.js';
import { hasHost, platform, call, describeError } from '../bridge.js';
import { refreshAiStatus, getAiStatus } from '../checker.js';
import { icon, esc, toast } from '../ui.js';
import { applyTheme } from '../main.js';
import { t, th, fmtDate, LOCALES, CONTENT_LANGS } from '../i18n.js';
import { VERSION } from '../version.js';

const THEMES = [['system', 'overview'], ['dark', 'moon'], ['light', 'sun']];
const MAX_IMPORT = 20 * 1024 * 1024;
// key caps are not translated; descriptions are settings.shortcuts.<id>
const SHORTCUTS = [
  ['Ctrl K', 'search'], ['/', 'searchList'], ['Ctrl Enter', 'check'], ['Enter', 'next'],
  ['Space', 'show'], ['1 – 3', 'grade'], ['Ctrl Z', 'undo'],
];

// Transient UI state of this screen (not persisted).
const ui = { checking: false, keyMsg: null, testMsg: null, confirmReset: false, confirmRemove: false, pendingImport: null };

const fmtTime = d => fmtDate(d, { hour: '2-digit', minute: '2-digit' });
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Parses and sanity-checks a backup. Returns { data, summary } or throws with a user-facing message. */
function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(t('settings.import.errCorrupt')); }
  if (!isObj(data)) throw new Error(t('settings.import.errNoData'));
  if (data.version !== 2) {
    throw new Error(data.version == null ? t('settings.import.errNoVersion')
      : t('settings.import.errVersion', { version: String(data.version).slice(0, 20) }));
  }
  for (const [k, check, err] of [['cards', isObj, 'errFieldObject'], ['favorites', isObj, 'errFieldObject'], ['activity', isObj, 'errFieldObject'], ['sessions', Array.isArray, 'errFieldArray'], ['settings', isObj, 'errFieldObject']]) {
    if (k in data && !check(data[k])) throw new Error(t(`settings.import.${err}`, { field: k }));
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

const msg = m => m ? `<div class="st-msg ${m.tone}" role="${m.tone === 'err' ? 'alert' : 'status'}">${icon(m.tone === 'err' ? 'x' : 'check', 14)}<span>${esc(m.text)}</span></div>` : '';

export default function settings(root) {
  let alive = true;

  const aiBlock = () => {
    const s = state.settings;
    const ai = getAiStatus();
    if (!hasHost) {
      return `<div class="st-note">${icon('key', 16)}<div><b>${esc(t('settings.ai.browserTitle'))}</b>
        ${esc(t('settings.ai.browserText'))}</div></div>`;
    }
    const auto = s.engine !== 'offline';
    const statusLine = ui.checking ? `<span class="spinner"></span>${esc(t('settings.ai.checking'))}`
      : ai.configured
        ? `<span class="dot on"></span><span>${th(ai.source === 'env' ? 'settings.ai.connectedEnv' : 'settings.ai.connectedSaved', { model: ai.model || '—' })}</span>`
        : `<span class="dot"></span><span>${esc(t('settings.ai.notSet'))}</span>`;
    const note = auto && !ai.configured && !ui.checking ? `<p class="st-warn">${esc(t('settings.ai.noKeyNote'))}</p>`
      : !auto && ai.configured ? `<p class="faint st-small">${esc(t('settings.ai.offlineNote'))}</p>` : '';
    const help = t(ai.storage === 'dpapi' ? 'settings.key.helpDpapi' : ai.storage === 'file' ? 'settings.key.helpFile' : 'settings.key.helpGeneric');
    return `<div class="radio-list" role="radiogroup" aria-label="${esc(t('settings.engine.label'))}">
        <label class="radio ${auto ? 'on' : ''}"><input type="radio" name="engine" value="auto" ${auto ? 'checked' : ''}>
          <div>${esc(t('settings.engine.autoTitle'))}<small>${esc(t('settings.engine.autoDesc'))}</small></div></label>
        <label class="radio ${!auto ? 'on' : ''}"><input type="radio" name="engine" value="offline" ${!auto ? 'checked' : ''}>
          <div>${esc(t('settings.engine.offlineTitle'))}<small>${esc(t('settings.engine.offlineDesc'))}</small></div></label>
      </div>
      <div class="status-line st-status" aria-live="polite">${statusLine}
        ${ai.configured && !ui.checking ? `<span class="spacer"></span><button class="btn ghost sm" data-act="test">${esc(t('settings.ai.test'))}</button>` : ''}</div>
      ${msg(ui.testMsg)}${note}
      <form class="st-key" data-keyform autocomplete="off">
        <label class="st-label" for="st-key">${esc(t(ai.configured ? 'settings.key.labelReplace' : 'settings.key.label'))}</label>
        <div class="row">
          <div class="st-key-field"><input class="input" id="st-key" type="password" data-key placeholder="${esc(t('settings.key.placeholder'))}" autocomplete="off" spellcheck="false"
            aria-describedby="st-key-help" ${ui.keyMsg?.tone === 'err' ? 'aria-invalid="true"' : ''}>
            <button type="button" class="btn ghost icon sm" data-act="reveal-key" aria-label="${esc(t('settings.key.show'))}" title="${esc(t('settings.key.show'))}">${icon('eye', 14)}</button></div>
          <button class="btn" type="submit" data-act="save-key">${icon('key', 14)}${esc(t('settings.key.save'))}</button>
          ${ai.configured && ai.source === 'settings' ? (ui.confirmRemove
            ? `<span class="st-confirm-inline">${esc(t('settings.key.removeAsk'))}<button type="button" class="btn sm danger" data-act="remove-key">${esc(t('settings.key.removeConfirm'))}</button><button type="button" class="btn ghost sm" data-act="cancel-remove" data-autofocus>${esc(t('settings.key.cancel'))}</button></span>`
            : `<button type="button" class="btn ghost danger" data-act="ask-remove">${esc(t('settings.key.remove'))}</button>`) : ''}
        </div>
        ${msg(ui.keyMsg)}
        <p class="faint st-small" id="st-key-help">${esc(help)}</p>
      </form>`;
  };

  const langBlock = () => {
    const s = state.settings;
    const opt = (value, label, current) => `<option value="${esc(value)}" ${current === value ? 'selected' : ''}>${esc(label)}</option>`;
    return `<div class="st-lang">
        <div class="st-lang-field"><label class="st-label" for="st-lang-ui">${esc(t('settings.lang.uiLabel'))}</label>
          <select class="input" id="st-lang-ui" data-lang="lang">${opt('auto', t('settings.lang.uiAuto'), s.lang)}${LOCALES.map(l => opt(l.id, l.label, s.lang)).join('')}</select></div>
        <div class="st-lang-field"><label class="st-label" for="st-lang-content">${esc(t('settings.lang.contentLabel'))}</label>
          <select class="input" id="st-lang-content" data-lang="contentLang">${opt('auto', t('settings.lang.contentAuto'), s.contentLang)}${CONTENT_LANGS.map(l => opt(l.id, l.label, s.contentLang)).join('')}</select></div>
        <p class="faint st-small st-lang-hint">${esc(t('settings.lang.hint', { auto: t('settings.lang.contentAuto') }))}</p>
      </div>`;
  };

  const dataBlock = () => {
    const p = progressSummary();
    const imp = ui.pendingImport;
    let html = `<p class="faint st-small st-data-sum">${esc(p.tried
      ? t('settings.data.sumFull', { tried: t('settings.data.tried', { n: p.tried }), answers: t('settings.data.answers', { n: p.answers }), mastered: p.mastered, favs: p.favs })
      : p.favs ? t('settings.data.sumFavs', { favs: p.favs }) : t('settings.data.sumNone'))}</p>
      <div class="row"><button class="btn" data-act="export">${icon('download', 14)}${esc(t('settings.data.export'))}</button>
        <button class="btn" data-act="import">${icon('upload', 14)}${esc(t('settings.data.import'))}</button>
        <span class="spacer"></span><button class="btn ghost danger" data-act="ask-reset" ${ui.confirmReset ? 'hidden' : ''}>${esc(t('settings.data.reset'))}</button>
        <input type="file" accept=".json,application/json" data-file hidden></div>`;
    if (imp) {
      const s = imp.summary;
      const params = { cards: t('settings.data.cards', { n: s.cards }), known: s.known, favs: s.favs, sessions: t('settings.data.sessions', { n: s.sessions }) };
      html += `<div class="st-confirm" role="alertdialog" aria-labelledby="st-imp-h">
        <b id="st-imp-h">${esc(t('settings.import.title', { name: imp.name }))}</b>
        <p>${th(s.cards !== s.known ? 'settings.import.bodyPartial' : 'settings.import.body', params)}</p>
        <div class="row"><button class="btn primary" data-act="do-import" data-autofocus>${esc(t('settings.import.confirm'))}</button>
          <button class="btn ghost" data-act="cancel-import">${esc(t('settings.import.cancel'))}</button></div></div>`;
    }
    if (ui.confirmReset) {
      html += `<div class="st-confirm danger" role="alertdialog" aria-labelledby="st-reset-h">
        <b id="st-reset-h">${esc(t('settings.reset.title'))}</b>
        <p>${esc(p.tried || p.favs
          ? t('settings.reset.body', { questions: t('settings.reset.questions', { n: p.tried }), sessions: t('settings.reset.sessions', { n: p.sessions }), favs: p.favs })
          : t('settings.reset.bodyEmpty'))}</p>
        <div class="row"><button class="btn danger-solid" data-act="do-reset">${esc(t('settings.reset.confirm'))}</button>
          <button class="btn" data-act="export">${icon('download', 14)}${esc(t('settings.reset.exportFirst'))}</button>
          <button class="btn ghost" data-act="cancel-reset" data-autofocus>${esc(t('settings.reset.cancel'))}</button></div></div>`;
    }
    return html;
  };

  const dataLocation = () => {
    const ai = getAiStatus();
    if (!hasHost) return t('settings.about.dataBrowser');
    if (ai.dataDir) return th('settings.about.dataDir', { dir: ai.dataDir });
    return th(platform === 'photino' ? 'settings.about.dataPhotino' : 'settings.about.dataWebview2');
  };

  const aboutBlock = () => {
    const perLevel = LEVELS.map(l => `${l.name} ${bank.questions.filter(q => q.l === l.id).length}`).join(' · ');
    return `<dl class="st-about">
        <dt>${esc(t('settings.about.version'))}</dt><dd>${esc(t(hasHost ? 'settings.about.versionValue' : 'settings.about.versionDev', { version: VERSION }))}</dd>
        <dt>${esc(t('settings.about.base'))}</dt><dd>${esc(t('settings.about.baseValue', { questions: t('settings.about.questions', { n: bank.questions.length }), categories: t('settings.about.categories', { n: bank.categories.length }) }))}<br><span class="faint">${esc(perLevel)}</span></dd>
        <dt>${esc(t('settings.about.data'))}</dt><dd>${dataLocation()}</dd>
      </dl>
      <div class="st-label">${esc(t('settings.about.shortcuts'))}</div>
      <dl class="st-keys">${SHORTCUTS.map(([k, id]) => `<dt>${k.split(' ').map(x => (x === '–' ? '–' : `<kbd>${esc(x)}</kbd>`)).join(' ')}</dt><dd>${esc(t(`settings.shortcuts.${id}`))}</dd>`).join('')}</dl>`;
  };

  const render = (autofocus = false) => {
    if (!alive) return;
    const s = state.settings;
    const focusSel = document.activeElement?.closest?.('[data-act],[data-theme],[data-lang]') && root.contains(document.activeElement)
      ? (document.activeElement.dataset.act ? `[data-act="${document.activeElement.dataset.act}"]` : document.activeElement.dataset.lang ? `[data-lang="${document.activeElement.dataset.lang}"]` : `[data-theme="${document.activeElement.dataset.theme}"]`) : null;
    root.innerHTML = `<div class="page page-narrow st">
      <div class="page-head"><div><h1>${esc(t('settings.title'))}</h1><p>${esc(t('settings.subtitle'))}</p></div></div>
      <div class="panel">
        <section class="setting"><div><h4>${esc(t('settings.theme.title'))}</h4><p>${esc(t('settings.theme.desc'))}</p></div>
          <div><div class="seg" role="group" aria-label="${esc(t('settings.theme.label'))}">${THEMES.map(([v, ic]) =>
            `<button class="${s.theme === v ? 'on' : ''}" data-theme="${v}" aria-pressed="${s.theme === v}">${icon(ic, 13)}${esc(t(`settings.theme.${v}`))}</button>`).join('')}</div></div></section>
        <section class="setting"><div><h4>${esc(t('settings.lang.title'))}</h4><p>${esc(t('settings.lang.desc'))}</p></div><div>${langBlock()}</div></section>
        <section class="setting"><div><h4>${esc(t('settings.engine.title'))}</h4><p>${esc(t('settings.engine.desc'))}</p></div><div>${aiBlock()}</div></section>
        <section class="setting"><div><h4>${esc(t('settings.data.title'))}</h4><p>${esc(t('settings.data.desc'))}</p></div>
          <div>${dataBlock()}</div></section>
        <section class="setting"><div><h4>${esc(t('settings.about.title'))}</h4><p>${esc(t('settings.about.desc'))}</p></div><div>${aboutBlock()}</div></section>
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
    if (!key) { ui.keyMsg = { tone: 'err', text: t('settings.key.empty') }; render(); return root.querySelector('[data-key]')?.focus(); }
    if (/\s/.test(key)) { ui.keyMsg = { tone: 'err', text: t('settings.key.spaces') }; render(); return; }
    if (!key.startsWith('sk-ant-')) { ui.keyMsg = { tone: 'err', text: t('settings.key.prefix') }; render(); return; }
    ui.keyMsg = null;
    root.querySelectorAll('.st-msg').forEach(m => m.remove());
    busy(btn, t('settings.key.checking'));
    input.disabled = true;
    try {
      await call('ai.setKey', { key }, 30_000);
      await refreshAiStatus();
      ui.keyMsg = { tone: 'ok', text: t('settings.key.saved') };
      if (state.settings.engine === 'offline') { state.settings.engine = 'auto'; save(); ui.keyMsg.text = t('settings.key.savedEngineOn'); }
    } catch (err) {
      ui.keyMsg = { tone: 'err', text: t('settings.key.saveFailed', { error: describeError(err) }) };
    }
    render();
  };

  root.onsubmit = e => {
    if (!e.target.matches('[data-keyform]')) return;
    e.preventDefault();
    saveKey(root.querySelector('[data-act="save-key"]'));
  };

  root.onchange = async e => {
    if (e.target.dataset.lang) {
      // interface / question language: save, then reload so the strings and the question bank are loaded again
      state.settings[e.target.dataset.lang] = e.target.value;
      save();
      location.reload();
      return;
    }
    if (e.target.name === 'engine') { state.settings.engine = e.target.value; save(); ui.testMsg = null; render(); root.querySelector(`input[name=engine][value="${e.target.value}"]`)?.focus(); return; }
    if (!e.target.matches('[data-file]')) return;
    const file = e.target.files[0];
    e.target.value = ''; // allow picking the same file again
    if (!file) return;
    ui.confirmReset = false;
    try {
      if (file.size > MAX_IMPORT) throw new Error(t('settings.import.errTooLarge'));
      const { data, summary } = parseBackup(await file.text());
      ui.pendingImport = { name: file.name, data, summary };
    } catch (err) {
      ui.pendingImport = null;
      toast(t('settings.data.importFailed', { error: describeError(err) }), 'err');
    }
    render(true);
  };

  root.onclick = async e => {
    const el = e.target.closest('[data-theme],[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.theme) { state.settings.theme = el.dataset.theme; save(); applyTheme(); return render(); }
    switch (el.dataset.act) {
      case 'save-key': return; // handled by form submit
      case 'reveal-key': {
        const input = root.querySelector('[data-key]');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        el.setAttribute('aria-label', t(show ? 'settings.key.hide' : 'settings.key.show'));
        el.title = el.getAttribute('aria-label');
        return input.focus();
      }
      case 'ask-remove': ui.confirmRemove = true; return render(true);
      case 'cancel-remove': ui.confirmRemove = false; return render();
      case 'remove-key':
        ui.testMsg = null;
        busy(el, t('settings.key.removing'));
        try {
          await call('ai.setKey', { key: '' }, 10_000);
          await refreshAiStatus();
          ui.keyMsg = { tone: 'ok', text: t(getAiStatus().configured ? 'settings.key.removedEnv' : 'settings.key.removed') };
        } catch (err) { ui.keyMsg = { tone: 'err', text: t('settings.key.removeFailed', { error: describeError(err) }) }; }
        ui.confirmRemove = false;
        return render();
      case 'test':
        busy(el, t('settings.ai.testing'));
        try {
          await call('ai.test', {}, 30_000);
          ui.testMsg = { tone: 'ok', text: t('settings.ai.testOk', { time: fmtTime(new Date()) }) };
        } catch (err) { ui.testMsg = { tone: 'err', text: t('settings.ai.testFail', { error: describeError(err) }) }; }
        return render();
      case 'export': {
        const url = URL.createObjectURL(new Blob([exportJSON()], { type: 'application/json' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: `interview-prep-${new Date().toLocaleDateString('sv-SE')}.json` });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        toast(t('settings.data.exported'));
        return;
      }
      case 'import': ui.confirmReset = false; return root.querySelector('[data-file]').click();
      case 'cancel-import': ui.pendingImport = null; return render();
      case 'do-import':
        try {
          importJSON(JSON.stringify(ui.pendingImport.data));
          applyTheme();
          toast(t('settings.data.imported', { n: ui.pendingImport.summary.cards }));
        } catch (err) { toast(t('settings.data.importFailed', { error: describeError(err) }), 'err'); }
        ui.pendingImport = null;
        return render();
      case 'ask-reset': ui.confirmReset = true; ui.pendingImport = null; return render(true);
      case 'cancel-reset': ui.confirmReset = false; return render();
      case 'do-reset': {
        const keep = { ...state.settings };
        reset();
        state.settings = keep; // resetting progress keeps the settings (theme, language, checking method)
        save();
        ui.confirmReset = false;
        toast(t('settings.data.resetDone'));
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
