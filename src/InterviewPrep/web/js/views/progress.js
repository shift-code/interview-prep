import { bank, LEVELS } from '../data.js';
import { state } from '../store.js';
import { esc, pct, catMark, icon } from '../ui.js';
import { verdictFor } from '../grader.js';
import { navigate } from '../main.js';
import { t, fmtDate } from '../i18n.js';
import { tally, stack, sessionAvg, activeDays, dueForecast, drillIds, addDays, daysBetween } from './overview.js';

const HISTORY_PAGE = 25;
let historyLimit = HISTORY_PAGE;

const tone = score => (score == null ? '' : verdictFor(score).tone);
const cell = (n, cls) => (n ? `<td class="n ${cls}">${n}</td>` : '<td class="n faint">0</td>');

function fmtWhen(ts) {
  const d = new Date(ts), diff = daysBetween(d, new Date());
  const time = fmtDate(d, { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return t('progress.when.today', { time });
  if (diff === 1) return t('progress.when.yesterday', { time });
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = fmtDate(d, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).replace(/\.$/, '');
  return t('progress.when.dateTime', { date, time });
}

// ---------- charts ----------

/** Score per session with verdict zones and a 5-session moving average. Pure SVG, scales with its container. */
function trendChart(sessions) {
  const W = 760, H = 210, L = 34, R = 12, T = 12, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const n = sessions.length;
  const x = i => L + (n === 1 ? pw / 2 : (i * pw) / (n - 1));
  const y = v => T + ((100 - v) * ph) / 100;
  const zone = (from, to, cls) => `<rect class="${cls}" x="${L}" y="${y(to)}" width="${pw}" height="${y(from) - y(to)}"/>`;
  const grid = [0, 45, 75, 100].map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
  const pts = sessions.map((s, i) => [x(i), y(s.avg)]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  let ma = '';
  if (n >= 5) {
    const k = 5;
    const avgPts = sessions.map((_, i) => {
      const win = sessions.slice(Math.max(0, i - k + 1), i + 1);
      return [x(i), y(sessionAvg(win))];
    });
    ma = `<path class="ma" d="${avgPts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ')}"/>`;
  }
  const dots = sessions.map((s, i) => `<circle class="dot ${tone(s.avg)}" cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="${n > 40 ? 3 : 4}">
    <title>${esc(t('progress.chart.dot', { when: fmtWhen(s.at), score: s.avg, n: s.size }))}</title></circle>`).join('');
  const dateLbl = (i, anchor) => `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="${anchor}">${esc(fmtDate(sessions[i].at, { day: 'numeric', month: 'short' }).replace(/\.$/, ''))}</text>`;
  const xl = n === 1 ? dateLbl(0, 'middle') : dateLbl(0, 'start') + dateLbl(n - 1, 'end');
  return `<svg class="pg-trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('progress.chart.aria'))}">
    ${zone(75, 100, 'z-ok')}${zone(45, 75, 'z-warn')}${zone(0, 45, 'z-err')}${grid}
    ${n > 1 ? `<path class="line" d="${line}"/>` : ''}${ma}${dots}${xl}</svg>`;
}

function forecastChart(days) {
  const max = Math.max(1, ...days);
  const now = new Date();
  return `<div class="pg-cols">${days.map((n, i) => {
    const label = i === 0 ? t('progress.forecast.today') : i === 1 ? t('progress.forecast.tomorrow') : fmtDate(addDays(now, i), { weekday: 'short' });
    return `<div class="pg-col" title="${esc(t('progress.forecast.col', { label, n }))}">
      <span class="num ${n ? '' : 'faint'}">${n}</span><i style="height:${n ? `max(4px, calc((100% - 40px) * ${(n / max).toFixed(3)}))` : '0'}"></i><small>${esc(label)}</small></div>`;
  }).join('')}</div>`;
}

// ---------- tables ----------

const head = first => `<thead><tr><th>${esc(first)}</th><th class="n">${esc(t('progress.table.total'))}</th><th class="n">${esc(t('progress.table.started'))}</th><th class="n">${esc(t('overview.status.mastered'))}</th>
  <th class="n">${esc(t('overview.status.learning'))}</th><th class="n">${esc(t('overview.status.weak'))}</th><th class="n" title="${esc(t('progress.table.avgTitle'))}">${esc(t('progress.table.avg'))}</th><th class="pg-bar-col">${esc(t('progress.table.progress'))}</th></tr></thead>`;

const row = (label, t, attrs = '') => `<tr ${attrs}><td>${label}</td><td class="n faint">${t.total}</td><td class="n">${t.started}</td>
  ${cell(t.mastered, 'ok')}${cell(t.learning, 'warn')}${cell(t.weak, 'err')}
  <td class="n">${t.avg != null ? `<span class="tag ${tone(t.avg)}">${t.avg}</span>` : '<span class="faint">—</span>'}</td>
  <td><div class="pg-progress">${stack(t)}<span class="num muted">${pct(t.mastered, t.total)}%</span></div></td></tr>`;

function historyRows(sessions) {
  const all = LEVELS.length;
  return sessions.slice(0, historyLimit).map(s => {
    const cats = (s.cats || []).map(id => bank.catById.get(id)?.name || id);
    const catText = !cats.length ? t('progress.history.allCats') : cats.length > 3 ? t('progress.history.andMore', { names: cats.slice(0, 2).join(', '), n: cats.length - 2 }) : cats.join(', ');
    const lv = s.levels?.length && s.levels.length < all ? s.levels.map(l => LEVELS.find(x => x.id === l)?.name).filter(Boolean).join(', ') : t('progress.history.allLevels');
    const ok = Number.isFinite(s.avg);
    return `<tr><td class="num nowrap">${esc(fmtWhen(s.at))}</td>
      <td title="${esc(cats.join(', '))}">${esc(catText)}</td><td class="muted">${esc(lv)}</td>
      <td class="n">${s.size ?? '—'}</td>
      <td class="n">${ok ? `<span class="tag ${tone(s.avg)}">${s.avg}</span>` : '—'}</td>
      <td class="faint">${esc(s.engine === 'ai' ? 'Claude' : s.engine === 'offline' ? t('progress.history.offline') : '—')}</td></tr>`;
  }).join('');
}

// ---------- view ----------

export default function progress(root) {
  const qs = bank.questions;
  const all = tally(qs);
  const sessions = state.sessions.filter(s => s && Number.isFinite(s.at));
  const cleanup = () => { root.onclick = null; };
  historyLimit = HISTORY_PAGE;

  root.onclick = e => {
    const t = e.target.closest('[data-go],[data-cat],[data-ids],[data-level],[data-more]');
    if (!t) return;
    const d = t.dataset;
    if (d.go) navigate(d.go);
    else if (d.ids) navigate('practice', { ids: d.ids });
    else if (d.cat) navigate('practice', { cats: d.cat });
    else if (d.level !== undefined) navigate('practice', { levels: d.level });
    else if (d.more !== undefined) {
      historyLimit += HISTORY_PAGE * 2;
      root.querySelector('[data-history]').innerHTML = historyRows(sessions.slice().reverse());
      if (historyLimit >= sessions.length) t.remove();
    }
  };

  const headHtml = `<div class="page-head"><div><h1>${esc(t('progress.title'))}</h1><p>${esc(t('progress.subtitle'))}</p></div></div>`;

  if (!all.started && !sessions.length) {
    root.innerHTML = `<div class="page">${headHtml}
      <div class="panel empty pg-empty">${icon('progress', 28)}<h3>${esc(t('progress.empty.title'))}</h3>
        <p>${esc(t('progress.empty.text'))}<br>${esc(t('progress.empty.waiting', { n: qs.length }))}</p>
        <button class="btn primary" data-go="practice">${icon('play')}${esc(t('progress.empty.start'))}</button></div></div>`;
    return cleanup;
  }

  const overall = sessionAvg(sessions);
  const best = sessions.reduce((m, s) => (Number.isFinite(s.avg) && s.avg > (m ?? -1) ? s.avg : m), null);
  const attempts = qs.reduce((a, q) => a + (state.cards[q.id]?.attempts || 0), 0);
  const days = activeDays().length;
  const trend = sessions.filter(s => Number.isFinite(s.avg)).slice(-40);
  const forecast = dueForecast(7);
  const weekDue = forecast.reduce((a, b) => a + b, 0);

  const catStats = bank.categories.map(c => ({ c, t: tally(c.questions) }));
  const accuracy = catStats.filter(x => x.t.avg != null).sort((a, b) => a.t.avg - b.t.avg);

  const kpi = (label, value, sub) => `<div class="panel kpi"><div class="label">${esc(label)}</div><div class="value">${value}</div><div class="sub">${esc(sub)}</div></div>`;
  const legend = [['ok', 'mastered', all.mastered], ['warn', 'learning', all.learning], ['err', 'weak', all.weak], ['', 'new', all.new]];

  root.innerHTML = `<div class="page">${headHtml}
    <div class="grid g4">
      ${kpi(t('overview.status.mastered'), `${pct(all.mastered, all.total)}%`, t('progress.kpi.masteredSub', { mastered: all.mastered, total: all.total }))}
      ${kpi(t('progress.kpi.started'), all.started, t('progress.kpi.attempts', { n: attempts }))}
      ${kpi(t('progress.kpi.avg'), overall ?? '—', overall == null ? t('progress.kpi.avgNone') : t('progress.kpi.best', { n: best }))}
      ${kpi(t('progress.kpi.sessions'), sessions.length, t('progress.kpi.activeDays', { n: days }))}
    </div>

    <h2>${esc(t('progress.chart.title'))}</h2>
    <div class="panel pg-chart">${trend.length
      ? `<div class="pg-chart-head"><span class="muted">${esc(t(trend.length < sessions.length ? 'progress.chart.lastSessions' : 'progress.chart.sessions', { n: trend.length }))}</span><span class="spacer"></span>
          <span class="pg-key"><i class="line"></i>${esc(t('progress.chart.keyScore'))}${trend.length >= 5 ? `<i class="ma"></i>${esc(t('progress.chart.keyAvg'))}` : ''}</span></div>
        ${trendChart(trend)}${trend.length < 2 ? `<p class="faint pg-note">${esc(t('progress.chart.noteOne'))}</p>` : ''}`
      : `<div class="empty">${esc(t('progress.chart.empty'))}</div>`}</div>

    <div class="grid g2 pg-split">
      <section><h2>${esc(t('progress.status.title'))}</h2>
        <div class="panel pad pg-status">${stack(all, 'tall')}
          <div class="pg-legend">${legend.map(([cls, k, n]) => `<div><i class="${cls}"></i><span>${esc(t(`overview.status.${k}`))}</span><b class="num">${n}</b><small class="faint num">${pct(n, all.total)}%</small></div>`).join('')}</div>
        </div></section>
      <section><h2>${esc(t('progress.forecast.title'))}</h2>
        <div class="panel pad">${forecastChart(forecast)}
          <div class="faint pg-note">${esc(weekDue ? t('progress.forecast.total', { n: weekDue }) : t('progress.forecast.none'))}</div></div></section>
    </div>

    <h2>${esc(t('progress.acc.title'))}</h2>
    <div class="panel pg-acc">${accuracy.length ? accuracy.map(({ c, t: ts }) => {
      const ids = drillIds(c.questions);
      return `<div class="pg-acc-row">
        ${catMark(c, 's')}<span class="pg-acc-name">${esc(c.name)}</span>
        <div class="pg-acc-bar"><i class="${tone(ts.avg)}" style="width:${ts.avg}%"></i></div>
        <b class="num">${ts.avg}</b><small class="faint num">${esc(t('progress.acc.answers', { n: ts.scored }))}</small>
        ${ids.length ? `<button class="btn ghost sm" data-ids="${esc(ids.join(','))}" title="${esc(t('progress.acc.drill'))}">${icon('target', 14)}${ids.length}</button>` : `<span class="pg-acc-ok" title="${esc(t('progress.acc.allMastered'))}">${icon('check', 14)}</span>`}
      </div>`;
    }).join('') : `<div class="empty">${esc(t('progress.acc.empty'))}</div>`}</div>

    <h2>${esc(t('progress.byLevel.title'))}</h2>
    <div class="panel pg-table"><table>${head(t('progress.byLevel.first'))}<tbody>${LEVELS.map(l => row(`<b>${esc(l.name)}</b> <span class="faint">${esc(l.exp)}</span>`, tally(qs.filter(q => q.l === l.id)), `class="pg-click" data-level="${l.id}" title="${esc(t('progress.byLevel.drill', { level: l.name }))}"`)).join('')}</tbody></table></div>

    <h2>${esc(t('progress.byCat.title'))}</h2>
    <div class="panel pg-table"><table>${head(t('progress.byCat.first'))}<tbody>${catStats.map(({ c, t: ts }) => row(`<span class="row nowrap">${catMark(c, 's')}${esc(c.name)}</span>`, ts, `class="pg-click" data-cat="${c.id}" title="${esc(t('progress.byCat.drill', { name: c.name }))}"`)).join('')}</tbody></table></div>

    <h2>${esc(t('progress.history.title'))}</h2>
    <div class="panel pg-table">${sessions.length ? `<table><thead><tr><th>${esc(t('progress.history.date'))}</th><th>${esc(t('progress.history.cats'))}</th><th>${esc(t('progress.history.levels'))}</th><th class="n">${esc(t('progress.history.size'))}</th><th class="n">${esc(t('progress.history.score'))}</th><th>${esc(t('progress.history.engine'))}</th></tr></thead>
      <tbody data-history>${historyRows(sessions.slice().reverse())}</tbody></table>
      ${sessions.length > historyLimit ? `<div class="more"><button class="btn sm" data-more>${esc(t('progress.history.more'))}</button></div>` : ''}`
      : `<div class="empty">${esc(t('progress.history.empty'))}</div>`}</div>
  </div>`;
  return cleanup;
}

