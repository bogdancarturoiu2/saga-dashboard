// Cash-flow page ("Cash-flow estimat"): today's bank and cash desk, plus what clients should
// pay and what the firm must pay, day by day, over 30 / 60 / 90 days.

import { api, el, icon, help, formatDate, formatLei, csvMoney, downloadCsv } from './common.js';
import { mountShell } from './shell.js';
import { cashChart } from './charts.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);

let days = [30, 60, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 90;
let show = 'all';
let data = null;
const leiText = (bani) => `${formatLei(bani)} lei`;
const SOURCE = { client: ['Încasare', 'good'], supplier: ['Plată', 'unknown'], tax: ['Taxe', 'warning'] };

function renderNotes() {
  const notes = [];
  // A forecast is only as good as the invoices' "unpaid" in Saga.
  const unreliable = Object.entries(data.reliable).filter(([, ok]) => !ok).map(([side]) => (side === 'receivables' ? 'clienți' : 'furnizori'));
  if (unreliable.length) {
    notes.push(el('div', { class: 'alert-item warning' }, icon('warning'), el('div', {},
      el('strong', {}, `Facturile neachitate de la ${unreliable.join(' și ')} nu se potrivesc cu contabilitatea.`),
      el('p', {}, 'Plățile par înregistrate prin note contabile, fără legătură cu facturile. Prognoza de mai jos poate număra bani deja încasați sau plătiți.'))));
  }
  const daysOld = Math.round((Date.parse(data.today) - Date.parse(data.cashDate)) / 86_400_000);
  if (daysOld > 7) {
    notes.push(el('p', { class: 'muted check-line' }, icon('info'),
      `Soldul de pornire e cel din Saga la ${formatDate(data.cashDate)} (acum ${daysOld} de zile). Ce s-a încasat sau plătit după nu e încă în Saga.`));
  }
  $('notes').replaceChildren(...notes);
}

function renderSummary() {
  const stat = (label, term, value, note, cls = '') => el('div', { class: `card stat ${cls}` },
    el('span', { class: 'muted' }, label, help(term)), el('strong', {}, value), note && el('span', { class: 'muted note' }, note));
  const bank = data.cash.accounts.filter((a) => a.account.startsWith('512')).reduce((s, a) => s + a.balance, 0);
  const desk = data.cash.total - bank;
  const sum = (list) => list.reduce((s, m) => s + m.amount, 0);
  const taxes = sum(data.movements.filter((m) => m.source === 'tax'));
  const lateOut = sum(data.movements.filter((m) => m.type === 'out' && m.late));
  const low = data.lowest;
  $('summary').replaceChildren(
    stat('Disponibil azi', 'cashNow', leiText(data.cash.total), `bancă ${leiText(bank)} · casă ${leiText(desk)}`),
    stat('Încasări așteptate', 'cashIn', `+ ${leiText(data.totals.in)}`, data.lateClientsLeftOut.amount
      ? `fără ${leiText(data.lateClientsLeftOut.amount)} restanțe` : 'de la clienți, la scadență'),
    stat('Plăți de făcut', 'cashOut', `− ${leiText(data.totals.out)}`, [
      lateOut && `${leiText(lateOut)} restanțe, puse azi`, taxes && `taxe ${leiText(taxes)}`,
    ].filter(Boolean).join(' · ') || 'către furnizori, la scadență'),
    // The number that matters: will the balance dip below zero, and when.
    stat('Cel mai mic sold', 'cashLowest', leiText(low.balance), low.balance < 0 ? `pe ${formatDate(low.date)}: lipsesc bani` : `pe ${formatDate(low.date)}`,
      low.balance < 0 ? 'danger' : ''),
    stat(`Sold estimat la ${formatDate(data.until)}`, 'cashEnd', leiText(data.totals.end), `peste ${data.days} de zile`));
}

function renderTable() {
  // Running balance after each movement, in date order.
  let balance = data.cash.total;
  const rows = data.movements.map((m) => {
    balance += m.type === 'in' ? m.amount : -m.amount;
    return { ...m, after: balance };
  }).filter((m) => show === 'all' || m.type === show);
  $('table').replaceChildren(el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Data'), el('th', {}, 'Tip'), el('th', {}, 'Partener'),
      el('th', {}, 'Factură'), el('th', {}, 'Scadența'), el('th', { class: 'num' }, 'Suma'), el('th', { class: 'num' }, 'Sold după', help('cashAfter')))),
    el('tbody', {}, rows.length ? rows.map((m) => el('tr', {},
      el('td', {}, formatDate(m.date)),
      el('td', {}, el('span', { class: `pill ${SOURCE[m.source][1]}` }, SOURCE[m.source][0])),
      el('td', {}, m.name ?? '–'),
      el('td', {}, m.number ?? ''),
      el('td', {}, formatDate(m.dueDate), m.late && el('span', { class: 'tag' }, 'restantă')),
      el('td', { class: `num ${m.type}` }, `${m.type === 'in' ? '+' : '−'} ${formatLei(m.amount)}`),
      el('td', { class: `num${m.after < 0 ? ' negative' : ''}` }, formatLei(m.after))))
      : el('tr', {}, el('td', { colspan: 7, class: 'muted' }, 'Nimic de încasat sau de plătit în această perioadă.')))));
}

