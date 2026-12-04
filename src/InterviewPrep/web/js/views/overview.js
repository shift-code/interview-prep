import { bank, LEVELS, select } from '../data.js';
import { state, card, status, isDue, streak, today } from '../store.js';
import { icon, ring, pct, catMark, esc, shuffle } from '../ui.js';
import { verdictFor } from '../grader.js';
import { navigate } from '../main.js';
import { t as tr, th, fmtDate, intlLocale } from '../i18n.js';

// ---------- shared stats (also used by progress.js) ----------

const DAY = 86_400_000;
const cap = s => s.charAt(0).toLocaleUpperCase(intlLocale()) + s.slice(1);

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
  const tip = tr('overview.stack.tip', { mastered: t.mastered, learning: t.learning, weak: t.weak, fresh: t.new });
  return `<div class="ov-stack ${cls}" title="${esc(tip)}">${seg(t.mastered, 'ok')}${seg(t.learning, 'warn')}${seg(t.weak, 'err')}</div>`;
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
  if (d <= 0) return tr('overview.when.today');
  if (d === 1) return tr('overview.when.tomorrow');
  if (d === 2) return tr('overview.when.dayAfter');
  return tr('overview.when.inDays', { n: d });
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
        months.push(`<span class="mon" style="grid-column:${col + 2} / span 3">${esc(fmtDate(d, { month: 'short' }).replace(/\.$/, ''))}</span>`);
        lastLabelCol = col;
      }
    }
    const n = state.activity[today(d)] || 0;
    total += n; if (n) active++;
    const lvl = n === 0 ? 0 : n < 5 ? 1 : n < 12 ? 2 : n < 25 ? 3 : 4;
    const label = fmtDate(d, { weekday: 'short', day: 'numeric', month: 'long' });
    const tip = n ? tr('overview.heat.cell', { date: label, n }) : tr('overview.heat.cellNone', { date: label });
    cells.push(`<i class="h${lvl}${d < end ? '' : ' today'}" style="grid-area:${row + 2} / ${col + 2}" title="${esc(tip)}"></i>`);
  }
  const monday = new Date(2024, 0, 1); // any Monday: rows run Monday..Sunday, labels on Mon / Wed / Fri
  const days = [0, 2, 4].map(r => `<span class="wd" style="grid-area:${r + 2} / 1">${esc(cap(fmtDate(addDays(monday, r), { weekday: 'short' }).replace(/\.$/, '')))}</span>`).join('');
  return {
    total, active,
    html: `<div class="ov-heat" role="img" aria-label="${esc(tr('overview.heat.aria'))}">${months.join('')}${days}${cells.join('')}</div>`,
  };
}

// ---------- view ----------

const levelName = id => LEVELS.find(l => l.id === id)?.name ?? '';

