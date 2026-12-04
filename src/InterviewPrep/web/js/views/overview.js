import { bank, LEVELS, select } from '../data.js';
import { state, card, status, isDue, streak, today } from '../store.js';
import { icon, ring, pct, catMark, esc, plural, shuffle } from '../ui.js';
import { verdictFor } from '../grader.js';
import { navigate } from '../main.js';

// ---------- shared stats (also used by progress.js) ----------

const DAY = 86_400_000;
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** Plural word without the number: word(5, 'день', 'дня', 'дней') → 'дней'. */
export const word = (n, one, few, many) => plural(n, one, few, many).replace(/^\S+\s/, '');

/** Status counts plus the average of the last written-answer scores in a list of questions. */
export function tally(list) {
  const t = { total: list.length, new: 0, learning: 0, weak: 0, mastered: 0, scored: 0, sum: 0 };
  for (const q of list) {
    t[status(q.id)]++;
    const last = state.cards[q.id]?.last;
    if (last != null) { t.scored++; t.sum += last; }
  }
  t.started = t.total - t.new;
  t.avg = t.scored ? Math.round(t.sum / t.scored) : null;
  return t;
}

/** Segmented bar: mastered / learning / weak as shares of the whole list; the rest is «new». */
export function stack(t, cls = '') {
  const seg = (n, tone) => (n ? `<i class="${tone}" style="width:${((n * 100) / t.total).toFixed(2)}%"></i>` : '');
  const tip = `Освоено ${t.mastered} · В процессе ${t.learning} · Слабые ${t.weak} · Новые ${t.new}`;
  return `<div class="ov-stack ${cls}" title="${tip}">${seg(t.mastered, 'ok')}${seg(t.learning, 'warn')}${seg(t.weak, 'err')}</div>`;
}

/** Session average weighted by the number of questions in each session. */
export function sessionAvg(list) {
  let n = 0, sum = 0;
  for (const s of list) if (Number.isFinite(s.avg) && s.size > 0) { n += s.size; sum += s.avg * s.size; }
  return n ? Math.round(sum / n) : null;
}

export const dayStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
/** Whole calendar days between two dates (DST-safe). */
export const daysBetween = (a, b) => Math.round((dayStart(b) - dayStart(a)) / DAY);

export function activeDays() {
  return Object.keys(state.activity).filter(k => state.activity[k] > 0);
}

export function bestStreak() {
  let best = 0, run = 0, prev = null;
  for (const k of activeDays().sort()) {
    run = prev && today(addDays(prev, 1)) === k ? run + 1 : 1;
    best = Math.max(best, run);
    const [y, m, d] = k.split('-').map(Number);
    prev = new Date(y, m - 1, d);
  }
  return best;
}

/** Cards coming up for review on each of the next `days` days; index 0 also holds overdue ones. */
export function dueForecast(days = 7) {
  const out = new Array(days).fill(0);
  const now = new Date();
  for (const q of bank.questions) {
    const c = state.cards[q.id];
    if (!c?.attempts) continue;
    const i = Math.max(0, daysBetween(now, new Date(c.due)));
    if (i < days) out[i]++;
  }
  return out;
}

/** Questions of a list worth drilling: weak first, then the lowest last score, then the most overdue. */
export function drillIds(list, n = state.settings.size || 10) {
  const rank = { weak: 0, learning: 1 };
  return list.filter(q => status(q.id) in rank)
    .sort((a, b) => (rank[status(a.id)] - rank[status(b.id)])
      || ((card(a.id).last ?? 0) - (card(b.id).last ?? 0))
      || (card(a.id).due - card(b.id).due))
    .slice(0, n).map(q => q.id);
}

/** Started categories that still have weak or in-progress questions, weakest first. */
export function weakCategories() {
  return bank.categories.map(c => ({ c, t: tally(c.questions) }))
    .filter(({ t }) => t.weak + t.learning > 0)
    .map(x => ({ ...x, acc: x.t.avg ?? pct(x.t.mastered, x.t.started) }))
    .sort((a, b) => (a.acc - b.acc) || (b.t.weak - a.t.weak));
}

