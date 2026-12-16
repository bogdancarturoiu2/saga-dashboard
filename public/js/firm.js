// Firm overview: how the firm is doing in one sentence, the favourite figures
// compared with last year, revenue vs expenses, the money of the next 90 days,
// the firm's to-dos and every indicator by group. All from our own REST API.

import {
  api, el, icon, formatDate, formatMonth, formatValue, formatLeiRound, shiftMonth, csvMoney, downloadCsv, changeOf,
} from './common.js';
import { revenueExpenseChart, revenueExpenseTable, sparkline } from './charts.js';
import { mountShell, setShellMonth } from './shell.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);
const status = $('status');

function fail(target, err) {
  target.replaceChildren(el('p', { class: 'status error' }, `Eroare: ${err.message}`));
}

// ---------- favorites ----------
// Stored in the browser (localStorage) until we have user accounts (phase 8).
// First visit: the four figures an owner asks about first.
const FAV_KEY = 'saga-dashboard:favorites';
const DEFAULT_FAVORITES = ['turnover', 'profit', 'bank', 'equity'];
const favorites = new Set(JSON.parse(localStorage.getItem(FAV_KEY) ?? JSON.stringify(DEFAULT_FAVORITES)));
function toggleFavorite(id) {
  if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
  localStorage.setItem(FAV_KEY, JSON.stringify([...favorites]));
  renderIndicators();
}
function starButton(ind) {
  const fav = favorites.has(ind.id);
  return el('button', {
    class: 'star', type: 'button', 'aria-pressed': String(fav),
    'aria-label': fav ? `Scoate „${ind.name}” de la favorite` : `Adaugă „${ind.name}” la favorite`,
    title: fav ? 'Scoate de la favorite' : 'Adaugă la favorite',
    onclick: () => toggleFavorite(ind.id),
  }, icon(fav ? 'star' : 'starOutline'));
}

// ---------- shared pieces ----------
const LEVELS = {
  bad: ['Problemă', 'Probleme'],
  warning: ['Atenție', 'De urmărit'],
  good: ['Bine', 'Bine'],
  unknown: ['Indisponibil', 'Indisponibili'],
};
// Status is always icon + word, never color alone.
const levelPill = (level) => LEVELS[level] && el('span', { class: `pill ${level}` }, icon(level), LEVELS[level][0]);

function change(ind, withMonth) {
  const c = changeOf(ind.value, ind.previous, ind.unit);
  if (!c) return el('span', { class: 'change muted' }, '–');
  return el('span', { class: `change ${c.dir}` },
    c.dir !== 'flat' && icon(c.dir === 'up' ? 'arrowUp' : 'arrowDown'), c.text,
    withMonth && el('span', { class: 'muted' }, ` față de ${formatMonth(state.previousMonth)}`));
}

function trend(ind) {
  const points = state.history.map((h) => h.values[ind.id]);
  const labels = state.history.map((h, i) => `${formatMonth(h.month)}: ${formatValue(points[i], ind.unit)}`);
  return sparkline(points, labels);
}

// ---------- state for the chosen month ----------
const state = { indicators: [], history: [], previousMonth: null, month: null, level: '' };

// ---------- health: the firm in one sentence ----------
function renderHealth() {
  const shown = state.indicators.filter((i) => !i.hidden);
  const count = (level) => shown.filter((i) => i.level === level).length;
  const bad = shown.filter((i) => i.level === 'bad');
  const warn = shown.filter((i) => i.level === 'warning');
  const worst = bad.length ? 'bad' : warn.length ? 'warning' : 'good';
  const headline = bad.length ? `${bad.length === 1 ? 'Un indicator arată' : `${bad.length} indicatori arată`} o problemă`
    : warn.length ? `Merge, dar ${warn.length === 1 ? 'un indicator e' : `${warn.length} indicatori sunt`} de urmărit`
      : 'Firma arată bine';
  // Name the ones to look at: "o problemă" alone sends the reader hunting.
  const names = [...bad, ...warn].slice(0, 4).map((i) => i.name);
  const chip = (level) => {
    const n = count(level);
    return n > 0 && el('button', {
      type: 'button', class: `health-chip ${level}`, 'aria-pressed': String(state.level === level),
      onclick: () => { setLevel(state.level === level ? '' : level); $('ind-title').scrollIntoView({ behavior: 'smooth' }); },
    }, icon(level), el('strong', {}, String(n)), LEVELS[level][1]);
  };
  $('health').className = `card health ${worst}`;
  $('health').replaceChildren(
    el('div', { class: 'health-icon' }, icon(worst)),
    el('div', { class: 'health-text' },
      el('h2', {}, headline),
      el('p', { class: 'muted' }, `La sfârșitul lunii ${formatMonth(state.month)}, din ${shown.length} indicatori.`,
        names.length ? ` De văzut: ${names.join(', ')}${bad.length + warn.length > names.length ? ' și alții' : ''}.` : '')),
    el('div', { class: 'health-chips' }, ...['bad', 'warning', 'good', 'unknown'].map(chip)));
}

