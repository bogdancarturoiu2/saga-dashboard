// Profit și pierdere: the P&L month by month and account by account, compared
// with the same months of last year. Data: /api/firms/:code/pnl/detail.

import {
  api, el, icon, formatLei, formatMonth, lastDayOf, csvMoney, downloadCsv, changeOf,
} from './common.js';
import { resultChart } from './charts.js';
import { mountShell, setShellPeriod } from './shell.js';
import { openLedger } from './ledger-drawer.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);
const status = $('status');

// Whole lei in the grid: 14 columns of "12.345,67" would not fit on a screen.
// The exact amount is in the cell's tooltip and in the Excel export.
const whole = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
const lei = (bani) => whole.format(Math.round(bani / 100));

const state = { current: null, previous: null, count: 12, expanded: new Set(), lastMonth: null };

// Last year, but only the months shown this year: January–August 2026 is
// compared with January–August 2025, not with the whole of 2025.
const upTo = (amounts) => amounts.slice(0, state.count).reduce((s, v) => s + v, 0);
function previousTotals() {
  const p = state.previous;
  const map = new Map();
  for (const side of [p.revenue, p.expenses]) {
    map.set(side === p.revenue ? 'revenue' : 'expenses', upTo(side.amounts));
    for (const g of side.groups) {
      map.set(`g${g.group}`, upTo(g.amounts));
      for (const a of g.accounts) map.set(a.account, upTo(a.amounts));
    }
  }
  return map;
}

// ---------- summary cards ----------
function renderSummary(before) {
  const c = state.current;
  const revenue = upTo(c.revenue.amounts);
  const expenses = upTo(c.expenses.amounts);
  const profit = revenue - expenses;
  const prevRevenue = before.get('revenue');
  const prevProfit = prevRevenue - before.get('expenses');
  const margin = revenue ? Math.round((profit / revenue) * 10000) / 100 : null;
  const prevMargin = prevRevenue ? Math.round((prevProfit / prevRevenue) * 10000) / 100 : null;
  const range = `${formatMonth(c.months[0], false)}–${formatMonth(c.months[state.count - 1])}`;
  const prevYear = c.year - 1;

  const card = (label, value, previous, unit, extraClass = '') => {
    const ch = changeOf(value, previous, unit);
    const show = (v) => (v === null ? '–' : unit === '%' ? `${v.toLocaleString('ro-RO')} %` : `${lei(v)} lei`);
    return el('div', { class: `card stat ${extraClass}` },
      el('span', { class: 'muted' }, label),
      el('strong', {}, show(value)),
      el('span', { class: 'note muted' },
        ch && ch.dir !== 'flat' && el('span', { class: `change ${ch.dir}` }, icon(ch.dir === 'up' ? 'arrowUp' : 'arrowDown'), ch.text),
        ` față de ${show(previous)} în ${prevYear}`));
  };
  $('summary').replaceChildren(
    card(`Venituri ${range}`, revenue, prevRevenue, 'RON'),
    card('Cheltuieli', expenses, before.get('expenses'), 'RON'),
    card(profit < 0 ? 'Pierdere' : 'Profit', profit, prevProfit, 'RON', profit < 0 ? 'danger' : ''),
    card('Marja netă', margin, prevMargin, '%'));
}

// ---------- chart ----------
function renderChart() {
  const c = state.current;
  const months = c.months.slice(0, state.count).map((month, i) => ({
    month, revenue: c.revenue.amounts[i], expenses: c.expenses.amounts[i], profit: c.profit[i],
  }));
  $('chart').replaceChildren(resultChart(months));
}