/** Plain one-line question text for lists (drops markdown code fences and backticks). */
export const plainQ = q => q.q.replace(/```[\s\S]*?```/g, ' … ').replace(/`/g, '').replace(/\s+/g, ' ').trim();

export function whenNext(ts) {
  const d = daysBetween(new Date(), new Date(ts));
  if (d <= 0) return 'сегодня';
  if (d === 1) return 'завтра';
  if (d === 2) return 'послезавтра';
  return `через ${plural(d, 'день', 'дня', 'дней')}`;
}

// ---------- heatmap ----------

function heatmap(weeks = 20) {
  const end = dayStart();
  let start = addDays(end, -(weeks * 7 - 1));
  start = addDays(start, -((start.getDay() + 6) % 7)); // columns run Monday..Sunday
  const cells = [], months = [];
  let total = 0, active = 0, lastLabelCol = -9;
  for (let i = 0, d = start; d <= end; i++, d = addDays(start, i)) {
    const col = Math.floor(i / 7), row = i % 7;
    if (row === 0) {
      const prev = addDays(d, -7);
      const newMonth = col === 0 ? d.getDate() <= 14 : prev.getMonth() !== d.getMonth();
      if (newMonth && col - lastLabelCol >= 3) {
        months.push(`<span class="mon" style="grid-column:${col + 2} / span 3">${MONTHS[d.getMonth()]}</span>`);
        lastLabelCol = col;
      }
    }
    const n = state.activity[today(d)] || 0;
    total += n; if (n) active++;
    const lvl = n === 0 ? 0 : n < 5 ? 1 : n < 12 ? 2 : n < 25 ? 3 : 4;
    const label = d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
    cells.push(`<i class="h${lvl}${d < end ? '' : ' today'}" style="grid-area:${row + 2} / ${col + 2}" title="${label}: ${n ? plural(n, 'ответ', 'ответа', 'ответов') : 'нет ответов'}"></i>`);
  }
  const days = ['Пн', '', 'Ср', '', 'Пт', '', ''].map((t, r) => (t ? `<span class="wd" style="grid-area:${r + 2} / 1">${t}</span>` : '')).join('');
  return {
    total, active,
    html: `<div class="ov-heat" role="img" aria-label="Активность по дням">${months.join('')}${days}${cells.join('')}</div>`,
  };
}

// ---------- view ----------

const levelName = id => LEVELS.find(l => l.id === id)?.name ?? '';

function firstRun(root) {
  const qs = bank.questions;
  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Обзор</h1><p>${plural(qs.length, 'вопрос', 'вопроса', 'вопросов')} · ${plural(bank.categories.length, 'направление', 'направления', 'направлений')} · ${plural(LEVELS.length, 'уровень', 'уровня', 'уровней')}</p></div></div>

    <div class="panel ov-welcome">
      <div class="ov-welcome-main">
        <h3>Готовься к собеседованию системно</h3>
        <p>Отвечай на вопросы своими словами, как на настоящем интервью. Ответ сверяется с ключевыми понятиями эталона,
          а интервальное повторение возвращает вопрос как раз тогда, когда он начинает забываться.</p>
        <div class="row ov-actions">
          <button class="btn primary lg" data-go="practice">${icon('play')}Начать тренировку</button>
          <button class="btn lg" data-quick title="5 случайных вопросов уровней Стажёр и Junior">${icon('spark')}Быстрый старт · 5 вопросов</button>
          <button class="btn ghost lg" data-go="library">${icon('library')}Посмотреть базу</button>
        </div>
      </div>
      <ol class="ov-steps">
        <li><b>Выбери направление и уровень</b><span>от стажёра до senior — вопросы подобраны по стажу</span></li>
        <li><b>Отвечай письменно</b><span>получишь балл, раскрытые и упущенные понятия, эталонный ответ</span></li>
        <li><b>Повторяй по расписанию</b><span>вопрос считается освоенным после нескольких уверенных ответов подряд</span></li>
      </ol>
    </div>

    <h2>С какого уровня начать</h2>
    <div class="grid g4">${LEVELS.map(l => {
      const n = qs.filter(q => q.l === l.id).length;
      return `<button class="panel ov-level" style="--c:var(--lvl${l.id})" data-level="${l.id}">
        <b>${l.name}</b><span class="faint">${l.exp}</span>
        <span class="ov-level-foot muted num">${plural(n, 'вопрос', 'вопроса', 'вопросов')}${icon('arrowRight', 14)}</span></button>`;
    }).join('')}</div>

    <h2>Направления</h2>
    <div class="ov-cats">${bank.categories.map(c => `<button class="panel ov-cat" data-cat="${c.id}">
      ${catMark(c)}<span class="ov-cat-name">${esc(c.name)}<small>${plural(c.questions.length, 'вопрос', 'вопроса', 'вопросов')}</small></span></button>`).join('')}</div>
  </div>`;
}