function render() {
  for (const b of document.querySelectorAll('[data-days]')) b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days));
  for (const b of document.querySelectorAll('[data-show]')) b.setAttribute('aria-pressed', String(b.dataset.show === show));
  renderNotes();
  renderSummary();
  $('chart-title').textContent = `Sold estimat, ${formatDate(data.today)} – ${formatDate(data.until)}`;
  $('chart-note').textContent = `${data.movements.length} încasări și plăți`;
  $('chart').replaceChildren(cashChart(data.series, data.lowest, data.cash.total));
  renderTable();
}

async function load() {
  params.set('days', days);
  if ($('late-clients').checked) params.set('lateClients', 'today'); else params.delete('lateClients');
  history.replaceState(null, '', `?${params}`);
  $('chart').classList.add('loading');
  try {
    data = await api(`/api/firms/${firm}/cash-forecast?days=${days}&lateClients=${$('late-clients').checked ? 'today' : 'exclude'}`);
    $('status').textContent = '';
    render();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  } finally {
    $('chart').classList.remove('loading');
  }
}

for (const b of document.querySelectorAll('[data-days]')) b.addEventListener('click', () => { days = Number(b.dataset.days); load(); });
for (const b of document.querySelectorAll('[data-show]')) b.addEventListener('click', () => { show = b.dataset.show; render(); });
$('late-clients').addEventListener('change', load);
$('print').addEventListener('click', () => window.print());
$('export').addEventListener('click', () => {
  if (!data) return;
  let balance = data.cash.total;
  downloadCsv(`cash-flow-${firm}-${data.today}-${data.until}.csv`, [
    ['Data', 'Tip', 'Partener', 'Factură', 'Scadența', 'Restantă', 'Încasare', 'Plată', 'Sold după'],
    ['', 'Sold de pornire', '', '', '', '', '', '', csvMoney(balance)],
    ...data.movements.map((m) => {
      balance += m.type === 'in' ? m.amount : -m.amount;
      return [m.date, SOURCE[m.source][0], m.name ?? '', m.number ?? '', m.dueDate, m.late ? 'da' : '',
        m.type === 'in' ? csvMoney(m.amount) : '', m.type === 'out' ? csvMoney(m.amount) : '', csvMoney(balance)];
    }),
  ]);
});

async function start() {
  if (!firm) { $('status').textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'cash' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Cash-flow estimat – ${info.name || firm}`;
    $('late-clients').checked = params.get('lateClients') === 'today';
    await load();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}
start();