// ---------- favourites: big tiles ----------
function tile(ind) {
  return el('article', { class: `card tile ${ind.level}` },
    el('div', { class: 'tile-head' }, el('h3', {}, ind.name), starButton(ind)),
    el('div', { class: 'tile-value' }, formatValue(ind.value, ind.unit)),
    change(ind, true),
    levelPill(ind.level),
    ind.level !== 'good' && ind.advice && el('p', { class: 'advice' }, ind.advice),
    el('div', { class: 'spark-wrap' },
      trend(ind),
      el('div', { class: 'spark-axis', 'aria-hidden': 'true' },
        el('span', {}, formatMonth(state.history[0].month)), el('span', {}, formatMonth(state.history.at(-1).month)))),
    el('details', {}, el('summary', {}, icon('info'), 'Ce înseamnă?'), el('p', {}, ind.definition),
      ind.level === 'good' && ind.advice && el('p', {}, ind.advice)),
  );
}

// ---------- every indicator, grouped ----------
function indicatorRow(ind) {
  const advice = ind.level === 'bad' || ind.level === 'warning' ? ind.advice : null;
  return el('tr', { class: ind.level },
    el('td', { class: 'star-col' }, starButton(ind)),
    el('th', { scope: 'row' },
      el('details', { class: 'ind-name' },
        el('summary', {}, ind.name),
        el('p', {}, ind.definition), ind.level === 'good' && ind.advice && el('p', {}, ind.advice)),
      advice && el('span', { class: 'sub advice' }, advice)),
    el('td', { class: 'num value' }, formatValue(ind.value, ind.unit)),
    el('td', { class: 'num' }, el('span', { class: 'sub muted' }, formatValue(ind.previous, ind.unit)), change(ind, false)),
    el('td', { class: 'spark-col' }, trend(ind)),
    el('td', {}, levelPill(ind.level)));
}

function renderTable() {
  const shown = state.indicators.filter((i) => !i.hidden && (!state.level || i.level === state.level));
  const groups = [...new Set(shown.map((i) => i.group ?? 'Alții'))];
  $('prev-head').textContent = formatMonth(state.previousMonth);
  // One <tbody> per group: a table may have several, and each starts with its title row.
  const table = $('ind-table');
  table.querySelectorAll('tbody').forEach((b) => b.remove());
  table.append(...(groups.length ? groups.map((g) => el('tbody', {},
    el('tr', { class: 'group-row' }, el('th', { colspan: 6, scope: 'colgroup' }, g)),
    ...shown.filter((i) => (i.group ?? 'Alții') === g).map(indicatorRow)))
    : [el('tbody', {}, el('tr', {}, el('td', { colspan: 6, class: 'muted' }, 'Niciun indicator cu această stare.')))]));
}

function renderLevelFilter() {
  const shown = state.indicators.filter((i) => !i.hidden);
  const options = [['', 'Toți', shown.length],
    ...['bad', 'warning', 'good'].map((l) => [l, LEVELS[l][1], shown.filter((i) => i.level === l).length])];
  $('level-filter').replaceChildren(...options.filter(([l, , n]) => !l || n > 0).map(([l, label, n]) => el('button', {
    type: 'button', 'aria-pressed': String(state.level === l), onclick: () => setLevel(l),
  }, label, el('span', { class: 'count' }, String(n)))));
}

function setLevel(level) {
  state.level = level;
  renderHealth();
  renderLevelFilter();
  renderTable();
}

function renderIndicators() {
  const visible = state.indicators.filter((i) => !i.hidden);
  const favs = visible.filter((i) => favorites.has(i.id));
  $('fav-tiles').replaceChildren(...(favs.length ? favs.map(tile)
    : [el('p', { class: 'muted' }, 'Niciun favorit încă: apasă steaua de la un indicator din tabelul de mai jos.')]));
  renderHealth();
  renderLevelFilter();
  renderTable();
}