// ---------- the P&L table ----------
function amountCell(bani, ledger) {
  if (!bani) return el('td', { class: 'num zero' }, '–');
  const text = lei(bani);
  return el('td', { class: `num${bani < 0 ? ' negative-amount' : ''}`, title: `${formatLei(bani)} lei` },
    ledger ? el('button', { type: 'button', class: 'cell-link', onclick: ledger }, text) : text);
}
function changeCell(value, previous) {
  const ch = changeOf(value, previous, 'RON');
  return el('td', { class: 'num change-col' }, ch && ch.dir !== 'flat'
    ? el('span', { class: `change ${ch.dir}` }, icon(ch.dir === 'up' ? 'arrowUp' : 'arrowDown'), ch.text) : '–');
}
// One row = name + the shown months + total + last year + change.
function row(cls, name, amounts, previous, ledger = null) {
  const shown = amounts.slice(0, state.count);
  const total = shown.reduce((s, v) => s + v, 0);
  return el('tr', { class: cls },
    name,
    ...shown.map((v, i) => amountCell(v, ledger && (() => ledger(i)))),
    amountCell(total, ledger && (() => ledger(null))),
    el('td', { class: 'num muted prev-col' }, previous ? lei(previous) : '–'),
    changeCell(total, previous));
}

function renderTable(before) {
  const c = state.current;
  const months = c.months.slice(0, state.count);
  $('pnl-head').replaceChildren(el('tr', {},
    el('th', { class: 'name-col' }, 'Cont'),
    ...months.map((m) => el('th', { class: 'num' }, formatMonth(m, false))),
    el('th', { class: 'num' }, `Total ${c.year}`),
    // The subtitle says these are the same months; the header stays narrow.
    el('th', { class: 'num prev-col', title: `Aceleași luni din ${c.year - 1}` }, String(c.year - 1)),
    el('th', { class: 'num' }, 'Diferență')));

  const ledgerOf = (a) => (i) => {
    const from = i === null ? months[0] : months[i];
    const to = i === null ? months.at(-1) : months[i];
    openLedger({ firm, account: a.account, name: a.name, from: `${from}-01`, to: lastDayOf(to) });
  };
  const side = (title, data, key) => {
    const rows = [row('side-row', el('th', { scope: 'row' }, title), data.amounts, before.get(key))];
    for (const g of data.groups) {
      const open = state.expanded.has(g.group);
      const toggle = el('button', {
        type: 'button', class: 'group-toggle', 'aria-expanded': String(open),
        onclick: () => { if (open) state.expanded.delete(g.group); else state.expanded.add(g.group); render(); },
      }, icon('chevron'), el('span', { class: 'code' }, g.group), g.name);
      rows.push(row('group', el('th', { scope: 'row' }, toggle), g.amounts, before.get(`g${g.group}`)));
      if (open) {
        for (const a of g.accounts) {
          rows.push(row('account', el('th', { scope: 'row' }, el('span', { class: 'code' }, a.account), a.name ?? ''),
            a.amounts, before.get(a.account), ledgerOf(a)));
        }
      }
    }
    return el('tbody', {}, ...rows);
  };

  const prevProfit = before.get('revenue') - before.get('expenses');
  const margin = months.map((_, i) => (c.revenue.amounts[i] ? Math.round((c.profit[i] / c.revenue.amounts[i]) * 1000) / 10 : null));
  const revTotal = upTo(c.revenue.amounts);
  const profitTotal = upTo(c.profit);
  const pct = (v) => (v === null ? '–' : `${v.toLocaleString('ro-RO')} %`);
  const table = $('pnl-table');
  table.querySelectorAll('tbody').forEach((b) => b.remove());
  table.append(
    side('Venituri', c.revenue, 'revenue'),
    side('Cheltuieli', c.expenses, 'expenses'),
    el('tbody', { class: 'result' },
      row(profitTotal < 0 ? 'result-row loss' : 'result-row', el('th', { scope: 'row' }, 'Rezultat (profit / pierdere)'), c.profit, prevProfit),
      el('tr', { class: 'margin-row' }, el('th', { scope: 'row' }, 'Marja netă'),
        ...margin.map((m) => el('td', { class: 'num muted' }, pct(m))),
        el('td', { class: 'num' }, pct(revTotal ? Math.round((profitTotal / revTotal) * 1000) / 10 : null)),
        el('td', { class: 'num muted prev-col' }, pct(before.get('revenue') ? Math.round((prevProfit / before.get('revenue')) * 1000) / 10 : null)),
        el('td', {}))));

  const all = [...c.revenue.groups, ...c.expenses.groups];
  const allOpen = all.length > 0 && all.every((g) => state.expanded.has(g.group));
  $('expand').textContent = allOpen ? 'Închide toate grupele' : 'Deschide toate grupele';
  $('expand').setAttribute('aria-pressed', String(allOpen));
}