function nextStep(all, due) {
  const size = state.settings.size || 10;
  if (due.length) {
    const weakDue = due.filter(q => status(q.id) === 'weak').length;
    return {
      tone: 'accent',
      title: `На повторение ${plural(due.length, 'вопрос', 'вопроса', 'вопросов')}`,
      text: weakDue
        ? `Из них ${plural(weakDue, 'слабый', 'слабых', 'слабых')} — ${weakDue === 1 ? 'его' : 'их'} стоит закрепить в первую очередь. Повторение занимает пару минут.`
        : 'Вопросы вернулись по расписанию интервального повторения. Повтори, пока ответы не забылись.',
      actions: [
        `<button class="btn primary lg" data-go="review">${icon('review')}Повторить карточками</button>`,
        `<button class="btn lg" data-ids="${esc(due.slice(0, size).map(q => q.id).join(','))}">${icon('practice')}Ответить письменно</button>`,
      ],
    };
  }
  const upcoming = bank.questions.map(q => state.cards[q.id]).filter(c => c?.attempts).map(c => c.due);
  const nextAt = upcoming.length ? Math.min(...upcoming) : null;
  const { cats, levels } = state.settings;
  const fresh = select({ cats, levels }).filter(q => status(q.id) === 'new');
  const freshPool = fresh.length ? fresh : bank.questions.filter(q => status(q.id) === 'new');
  return {
    tone: 'ok',
    title: 'Повторения на сегодня закончены',
    text: `${nextAt ? `Следующие вопросы вернутся ${whenNext(nextAt)}. ` : ''}${all.new
      ? `Самое время взять новые: впереди ещё ${plural(all.new, 'вопрос', 'вопроса', 'вопросов')}.`
      : 'Все вопросы базы пройдены — продолжай повторять, чтобы закрепить.'}`,
    actions: [
      `<button class="btn primary lg" data-go="practice">${icon('play')}Новая тренировка</button>`,
      freshPool.length ? `<button class="btn lg" data-fresh="${freshPool.length}">${icon('spark')}${plural(Math.min(size, freshPool.length), 'новый вопрос', 'новых вопроса', 'новых вопросов')}</button>` : '',
    ],
    freshPool,
  };
}