// ---------- revenue vs expenses ----------
let pnlMonths = [];
let showPnlTable = false;
function renderPnl() {
  $('pnl').replaceChildren(showPnlTable ? revenueExpenseTable(pnlMonths) : revenueExpenseChart(pnlMonths));
  $('view-chart').setAttribute('aria-pressed', String(!showPnlTable));
  $('view-table').setAttribute('aria-pressed', String(showPnlTable));
}
$('view-chart').addEventListener('click', () => { showPnlTable = false; renderPnl(); });
$('view-table').addEventListener('click', () => { showPnlTable = true; renderPnl(); });

// ---------- month: drives indicators and the chart ----------
async function loadMonth(month) {
  const year = Number(month.slice(0, 4));
  document.querySelector('main').classList.add('loading');
  try {
    const [ind, hist, pnlThis, pnlPrev] = await Promise.all([
      api(`/api/firms/${firm}/indicators?month=${month}`),
      api(`/api/firms/${firm}/indicators/history?month=${month}`),
      api(`/api/firms/${firm}/pnl?year=${year}`),
      api(`/api/firms/${firm}/pnl?year=${year - 1}`),
    ]);
    Object.assign(state, { indicators: ind.indicators, history: hist.history, previousMonth: ind.previousMonth, month });
    renderIndicators();
    const first = shiftMonth(month, -11);
    pnlMonths = [...pnlPrev.months, ...pnlThis.months].filter((m) => m.month >= first && m.month <= month);
    renderPnl();
    status.textContent = '';
  } catch (err) {
    status.textContent = `Eroare: ${err.message}`;
    status.classList.add('error');
  } finally {
    document.querySelector('main').classList.remove('loading');
  }
}

// ---------- money in the next 90 days (always from today, not the chosen month) ----------
async function loadCash() {
  try {
    const f = await api(`/api/firms/${firm}/cash-forecast?days=90`);
    const short = f.lowest.balance < 0;
    const negativeNow = f.cash.total < 0;
    const fig = (label, value, note, cls = '') => el('div', { class: `mini-stat ${cls}` },
      el('span', { class: 'muted' }, label), el('strong', {}, formatLeiRound(value)), note && el('span', { class: 'muted' }, note));
    $('cash-mini').replaceChildren(
      negativeNow ? el('span', { class: 'pill bad' }, icon('bad'), 'Sold negativ chiar de azi')
        : short ? el('span', { class: 'pill bad' }, icon('bad'), `Lipsesc bani pe ${formatDate(f.lowest.date)}`)
        : el('span', { class: 'pill good' }, icon('good'), 'Banii ajung în toate cele 90 de zile'),
      el('div', { class: 'mini-stats' },
        fig('Azi', f.cash.total),
        fig('Cel mai jos', f.lowest.balance, formatDate(f.lowest.date), short ? 'danger' : ''),
        fig('Peste 90 de zile', f.totals.end)),
      sparkline(f.series.map((d) => d.balance), f.series.map((d) => `${formatDate(d.date)}: ${formatLeiRound(d.balance)}`)),
      el('a', { class: 'alert-link', href: `/cash.html?firm=${firm}` }, 'Vezi cash-flow-ul complet →'));
  } catch (err) {
    fail($('cash-mini'), err);
  }
}

// ---------- this firm's to-dos ----------
const FIRST_TASKS = 4;
async function loadTasks() {
  try {
    const { tasks } = await api(`/api/firms/${firm}/tasks`);
    if (!tasks.length) {
      $('firm-tasks').replaceChildren(el('p', { class: 'task-empty' }, icon('good'), 'Nimic de făcut acum.'));
      return;
    }
    const row = (t) => el('li', {}, el('a', { class: `task ${t.level}`, href: t.href },
      icon(t.level === 'info' ? 'info' : t.level),
      // Narrow column: the title, and the due date under it; the details are one click away.
      el('span', { class: 'task-text' }, el('span', {}, t.title),
        t.dueDate && el('span', { class: 'muted' }, `termen ${formatDate(t.dueDate)}`)),
      icon('chevron')));
    $('firm-tasks').replaceChildren(
      el('ul', { class: 'task-mini' }, ...tasks.slice(0, FIRST_TASKS).map(row)),
      tasks.length > FIRST_TASKS && el('a', { class: 'alert-link', href: '/' }, `și încă ${tasks.length - FIRST_TASKS} în lista Azi →`));
  } catch (err) {
    fail($('firm-tasks'), err);
  }
}

