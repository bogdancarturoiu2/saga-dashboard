// Declarations of the last 12 months with Saga's amounts and due dates.

import { api, el, icon, help, formatDate, formatLei, formatPeriod, FORM_NAMES, declarationPill } from './common.js';
import { mountShell } from './shell.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);

function fail(target, err) {
  target.textContent = `Eroare: ${err.message}`;
  target.classList.add('error');
}

// ---------- declarations ----------
async function loadCalendar() {
  try {
    const { items } = await api(`/api/firms/${firm}/calendar`);
    $('calendar').replaceChildren(el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Declarație'), el('th', {}, 'Perioada'), el('th', {}, 'Termen'),
        el('th', { class: 'num' }, 'De plată'), el('th', {}, 'Stare', help('declarationStatus')))),
      el('tbody', {}, items.length ? items.map((c) => el('tr', {},
        el('td', {}, FORM_NAMES[c.form] ?? c.form),
        el('td', {}, formatPeriod(c.period, c.quarterly)),
        el('td', {}, formatDate(c.dueDate)),
        el('td', { class: 'num' }, c.amount === null ? '–' : c.lines.length
          ? el('details', { class: 'lines' }, el('summary', {}, `${formatLei(c.amount)} lei`),
            el('ul', {}, c.lines.map((l) => el('li', {}, el('span', {}, l.name), el('strong', {}, formatLei(l.amount))))))
          : `${formatLei(c.amount)} lei`),
        el('td', {}, declarationPill(c.status)))) : el('tr', {}, el('td', { colspan: 5, class: 'muted' }, 'Nicio declarație în ultimele 12 luni.'))),
    ));
  } catch (err) {
    fail($('calendar'), err);
  }
}


// ---------- D300 against the ledger ----------
let returns = [];
let onlyDiffering = false;
const LIMIT = 12;
let showAll = false;

function amountCell(r) {
  // The form's figure, and when it differs, what the books say and by how much.
  return el('td', { class: `num${r.level === 'warning' ? ' differs' : ''}` },
    r.d300 ? formatLei(r.d300) : '–',
    r.level === 'warning' && el('span', { class: 'sub' }, `în conturi ${formatLei(r.ledger)} (dif. ${formatLei(r.difference)})`),
    r.level === 'good' && r.journalDiffers && el('span', { class: 'sub muted', title: 'Jurnalul perioadei nu include TVA exigibilă la încasare sau corecțiile prin note.' },
      `jurnal ${formatLei(r.journal)}`));
}

function renderReturns() {
  const differing = returns.filter((r) => r.level !== 'good').length;
  $('vat-filter').replaceChildren(...[[false, 'Toate', returns.length], [true, 'Cu diferențe', differing]].map(([value, label, n]) =>
    el('button', { type: 'button', 'aria-pressed': String(onlyDiffering === value), onclick: () => { onlyDiffering = value; renderReturns(); } },
      label, el('span', { class: 'count' }, String(n)))));
  const list = returns.filter((r) => !onlyDiffering || r.level !== 'good');
  const shown = showAll || onlyDiffering ? list : list.slice(0, LIMIT);
  const byId = (r, id) => r.rows.find((x) => x.id === id);
  $('vat-table').replaceChildren(el('table', { class: 'vat-return-table' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Perioada'), el('th', { class: 'num' }, 'TVA colectată', help('vatCollected')), el('th', { class: 'num' }, 'TVA deductibilă', help('vatDeductible')),
      el('th', { class: 'num' }, 'De plată', help('vatPayable')), el('th', { class: 'num' }, 'De recuperat', help('vatRefundable')), el('th', {}, 'Stare'))),
    el('tbody', {}, shown.length ? shown.map((r) => el('tr', {},
      el('td', {}, formatPeriod(r.period, r.months === 3)),
      amountCell(byId(r, 'collected')), amountCell(byId(r, 'deductible')),
      amountCell(byId(r, 'payable')), amountCell(byId(r, 'refundable')),
      el('td', {}, r.level === 'good'
        ? el('span', { class: 'pill good' }, icon('good'), 'Se potrivește')
        : el('span', { class: 'pill warning' }, icon('warning'), 'Diferență'))))
      : el('tr', {}, el('td', { colspan: 6, class: 'muted' }, returns.length ? 'Niciun decont cu diferențe.' : 'Niciun D300 generat în Saga pentru această firmă.'))),
    !showAll && !onlyDiffering && list.length > LIMIT && el('tfoot', {}, el('tr', {}, el('td', { colspan: 6 },
      el('button', { type: 'button', class: 'link', onclick: () => { showAll = true; renderReturns(); } }, `Arată toate cele ${list.length} deconturi`))))));
}

async function loadReturns() {
  try {
    returns = (await api(`/api/firms/${firm}/vat-returns`)).returns;
    // Firms that are not VAT payers have no D300: the section would only say so.
    $('vat-returns').hidden = returns.length === 0;
    renderReturns();
  } catch (err) {
    fail($('vat-table'), err);
  }
}

async function start() {
  if (!firm) { $('status').textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'declarations' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Declarații – ${info.name || firm}`;
    await Promise.all([loadCalendar(), loadReturns()]);
    // From the month-close page ("Vezi comparația completă"): land on the D300 table.
    if (location.hash === '#vat-returns') $('vat-returns').scrollIntoView();
  } catch (err) {
    fail($('status'), err);
  }
}
start();