export default function overview(root) {
  const qs = bank.questions;
  const all = tally(qs);
  const ctx = {};
  root.onclick = e => onClick(e, root, ctx);
  if (!all.started && !state.sessions.length) {
    firstRun(root);
    return () => { root.onclick = null; };
  }

  const due = qs.filter(q => isDue(q.id)).sort((a, b) => card(a.id).due - card(b.id).due);
  const forecast = dueForecast(2);
  const dueLaterToday = Math.max(0, forecast[0] - due.length);
  const tomorrow = forecast[1] + dueLaterToday;
  const next = nextStep(all, due);
  ctx.freshPool = next.freshPool;

  const s = streak(), best = bestStreak();
  const todayN = state.activity[today()] || 0;
  const recent = state.sessions.slice(-10), prev = state.sessions.slice(-20, -10);
  const avg = sessionAvg(recent), prevAvg = sessionAvg(prev);
  const delta = avg != null && prevAvg != null ? avg - prevAvg : null;
  const masteredPct = pct(all.mastered, all.total);
  const heat = heatmap();

  const weakCats = weakCategories();
  const hardQs = qs.filter(q => ['weak', 'learning'].includes(status(q.id)) && state.cards[q.id]?.last != null)
    .sort((a, b) => card(a.id).last - card(b.id).last).slice(0, 4);

  const kpi = (label, value, unit, sub, extra = '') =>
    `<div class="panel kpi ov-kpi"><div class="label">${label}</div><div class="value">${value}${unit ? `<small>${unit}</small>` : ''}${extra}</div><div class="sub">${sub}</div></div>`;

  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Обзор</h1><p>${plural(qs.length, 'вопрос', 'вопроса', 'вопросов')} · ${plural(bank.categories.length, 'направление', 'направления', 'направлений')} · начато ${all.started}</p></div></div>

    <div class="panel ov-next ${next.tone}">
      <div class="ring-wrap" title="Освоено ${all.mastered} из ${all.total}">${ring(masteredPct, 76, 7, 'ok')}<b>${masteredPct}%<small>освоено</small></b></div>
      <div class="ov-next-text"><span class="ov-eyebrow">Что дальше</span><h3>${esc(next.title)}</h3><p>${esc(next.text)}</p></div>
      <div class="ov-next-actions">${next.actions.join('')}</div>
    </div>

    <div class="grid g4 ov-kpis">
      ${kpi('Освоено', all.mastered, `/ ${all.total}`, `${masteredPct}% базы · в процессе ${all.learning}`)}
      ${kpi('К повторению', due.length, '', due.length
        ? (tomorrow ? `завтра ещё ${tomorrow}` : 'на завтра ничего')
        : (tomorrow ? `завтра ${plural(tomorrow, 'вопрос', 'вопроса', 'вопросов')}` : 'на сегодня всё'))}
      ${kpi('Средний балл', avg ?? '—', '',
        avg == null ? 'пока нет письменных тренировок'
          : recent.length === 1 ? 'за последнюю тренировку' : `за последние ${plural(recent.length, 'тренировку', 'тренировки', 'тренировок')}`,
        delta ? `<span class="ov-delta ${delta > 0 ? 'ok' : 'err'}" title="По сравнению с предыдущими ${prev.length}">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</span>` : '')}
      ${kpi('Серия', s, word(s, 'день', 'дня', 'дней'), todayN
        ? `сегодня ${plural(todayN, 'ответ', 'ответа', 'ответов')}${best > s ? ` · рекорд ${best}` : ''}`
        : s ? 'ответь сегодня, чтобы не прервать' : `начни сегодня${best ? ` · рекорд ${best}` : ''}`,
        todayN ? `<span class="ov-flame" title="Сегодня уже занимался">${icon('flame', 16)}</span>` : '')}
    </div>

    <div class="grid g2 ov-split">
      <section>
        <h2>Слабые места</h2>
        <div class="panel ov-list">${weakCats.length ? weakCats.slice(0, 5).map(({ c, t, acc }) => {
          const ids = drillIds(c.questions);
          return `<div class="ov-weak">
            ${catMark(c)}<div class="ov-weak-name"><span>${esc(c.name)}</span>
              <small>${t.avg != null ? `ср. балл <b class="${verdictFor(acc).tone}">${t.avg}</b> · ` : ''}${t.weak ? `слабых ${t.weak} · ` : ''}в процессе ${t.learning}</small></div>
            <button class="btn sm" data-ids="${esc(ids.join(','))}" title="Тренировка по ${plural(ids.length, 'вопросу', 'вопросам', 'вопросам')}, начиная со слабых">${icon('target', 14)}Тренировать ${ids.length}</button>
          </div>`;
        }).join('') : `<div class="ov-empty">${icon('check', 18)}<div><b>Слабых мест нет</b>Все начатые вопросы освоены. Возьми новое направление, чтобы расширить базу.</div></div>`}
        ${hardQs.length ? `<div class="ov-sub">Сложные вопросы</div>${hardQs.map(q => {
          const sc = card(q.id).last;
          return `<button class="ov-hard" data-ids="${esc(q.id)}" title="Ответить ещё раз">
            <span class="tag ${verdictFor(sc).tone} num">${sc}</span><span class="ov-hard-q">${esc(plainQ(q))}</span>
            <span class="faint">${esc(bank.catById.get(q.cat)?.name || '')} · ${levelName(q.l)}</span></button>`;
        }).join('')}` : ''}
        </div>
      </section>
      <section>
        <h2>Активность</h2>
        <div class="panel ov-activity">
          <div class="ov-activity-head">
            <div><b class="num">${heat.total}</b><span>${word(heat.total, 'ответ', 'ответа', 'ответов')} за 20 недель</span></div>
            <div><b class="num">${heat.active}</b><span>${word(heat.active, 'активный день', 'активных дня', 'активных дней')}</span></div>
            <div><b class="num">${best}</b><span>${word(best, 'день', 'дня', 'дней')} — лучшая серия</span></div>
          </div>
          ${heat.html}
          <div class="ov-legend">Меньше<i class="h0"></i><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i>Больше</div>
        </div>
      </section>
    </div>

    <h2>Уровни</h2>
    <div class="grid g4">${LEVELS.map(l => {
      const t = tally(qs.filter(q => q.l === l.id));
      return `<button class="panel ov-level" style="--c:var(--lvl${l.id})" data-level="${l.id}" title="Тренировка уровня ${l.name}">
        <span class="row ov-level-top"><b>${l.name}</b><span class="spacer"></span><span class="num muted">${pct(t.mastered, t.total)}%</span></span>
        <span class="faint">${l.exp}</span>
        ${stack(t)}
        <span class="ov-level-foot faint num"><span>${t.mastered} / ${t.total} освоено</span>${t.avg != null ? `<span>ср. балл ${t.avg}</span>` : t.started ? '' : '<span>не начат</span>'}</span>
      </button>`;
    }).join('')}</div>

    <h2 class="row">Направления<span class="spacer"></span><span class="ov-key"><i class="ok"></i>освоено<i class="warn"></i>в процессе<i class="err"></i>слабые</span></h2>
    <div class="ov-cats">${bank.categories.map(c => {
      const t = tally(c.questions);
      return `<button class="panel ov-cat" data-cat="${c.id}" title="Тренировка: ${esc(c.name)}">
        ${catMark(c)}<span class="ov-cat-name">${esc(c.name)}<small class="num">${t.started ? `${t.mastered} / ${t.total} освоено${t.avg != null ? ` · ср. ${t.avg}` : ''}` : `${plural(t.total, 'вопрос', 'вопроса', 'вопросов')} · не начато`}</small>
        ${stack(t, 'thin')}</span></button>`;
    }).join('')}</div>
  </div>`;
  return () => { root.onclick = null; };
}

function onClick(e, root, ctx) {
  const t = e.target.closest('[data-go],[data-level],[data-cat],[data-ids],[data-quick],[data-fresh]');
  if (!t || !root.contains(t)) return;
  const d = t.dataset;
  const size = state.settings.size || 10;
  if (d.go) navigate(d.go);
  else if (d.ids) navigate('practice', { ids: d.ids });
  else if (d.level !== undefined) navigate('practice', { levels: d.level });
  else if (d.cat) navigate('practice', { cats: d.cat });
  else if (d.quick !== undefined) {
    const pool = bank.questions.filter(q => q.l <= 1);
    navigate('practice', { ids: shuffle(pool).slice(0, 5).map(q => q.id).join(',') });
  } else if (d.fresh && ctx.freshPool?.length) {
    navigate('practice', { ids: shuffle(ctx.freshPool).slice(0, size).map(q => q.id).join(',') });
  }
}