// ---------- alerts ----------
const ALERT_ICON = { bad: 'bad', warning: 'warning', info: 'info' };
// Where to go to fix each kind of alert: the API says what is wrong, the UI knows the pages.
const ALERT_LINKS = {
  declaration: ['/declarations.html', 'Vezi declarațiile'],
  'efactura-missing': ['/invoices.html', 'Vezi facturile', 'missing'],
  'efactura-new': ['/invoices.html', 'Vezi facturile', 'new'],
};
function alertLink(kind) {
  const link = ALERT_LINKS[kind];
  if (!link) return null;
  const [path, label, filter] = link;
  const q = new URLSearchParams({ firm });
  if (filter) q.set('status', filter);
  return el('a', { class: 'alert-link', href: `${path}?${q}` }, `${label} →`);
}
async function loadAlerts() {
  const box = $('alerts-section');
  try {
    // Indicator alerts are already in the health line and the table: here only
    // the rest (declarations, invoices, stale data...), so nothing is said twice.
    const alerts = (await api(`/api/firms/${firm}/alerts`)).alerts.filter((a) => a.kind !== 'indicator');
    const bad = alerts.filter((a) => a.level === 'bad').length;
    // Always collapsed: the summary line already says how many and how serious,
    // and an open list of 10 would push the figures below the fold.
    box.open = false;
    $('alerts-summary').replaceChildren(icon(bad ? 'bad' : alerts.length ? 'warning' : 'good'),
      alerts.length ? `${alerts.length === 1 ? 'O alertă' : `${alerts.length} alerte`}${bad ? `, ${bad} importante` : ''}` : 'Nicio alertă');
    $('alerts').replaceChildren(...(alerts.length
      ? alerts.map((a) => el('div', { class: `alert-item ${a.level}` },
        icon(ALERT_ICON[a.level]),
        el('div', {}, el('strong', {}, a.title), a.detail && el('p', {}, a.detail), alertLink(a.kind))))
      : [el('div', { class: 'alert-item good' }, icon('good'), el('div', {}, el('strong', {}, 'Nicio alertă.'), el('p', {}, 'Totul arată în regulă pentru ultima lună cu date.')))]));
  } catch (err) {
    box.open = true;
    fail($('alerts'), err);
  }
}

// ---------- export / print ----------
$('pnl-export').addEventListener('click', () => downloadCsv(`${firm}-venituri-cheltuieli.csv`, [
  ['Luna', 'Venituri', 'Cheltuieli', 'Rezultat'],
  ...pnlMonths.map((m) => [m.month, csvMoney(m.revenue), csvMoney(m.expenses), csvMoney(m.profit)]),
]));
$('print').addEventListener('click', () => window.print());
// A closed <details> prints closed: open alerts and definitions on paper.
addEventListener('beforeprint', () => { $('alerts-section').open = true; });

// ---------- start ----------
async function start() {
  if (!firm) { status.textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'overview' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    const name = info.name || `Firma ${info.code}`;
    document.title = `${name} – Saga Dashboard`;
    const badge = (label, value) => el('span', { class: 'badge' }, label, ' ', el('strong', {}, value));
    $('badges').replaceChildren(
      badge('CAEN', info.caen || '–'),
      badge('Plătitor TVA', info.vatPayer ? 'da' : 'nu'),
      badge('Backup Saga', formatDate(info.backupDate)));

    // Default month: the month of the last entry (not today: Saga may lag behind).
    const lastMonth = info.lastEntryDate.slice(0, 7);
    const select = $('month');
    for (let i = 0; i < 36; i++) {
      const m = shiftMonth(lastMonth, -i);
      select.append(el('option', { value: m }, formatMonth(m)));
    }
    // From another page: ?month=, or the month a period ends in (?to=).
    const asked = params.get('month') ?? params.get('to')?.slice(0, 7);
    // A period ending after the last entry (e.g. "this quarter") shows the last month with data.
    const month = asked && /^\d{4}-\d{2}$/.test(asked) && asked <= lastMonth ? asked : lastMonth;
    select.value = month;

    const onMonth = (m) => {
      // Keep the month in the address so refresh and shared links show the same view.
      params.set('month', m);
      history.replaceState(null, '', `?${params}`);
      setShellMonth(m);
      loadMonth(m);
    };
    select.addEventListener('change', () => onMonth(select.value));
    onMonth(month);
    loadAlerts();
    loadCash();
    loadTasks();
  } catch (err) {
    status.textContent = `Eroare: ${err.message}`;
    status.classList.add('error');
  }
}
start();