function render() {
  const before = previousTotals();
  renderSummary(before);
  renderChart();
  renderTable(before);
}

$('expand').addEventListener('click', () => {
  const c = state.current;
  const all = [...c.revenue.groups, ...c.expenses.groups].map((g) => g.group);
  const allOpen = all.every((g) => state.expanded.has(g));
  state.expanded = allOpen ? new Set() : new Set(all);
  render();
});

// ---------- year ----------
async function loadYear(year) {
  document.querySelector('main').classList.add('loading');
  try {
    const [current, previous] = await Promise.all([
      api(`/api/firms/${firm}/pnl/detail?year=${year}`),
      api(`/api/firms/${firm}/pnl/detail?year=${year - 1}`),
    ]);
    // The year still running is shown up to the last month with entries in Saga.
    state.count = String(year) === state.lastMonth.slice(0, 4) ? Number(state.lastMonth.slice(5)) : 12;
    Object.assign(state, { current, previous });
    const last = current.months[state.count - 1];
    $('subtitle').textContent = `${formatMonth(current.months[0])} – ${formatMonth(last)}, comparat cu aceleași luni din ${year - 1}.`;
    setShellPeriod({ from: `${year}-01-01`, to: lastDayOf(last) });
    render();
    status.textContent = '';
    status.classList.remove('error');
  } catch (err) {
    status.textContent = `Eroare: ${err.message}`;
    status.classList.add('error');
  } finally {
    document.querySelector('main').classList.remove('loading');
  }
}

// ---------- export / print ----------
$('export').addEventListener('click', () => {
  const c = state.current;
  if (!c) return;
  const months = c.months.slice(0, state.count);
  const line = (code, name, amounts) => [code, name, ...amounts.slice(0, state.count).map(csvMoney), csvMoney(upTo(amounts))];
  const rows = [['Cont', 'Denumire', ...months, `Total ${c.year}`]];
  for (const [title, data] of [['Venituri', c.revenue], ['Cheltuieli', c.expenses]]) {
    rows.push(line('', title, data.amounts));
    for (const g of data.groups) {
      rows.push(line(g.group, g.name, g.amounts));
      for (const a of g.accounts) rows.push(line(a.account, a.name ?? '', a.amounts));
    }
  }
  rows.push(line('', 'Rezultat', c.profit));
  downloadCsv(`${firm}-profit-pierdere-${c.year}.csv`, rows);
});
$('print').addEventListener('click', () => window.print());

// ---------- start ----------
async function start() {
  if (!firm) { status.textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'pnl' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Profit și pierdere – ${info.name || `Firma ${info.code}`}`;
    state.lastMonth = info.lastEntryDate.slice(0, 7);
    const lastYear = Number(state.lastMonth.slice(0, 4));
    const select = $('year');
    for (let y = lastYear; y > lastYear - 6; y--) select.append(new Option(String(y), String(y)));
    // From another page: ?year=, or the year a period ends in (?to=).
    const asked = params.get('year') ?? params.get('to')?.slice(0, 4);
    const year = asked && [...select.options].some((o) => o.value === asked) ? asked : String(lastYear);
    select.value = year;
    const onYear = (y) => {
      params.set('year', y);
      params.delete('from'); params.delete('to');
      history.replaceState(null, '', `?${params}`);
      state.expanded = new Set();
      loadYear(Number(y));
    };
    select.addEventListener('change', () => onYear(select.value));
    onYear(year);
  } catch (err) {
    status.textContent = `Eroare: ${err.message}`;
    status.classList.add('error');
  }
}
start();