function firstRun(root) {
  const qs = bank.questions;
  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>${esc(tr('overview.title'))}</h1><p>${esc(tr('overview.head.firstRun', {
      questions: tr('overview.count.questions', { n: qs.length }),
      categories: tr('overview.count.categories', { n: bank.categories.length }),
      levels: tr('overview.count.levels', { n: LEVELS.length }) }))}</p></div></div>

    <div class="panel ov-welcome">
      <div class="ov-welcome-main">
        <h3>${esc(tr('overview.welcome.title'))}</h3>
        <p>${esc(tr('overview.welcome.text'))}</p>
        <div class="row ov-actions">
          <button class="btn primary lg" data-go="practice">${icon('play')}${esc(tr('overview.welcome.start'))}</button>
          <button class="btn lg" data-quick title="${esc(tr('overview.welcome.quickTitle'))}">${icon('spark')}${esc(tr('overview.welcome.quick'))}</button>
          <button class="btn ghost lg" data-go="library">${icon('library')}${esc(tr('overview.welcome.browse'))}</button>
        </div>
      </div>
      <ol class="ov-steps">
        <li><b>${esc(tr('overview.steps.pick.title'))}</b><span>${esc(tr('overview.steps.pick.text'))}</span></li>
        <li><b>${esc(tr('overview.steps.answer.title'))}</b><span>${esc(tr('overview.steps.answer.text'))}</span></li>
        <li><b>${esc(tr('overview.steps.repeat.title'))}</b><span>${esc(tr('overview.steps.repeat.text'))}</span></li>
      </ol>
    </div>

    <h2>${esc(tr('overview.welcome.levels'))}</h2>
    <div class="grid g4">${LEVELS.map(l => {
      const n = qs.filter(q => q.l === l.id).length;
      return `<button class="panel ov-level" style="--c:var(--lvl${l.id})" data-level="${l.id}">
        <b>${esc(l.name)}</b><span class="faint">${esc(l.exp)}</span>
        <span class="ov-level-foot muted num">${esc(tr('overview.count.questions', { n }))}${icon('arrowRight', 14)}</span></button>`;
    }).join('')}</div>

    <h2>${esc(tr('overview.categories'))}</h2>
    <div class="ov-cats">${bank.categories.map(c => `<button class="panel ov-cat" data-cat="${c.id}">
      ${catMark(c)}<span class="ov-cat-name">${esc(c.name)}<small>${esc(tr('overview.count.questions', { n: c.questions.length }))}</small></span></button>`).join('')}</div>
  </div>`;
}

function nextStep(all, due) {
  const size = state.settings.size || 10;
  if (due.length) {
    const weakDue = due.filter(q => status(q.id) === 'weak').length;
    return {
      tone: 'accent',
      title: tr('overview.next.dueTitle', { n: due.length }),
      text: weakDue ? tr('overview.next.dueWeak', { n: weakDue }) : tr('overview.next.dueText'),
      actions: [
        `<button class="btn primary lg" data-go="review">${icon('review')}${esc(tr('overview.next.reviewCards'))}</button>`,
        `<button class="btn lg" data-ids="${esc(due.slice(0, size).map(q => q.id).join(','))}">${icon('practice')}${esc(tr('overview.next.answerWritten'))}</button>`,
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
    title: tr('overview.next.doneTitle'),
    text: tr(`overview.next.${all.new ? 'doneNew' : 'doneAll'}${nextAt ? 'When' : ''}`, { when: nextAt ? whenNext(nextAt) : '', n: all.new }),
    actions: [
      `<button class="btn primary lg" data-go="practice">${icon('play')}${esc(tr('overview.next.newPractice'))}</button>`,
      freshPool.length ? `<button class="btn lg" data-fresh="${freshPool.length}">${icon('spark')}${esc(tr('overview.next.freshBtn', { n: Math.min(size, freshPool.length) }))}</button>` : '',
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
    `<div class="panel kpi ov-kpi"><div class="label">${esc(label)}</div><div class="value">${value}${unit ? `<small>${esc(unit)}</small>` : ''}${extra}</div><div class="sub">${esc(sub)}</div></div>`;

  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>${esc(tr('overview.title'))}</h1><p>${esc(tr('overview.head.main', {
      questions: tr('overview.count.questions', { n: qs.length }),
      categories: tr('overview.count.categories', { n: bank.categories.length }),
      started: all.started }))}</p></div></div>

    <div class="panel ov-next ${next.tone}">
      <div class="ring-wrap" title="${esc(tr('overview.next.ringTitle', { mastered: all.mastered, total: all.total }))}">${ring(masteredPct, 76, 7, 'ok')}<b>${masteredPct}%<small>${esc(tr('overview.next.ringLabel'))}</small></b></div>
      <div class="ov-next-text"><span class="ov-eyebrow">${esc(tr('overview.next.eyebrow'))}</span><h3>${esc(next.title)}</h3><p>${esc(next.text)}</p></div>
      <div class="ov-next-actions">${next.actions.join('')}</div>
    </div>

    <div class="grid g4 ov-kpis">
      ${kpi(tr('overview.status.mastered'), all.mastered, `/ ${all.total}`, tr('overview.kpi.masteredSub', { pct: masteredPct, n: all.learning }))}
      ${kpi(tr('overview.kpi.due'), due.length, '', due.length
        ? (tomorrow ? tr('overview.kpi.tomorrowMore', { n: tomorrow }) : tr('overview.kpi.tomorrowNone'))
        : (tomorrow ? tr('overview.kpi.tomorrowCount', { n: tomorrow }) : tr('overview.kpi.allDone')))}
      ${kpi(tr('overview.kpi.avg'), avg ?? '—', '',
        avg == null ? tr('overview.kpi.avgNone') : tr('overview.kpi.avgLast', { n: recent.length }),
        delta ? `<span class="ov-delta ${delta > 0 ? 'ok' : 'err'}" title="${esc(tr('overview.kpi.deltaTitle', { n: prev.length }))}">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</span>` : '')}
      ${kpi(tr('overview.kpi.streak'), s, tr('overview.kpi.streakUnit', { n: s }), todayN
        ? tr(best > s ? 'overview.kpi.streakTodayBest' : 'overview.kpi.streakToday', { n: todayN, best })
        : s ? tr('overview.kpi.streakKeep') : tr(best ? 'overview.kpi.streakStartBest' : 'overview.kpi.streakStart', { best }),
        todayN ? `<span class="ov-flame" title="${esc(tr('overview.kpi.flameTitle'))}">${icon('flame', 16)}</span>` : '')}
    </div>

    <div class="grid g2 ov-split">
      <section>
        <h2>${esc(tr('overview.weak.title'))}</h2>
        <div class="panel ov-list">${weakCats.length ? weakCats.slice(0, 5).map(({ c, t, acc }) => {
          const ids = drillIds(c.questions);
          const meta = [
            t.avg != null ? th('overview.weak.avg', { score: t.avg, tone: verdictFor(acc).tone }) : '',
            t.weak ? esc(tr('overview.weak.weak', { n: t.weak })) : '',
            esc(tr('overview.weak.learning', { n: t.learning })),
          ].filter(Boolean).join(' · ');
          return `<div class="ov-weak">
            ${catMark(c)}<div class="ov-weak-name"><span>${esc(c.name)}</span><small>${meta}</small></div>
            <button class="btn sm" data-ids="${esc(ids.join(','))}" title="${esc(tr('overview.weak.drillTitle', { n: ids.length }))}">${icon('target', 14)}${esc(tr('overview.weak.drill', { n: ids.length }))}</button>
          </div>`;
        }).join('') : `<div class="ov-empty">${icon('check', 18)}<div><b>${esc(tr('overview.weak.noneTitle'))}</b>${esc(tr('overview.weak.noneText'))}</div></div>`}
        ${hardQs.length ? `<div class="ov-sub">${esc(tr('overview.weak.hard'))}</div>${hardQs.map(q => {
          const sc = card(q.id).last;
          return `<button class="ov-hard" data-ids="${esc(q.id)}" title="${esc(tr('overview.weak.again'))}">
            <span class="tag ${verdictFor(sc).tone} num">${sc}</span><span class="ov-hard-q">${esc(plainQ(q))}</span>
            <span class="faint">${esc(bank.catById.get(q.cat)?.name || '')} · ${esc(levelName(q.l))}</span></button>`;
        }).join('')}` : ''}
        </div>
      </section>
      <section>
        <h2>${esc(tr('overview.activity.title'))}</h2>
        <div class="panel ov-activity">
          <div class="ov-activity-head">
            <div><b class="num">${heat.total}</b><span>${esc(tr('overview.activity.answers', { n: heat.total }))}</span></div>
            <div><b class="num">${heat.active}</b><span>${esc(tr('overview.activity.activeDays', { n: heat.active }))}</span></div>
            <div><b class="num">${best}</b><span>${esc(tr('overview.activity.bestStreak', { n: best }))}</span></div>
          </div>
          ${heat.html}
          <div class="ov-legend">${esc(tr('overview.activity.less'))}<i class="h0"></i><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i>${esc(tr('overview.activity.more'))}</div>
        </div>
      </section>
    </div>

    <h2>${esc(tr('overview.levels'))}</h2>
    <div class="grid g4">${LEVELS.map(l => {
      const t = tally(qs.filter(q => q.l === l.id));
      return `<button class="panel ov-level" style="--c:var(--lvl${l.id})" data-level="${l.id}" title="${esc(tr('overview.level.title', { level: l.name }))}">
        <span class="row ov-level-top"><b>${esc(l.name)}</b><span class="spacer"></span><span class="num muted">${pct(t.mastered, t.total)}%</span></span>
        <span class="faint">${esc(l.exp)}</span>
        ${stack(t)}
        <span class="ov-level-foot faint num"><span>${esc(tr('overview.level.mastered', { mastered: t.mastered, total: t.total }))}</span>${t.avg != null ? `<span>${esc(tr('overview.level.avg', { n: t.avg }))}</span>` : t.started ? '' : `<span>${esc(tr('overview.level.notStarted'))}</span>`}</span>
      </button>`;
    }).join('')}</div>

    <h2 class="row">${esc(tr('overview.categories'))}<span class="spacer"></span><span class="ov-key"><i class="ok"></i>${esc(tr('overview.key.mastered'))}<i class="warn"></i>${esc(tr('overview.key.learning'))}<i class="err"></i>${esc(tr('overview.key.weak'))}</span></h2>
    <div class="ov-cats">${bank.categories.map(c => {
      const t = tally(c.questions);
      return `<button class="panel ov-cat" data-cat="${c.id}" title="${esc(tr('overview.cat.title', { name: c.name }))}">
        ${catMark(c)}<span class="ov-cat-name">${esc(c.name)}<small class="num">${esc(t.started
          ? tr(t.avg != null ? 'overview.cat.progressAvg' : 'overview.cat.progress', { mastered: t.mastered, total: t.total, avg: t.avg })
          : tr('overview.cat.notStarted', { n: t.total }))}</small>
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
