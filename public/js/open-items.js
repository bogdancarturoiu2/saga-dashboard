// What clients still owe and what the firm still owes its suppliers, by how
// late it is. Two views: one row per partner (where to call first) or one row
// per invoice (what exactly is open).

import { api, el, icon, formatDate, formatLei, csvMoney, downloadCsv } from './common.js';
import { mountShell } from './shell.js';
import { sortableTable } from './table.js';
import { periodPicker, periodLabel, periodPhrase, periodFromParams, periodToParams } from './period.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);

const BUCKETS = [
  ['current', 'Nescadent'], ['d1_30', '1–30 zile'], ['d31_60', '31–60 zile'],
  ['d61_90', '61–90 zile'], ['d90plus', 'Peste 90 de zile'],
];
const SIDE = {
  receivables: { partner: 'Client', ledger: '4111', owe: 'De încasat', file: 'de-incasat' },
  payables: { partner: 'Furnizor', ledger: '401', owe: 'De plătit', file: 'de-platit' },
};

let side = params.get('side') === 'payables' ? 'payables' : 'receivables';
let view = 'partners';
let bucket = null;          // clicking an aging tile narrows the list to it
let partner = params.get('partner'); // set from the partners page or by clicking a partner
let data = null;
// Period on the due date (what falls due when) or on the invoice date. Saga
// only knows what is unpaid today, so this narrows today's list; it cannot
// show what was unpaid at some past date.
let range = periodFromParams(params);
let by = params.get('by') === 'date' ? 'date' : 'due';
const today = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time
const filtered = () => Boolean(range.from || range.to);
const sorts = { partners: { key: 'overdue', dir: -1 }, items: { key: 'daysLate', dir: -1 } };

const children = (...items) => items.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
const lei = (bani) => el('td', { class: `num${bani === 0 ? ' zero' : ''}` }, formatLei(bani));
const leiText = (bani) => `${formatLei(bani)} lei`;

// Lateness as state: icon + words, never color alone.
function latePill(days) {
  if (days <= 0) return el('span', { class: 'muted' }, days === 0 ? 'scadent azi' : `în ${-days} zile`);
  const level = days > 90 ? 'bad' : days > 30 ? 'warning' : 'unknown';
  return el('span', { class: `pill ${level}` }, icon(level === 'unknown' ? 'info' : level), `${days} ${days === 1 ? 'zi' : 'zile'}`);
}

function matchesSearch(text) {
  const query = $('search').value.trim().toLowerCase();
  return !query || text.some((t) => (t ?? '').toLowerCase().includes(query));
}

function renderReconciliation() {
  const r = data.reconciliation;
  const s = SIDE[side];
  // Saga's per-invoice "unpaid" is only right when payments were matched to
  // invoices; the partner accounts are always right. Say when they disagree.
  // The check is on every open invoice: the ledger cannot be split by period.
  const scope = filtered() ? ' (toate facturile deschise, nu doar cele din perioadă)' : '';
  $('reconciliation').replaceChildren(r.matches
    ? el('p', { class: 'muted check-line' }, icon('good'),
      `Total pe facturi${scope} ${leiText(r.invoices)}, sold în contabilitate (${s.ledger}) ${leiText(r.ledger)}: se potrivesc.`)
    : el('div', { class: 'alert-item warning' }, icon('warning'), el('div', {},
      el('strong', {}, `Facturile arată ${leiText(r.invoices)} neachitat, dar contabilitatea (${s.ledger}) arată ${leiText(r.ledger)}.`),
      el('p', {}, 'Probabil unele plăți sau compensări au fost înregistrate prin note contabile, fără să fie legate de facturi în Saga. Pentru sume sigure, uită-te la coloana „Sold în contabilitate” din vederea pe parteneri.'))));
}

