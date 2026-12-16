// Received e-Factura invoices of one firm: filter, totals, PDF per invoice.
// The list comes in once (a few thousand rows at most) and is filtered here,
// so typing in the search box needs no round trip to the server.

import { api, el, icon, formatDate, formatLei, csvMoney, downloadCsv } from './common.js';
import { mountShell } from './shell.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);

// Drawing 900 rows at once makes typing feel slow; show a page, then more on request.
const PAGE = 100;
let shown = PAGE;
let invoices = [];

// Whether Saga has the invoice in its purchase journal (see accounting/invoice-check.js).
const SAGA_STATUS = {
  booked: ['good', 'good', 'În Saga'],
  probable: ['unknown', 'info', 'De confirmat'],
  new: ['unknown', 'info', 'De introdus'],
  missing: ['warning', 'warning', 'Nu e în Saga'],
};
function sagaPill({ status, match }) {
  const [level, iconName, label] = SAGA_STATUS[status];
  const title = match
    ? `În Saga: nr. ${match.number} din ${formatDate(match.date)}, ${formatLei(match.total)} lei`
    : status === 'new' ? 'Primită după ultima intrare din Saga' : 'Nu am găsit-o în jurnalul de cumpărări';
  return el('span', { class: `pill ${level}`, title }, icon(iconName), label);
}
let statusFilter = params.get('status') ?? '';

const CREDIT_NOTE = '381';
// Suppliers cancel an invoice in two ways: a 380 invoice with negative amounts
// (most of what we see) or a 381 credit note whose amounts are positive.
// Both must lower the totals, so 381 amounts are flipped.
const signed = (i, key) => (i.typeCode === CREDIT_NOTE ? -Math.abs(i[key] ?? 0) : i[key] ?? 0);
const isStorno = (i) => signed(i, 'total') < 0;

function filtered() {
  const query = $('search').value.trim().toLowerCase();
  const from = $('from').value;
  const to = $('to').value;
  return invoices.filter((i) =>
    (!statusFilter || i.saga.status === statusFilter) &&
    (!from || i.issueDate >= from) && (!to || i.issueDate <= to) &&
    (!query || [i.supplierName, i.supplierCui, i.number].some((v) => (v ?? '').toLowerCase().includes(query))));
}

function render() {
  const rows = filtered();
  const sum = (key) => rows.reduce((s, i) => s + signed(i, key), 0);
  const tile = (label, value) => el('div', {}, el('span', {}, label), el('strong', {}, value));
  $('summary').replaceChildren(
    tile('Facturi', String(rows.length)),
    tile('Furnizori', String(new Set(rows.map((i) => i.supplierCui)).size)),
    tile('Fără TVA', `${formatLei(sum('net'))} lei`),
    tile('TVA', `${formatLei(sum('vat'))} lei`),
    tile('Total', `${formatLei(sum('total'))} lei`));

  const url = (i, kind, download) => `/api/firms/${firm}/invoices/${i.id}/${kind}${download ? '?download=1' : ''}`;
  const money = (bani, currency) => el('td', { class: 'num' }, formatLei(bani ?? 0), currency && currency !== 'RON' ? ` ${currency}` : '');
  const body = rows.slice(0, shown).map((i) => el('tr', {},
    el('td', {}, formatDate(i.issueDate)),
    el('td', {}, i.supplierName ?? '', isStorno(i) && el('span', { class: 'tag' }, 'storno')),
    el('td', { class: 'muted' }, i.supplierCui ?? ''),
    el('td', {}, i.number ?? ''),
    money(signed(i, 'net'), i.currency), money(signed(i, 'vat'), i.currency), money(signed(i, 'total'), i.currency),
    el('td', {}, sagaPill(i.saga)),
    el('td', { class: 'actions' },
      // target=_blank: the PDF opens in a new tab and this filtered list stays as it was.
      el('a', { class: 'link-button', href: url(i, 'pdf'), target: '_blank', rel: 'noopener', title: i.savedPdf ? 'PDF salvat de Saga' : 'PDF generat de ANAF' }, 'PDF'),
      el('a', { class: 'link-button', href: url(i, 'pdf', true), title: 'Descarcă PDF' }, '↓'),
      i.hasZip && el('a', { class: 'link-button quiet', href: url(i, 'zip', true), title: 'Arhiva originală ANAF (XML + semnătură)' }, 'ZIP'))));

  $('invoices').replaceChildren(el('table', {},
    el('thead', {}, el('tr', {},
      el('th', {}, 'Data'), el('th', {}, 'Furnizor'), el('th', {}, 'CUI'), el('th', {}, 'Număr'),
      el('th', { class: 'num' }, 'Fără TVA'), el('th', { class: 'num' }, 'TVA'), el('th', { class: 'num' }, 'Total'), el('th', {}, 'În Saga'), el('th', {}, ''))),
    el('tbody', {}, body.length ? body : el('tr', {}, el('td', { colspan: 9, class: 'muted' }, 'Nicio factură nu se potrivește filtrelor.')))));
  $('more').hidden = rows.length <= shown;
  $('more').textContent = `Arată mai multe (${rows.length - shown} rămase)`;
}

const reset = () => { shown = PAGE; render(); };
function setStatusFilter(value) {
  statusFilter = value;
  for (const b of document.querySelectorAll('[data-status]')) b.setAttribute('aria-pressed', String(b.dataset.status === value));
  // In the address too, so the link from an alert opens the filtered list.
  if (value) params.set('status', value); else params.delete('status');
  history.replaceState(null, '', `?${params}`);
  reset();
}
for (const b of document.querySelectorAll('[data-status]')) b.addEventListener('click', () => setStatusFilter(b.dataset.status));
setStatusFilter(statusFilter);
for (const id of ['search', 'from', 'to']) $(id).addEventListener('input', reset);
$('more').addEventListener('click', () => { shown += PAGE; render(); });

$('export').addEventListener('click', () => downloadCsv(`facturi-primite-${firm}.csv`, [
  ['Data', 'Scadență', 'Furnizor', 'CUI', 'Număr', 'Tip', 'Monedă', 'Fără TVA', 'TVA', 'Total', 'În Saga'],
  ...filtered().map((i) => [i.issueDate, i.dueDate ?? '', i.supplierName ?? '', i.supplierCui ?? '', i.number ?? '',
    isStorno(i) ? 'storno' : 'factură', i.currency ?? '', csvMoney(signed(i, 'net')), csvMoney(signed(i, 'vat')), csvMoney(signed(i, 'total')), SAGA_STATUS[i.saga.status][2]]),
]));

async function start() {
  if (!firm) { $('status').textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const [info, list, folder] = await Promise.all([mountShell({ firm, active: 'invoices' }),
      api(`/api/firms/${firm}/invoices`), api(`/api/firms/${firm}/invoices/folder`)]);
    const name = info?.name || `Firma ${firm}`;
    document.title = `Facturi primite (SPV) – ${name}`;
    invoices = list;
    // An empty list has two very different causes: say which one it is.
    if (folder.known && !folder.found) {
      $('status').textContent = `Nu găsesc folderul în care Saga salvează facturile din SPV (am căutat în ${folder.searchedIn}). `
        + 'Cine a instalat aplicația poate indica folderul (EFACTURA_DIR), apoi „Actualizează din Saga”.';
      $('status').classList.add('error');
    } else if (!list.length) {
      $('status').textContent = 'Saga nu a descărcat nicio factură primită pentru această firmă.';
    }
    render();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}
start();