function renderBuckets() {
  const total = data.totals.unpaid;
  $('buckets').replaceChildren(...children(
    el('div', { class: 'card aging-tile total' }, el('span', {}, `Total ${SIDE[side].owe.toLowerCase()}${filtered() ? `, ${periodLabel(range)}` : ''}`), el('strong', {}, leiText(total)),
      el('span', { class: 'muted' }, `${data.totals.documents} facturi, din care restant ${leiText(data.totals.overdue)}`)),
    BUCKETS.map(([key, label]) => el('button', {
      type: 'button', class: `card aging-tile ${key}`, 'aria-pressed': String(bucket === key),
      onclick: () => { bucket = bucket === key ? null : key; view = 'items'; render(); },
    }, el('span', {}, label), el('strong', {}, leiText(data.buckets[key])),
    // The bar shows each bucket's share of the total at a glance.
    el('span', { class: 'bar', 'aria-hidden': 'true' }, el('span', { style: `width:${total > 0 ? Math.max(0, (data.buckets[key] / total) * 100) : 0}%` }))))));
}

function partnerColumns() {
  // With a period, "unpaid" is only the period's part: comparing it with the
  // whole ledger balance would flag every partner, so the check is off then.
  const differs = (p) => !filtered() && p.ledgerBalance !== null && Math.abs(p.ledgerBalance - p.unpaid) > 100;
  return [
    { key: 'name', title: SIDE[side].partner, value: (p) => p.name ?? '', cell: (p) => el('td', {},
      el('strong', {}, p.name ?? '–'), el('span', { class: 'muted sub' }, p.cui ? `CUI ${p.cui}` : 'fără CUI')) },
    { key: 'documents', title: 'Facturi', numeric: true, value: (p) => p.documents, cell: (p) => el('td', { class: 'num' }, String(p.documents)) },
    { key: 'unpaid', title: 'Neachitat', numeric: true, value: (p) => p.unpaid, cell: (p) => lei(p.unpaid) },
    { key: 'overdue', title: 'Din care restant', numeric: true, value: (p) => p.overdue, cell: (p) => lei(p.overdue) },
    { key: 'maxDaysLate', title: 'Cea mai veche', numeric: true, value: (p) => p.maxDaysLate, cell: (p) => el('td', {}, latePill(p.maxDaysLate)) },
    { key: 'ledgerBalance', title: 'Sold în contabilitate', numeric: true, value: (p) => p.ledgerBalance,
      cell: (p) => el('td', { class: `num${differs(p) ? ' differs' : ''}`, title: differs(p) ? 'Diferă de totalul pe facturi' : null },
      p.ledgerBalance === null ? '–' : formatLei(p.ledgerBalance)) },
  ];
}

function itemColumns() {
  return [
    { key: 'partnerName', title: SIDE[side].partner, value: (i) => i.partnerName ?? '', cell: (i) => el('td', {}, i.partnerName ?? '–') },
    { key: 'number', title: 'Număr', value: (i) => i.number ?? '', cell: (i) => el('td', {}, i.number ?? '') },
    { key: 'date', title: 'Data', value: (i) => i.date, cell: (i) => el('td', {}, formatDate(i.date)) },
    { key: 'dueDate', title: 'Scadența', value: (i) => i.dueDate ?? i.date, cell: (i) => el('td', {}, formatDate(i.dueDate ?? i.date)) },
    { key: 'daysLate', title: 'Întârziere', numeric: true, value: (i) => i.daysLate, cell: (i) => el('td', {}, latePill(i.daysLate)) },
    { key: 'total', title: 'Total factură', numeric: true, value: (i) => i.total, cell: (i) => lei(i.total) },
    { key: 'unpaid', title: 'Rest de plată', numeric: true, value: (i) => i.unpaid, cell: (i) => lei(i.unpaid) },
  ];
}

function visibleItems() {
  return data.items.filter((i) => (!bucket || i.bucket === bucket) && (!partner || (i.partnerCode ?? i.partnerName) === partner)
    && matchesSearch([i.partnerName, i.partnerCui, i.number]));
}

function render() {
  for (const b of document.querySelectorAll('[data-side]')) b.setAttribute('aria-pressed', String(b.dataset.side === side));
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  renderReconciliation();
  renderBuckets();

  const chip = (label, clear) => el('button', { type: 'button', class: 'chip', onclick: clear, title: 'Scoate filtrul' }, label, icon('close'));
  $('active-filters').replaceChildren(...children(
    bucket && chip(BUCKETS.find(([k]) => k === bucket)[1], () => { bucket = null; render(); }),
    partner && chip(data.partners.find((p) => (p.code ?? p.name) === partner)?.name ?? partner, () => { partner = null; render(); })));

  const onSort = (s) => { sorts[view] = s; render(); };
  if (view === 'partners') {
    const rows = data.partners.filter((p) => matchesSearch([p.name, p.cui]));
    $('table').replaceChildren(sortableTable({
      columns: partnerColumns(), rows, sort: sorts.partners, onSort, empty: 'Nimic neachitat.',
      // Clicking a partner shows its invoices.
      rowAttrs: (p) => ({ class: 'clickable', onclick: () => { partner = p.code ?? p.name; view = 'items'; render(); } }),
    }));
  } else {
    const rows = visibleItems();
    $('table').replaceChildren(sortableTable({
      columns: itemColumns(), rows, sort: sorts.items, onSort, empty: 'Nicio factură neachitată pentru filtrele alese.',
      foot: el('tfoot', {}, el('tr', {}, el('td', { colspan: 6 }, `Total (${rows.length} facturi)`), lei(rows.reduce((s, i) => s + i.unpaid, 0)))),
    }));
  }
}

async function load() {
  params.set('side', side);
  periodToParams(params, range);
  if (filtered() && by === 'date') params.set('by', 'date'); else params.delete('by');
  history.replaceState(null, '', `?${params}`);
  $('by-wrap').hidden = !filtered();
  const query = new URLSearchParams({ by });
  periodToParams(query, range);
  $('table').classList.add('loading');
  try {
    data = await api(`/api/firms/${firm}/open-items/${side}?${query}`);
    const which = side === 'receivables' ? 'neîncasate de la clienți' : 'neplătite către furnizori';
    const when = filtered() ? ` cu ${by === 'due' ? 'scadența' : 'data facturii'} ${periodPhrase(range)}` : '';
    $('subtitle').textContent = `Facturile ${which}${when}. Întârzierile sunt calculate la ${formatDate(data.today)}.`;
    render();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  } finally {
    $('table').classList.remove('loading');
  }
}

for (const b of document.querySelectorAll('[data-side]')) b.addEventListener('click', () => { side = b.dataset.side; bucket = null; partner = null; load(); });
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { view = b.dataset.view; render(); });
$('search').addEventListener('input', () => { if (data) render(); });
$('by').addEventListener('change', () => { by = $('by').value; bucket = null; load(); });
$('print').addEventListener('click', () => window.print());
$('export').addEventListener('click', () => {
  if (!data) return;
  const s = SIDE[side];
  downloadCsv(`${s.file}-${firm}-${data.today}${filtered() ? `-${range.from ?? 'inceput'}-${range.to ?? 'sfarsit'}` : ''}.csv`, view === 'partners'
    ? [[s.partner, 'CUI', 'Facturi', 'Neachitat', 'Din care restant', 'Cea mai veche (zile)', 'Sold în contabilitate'],
      ...data.partners.map((p) => [p.name ?? '', p.cui ?? '', p.documents, csvMoney(p.unpaid), csvMoney(p.overdue), p.maxDaysLate,
        p.ledgerBalance === null ? '' : csvMoney(p.ledgerBalance)])]
    : [[s.partner, 'CUI', 'Număr', 'Data', 'Scadența', 'Zile întârziere', 'Total factură', 'Rest de plată'],
      ...visibleItems().map((i) => [i.partnerName ?? '', i.partnerCui ?? '', i.number ?? '', i.date, i.dueDate ?? i.date, i.daysLate,
        csvMoney(i.total), csvMoney(i.unpaid)])]);
});

async function start() {
  if (!firm) { $('status').textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'open-items' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Scadențe – ${info.name || firm}`;
    if (partner) view = 'items';
    $('by').value = by;
    $('period').replaceChildren(periodPicker({
      ref: today,
      choices: ['all', 'overdue', 'month', 'next30', 'next-month', 'prev-month', 'quarter', 'year', 'prev-year'],
      value: range,
      // A new period starts unfiltered by aging bucket: the old one may be empty now.
      onChange: (next, id) => {
        range = next;
        bucket = null;
        // "Restante" only makes sense on the due date.
        if (id === 'overdue') { by = 'due'; $('by').value = 'due'; }
        load();
      },
    }));
    await load();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}
start();
