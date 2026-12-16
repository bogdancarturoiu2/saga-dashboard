// Every client or supplier of a firm with its figures: sales or purchases in
// the chosen period (and its share of the total), all-time activity, what is
// unpaid or overdue, and the balance of its own account in the ledger.

import { api, el, icon, formatDate, formatLei, formatValue, csvMoney, downloadCsv } from './common.js';
import { mountShell, setShellPeriod } from './shell.js';
import { sortableTable } from './table.js';
import { openLedger } from './ledger-drawer.js';
import { periodPicker, periodLabel, periodPhrase, periodFromParams, periodToParams } from './period.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);

const KIND = {
  clients: { one: 'Client', side: 'receivables', owe: 'De încasat', file: 'clienti' },
  suppliers: { one: 'Furnizor', side: 'payables', owe: 'De plătit', file: 'furnizori' },
};
let kind = params.get('kind') === 'suppliers' ? 'suppliers' : 'clients';
let data = null;
let sort = { key: 'total', dir: -1 };
let lastDate = null;   // last imported day: periods are counted from it
let range = null;      // { from, to } on screen; null ends mean open-ended
let anaf = null; // last ANAF check of this firm's suppliers: Map(code -> supplier status)

const ANAF_ICON = { good: 'good', info: 'info', warning: 'warning', bad: 'bad', unknown: 'unknown' };
function anafCell(p) {
  const s = anaf?.get(p.code);
  if (!s) return el('td', { class: 'muted' }, '–');
  const a = s.assessment;
  return el('td', { class: 'anaf' },
    el('span', { class: `pill ${a.level === 'info' ? 'unknown' : a.level}`, title: a.detail ?? '' }, icon(ANAF_ICON[a.level]), a.label),
    // Problems are spelled out, not hidden in a tooltip.
    (a.level === 'bad' || a.level === 'warning') && a.detail && el('span', { class: 'muted sub' }, a.detail));
}
const ANAF_RANK = { bad: 0, warning: 1, info: 2, unknown: 3, good: 4 };

function renderAnafBar() {
  $('anaf-bar').hidden = kind !== 'suppliers';
  if (kind !== 'suppliers' || !anaf) return;
  const list = [...anaf.values()];
  const count = (...labels) => list.filter((s) => labels.includes(s.assessment.label)).length;
  const vatProblems = list.filter((s) => s.assessment.level === 'bad').length;
  const checked = list.filter((s) => s.checkedOn).map((s) => s.checkedOn).sort();
  $('anaf-status').textContent = checked.length
    ? `Verificat la ${formatDate(checked[0])}: ${vatProblems ? `${vatProblems} cu probleme de TVA, ` : 'nicio problemă de TVA; '}`
      + `${count('Inactiv', 'Radiat')} inactivi sau radiați, ${count('Neplătitor de TVA')} neplătitori de TVA cu TVA pe facturi, `
      + `${count('TVA la încasare')} cu TVA la încasare, ${count('Nu mai funcționează')} închiși sau fuzionați.`
      + (list.some((s) => s.checkable && !s.checkedOn) ? ' Unii furnizori noi nu au fost verificați încă.' : '')
    : 'Furnizorii nu au fost verificați încă. Se trimit la ANAF doar CUI-urile lor (date publice).';
}

async function loadAnaf() {
  if (kind !== 'suppliers') return;
  const r = await api(`/api/firms/${firm}/suppliers/anaf`).catch(() => null);
  anaf = r ? new Map(r.suppliers.map((s) => [s.code, s])) : null;
}

const lei = (bani) => el('td', { class: `num${bani === 0 ? ' zero' : ''}` }, formatLei(bani));
const pct = (share) => `${(share * 100).toLocaleString('ro-RO', { maximumFractionDigits: 1 })} %`;

// Short enough for a column title ("Total 2026", "Total martie 2026"); a
// custom range is spelled out in the cards above instead.
const shortLabel = () => {
  if (!range.from && !range.to) return '';
  const l = periodLabel(range);
  return l.length <= 16 ? l : 'în perioadă';
};

// The partner's statement (fișa) opens here, in a side panel, on the period
// on screen. A supplier last used in 2021 has nothing in 2026: then, and for
// "all time", it opens on the partner's own years.
function statementPeriod(p) {
  const own = p.firstDate
    ? { from: `${p.firstDate.slice(0, 4)}-01-01`, to: `${p.lastDate.slice(0, 4)}-12-31` }
    : { from: `${lastDate.slice(0, 4)}-01-01`, to: lastDate };
  if (p.documents === 0 && p.firstDate) return own;
  const to = range.to && range.to < lastDate ? range.to : lastDate;
  return { from: range.from ?? own.from, to };
}

function columns() {
  const label = shortLabel();
  const ledgerLink = (p) => el('button', {
    type: 'button', class: 'link', title: `Fișa contului ${p.account}`,
    onclick: () => openLedger({ firm, account: p.account, name: p.name, ...statementPeriod(p) }),
  }, formatLei(p.ledgerBalance));
  const openLink = (p, bani) => (bani ? el('a', { href: `/open-items.html?${new URLSearchParams({ firm, side: KIND[kind].side, partner: p.code })}` }, formatLei(bani)) : formatLei(0));
  return [
    { key: 'name', title: KIND[kind].one, value: (p) => p.name ?? '', cell: (p) => el('td', {},
      el('strong', {}, p.name ?? '–'), el('span', { class: 'muted sub' }, p.cui ? `CUI ${p.cui}` : 'fără CUI / persoană fizică')) },
    kind === 'suppliers' && { key: 'anaf', title: 'ANAF', value: (p) => ANAF_RANK[anaf?.get(p.code)?.assessment.level ?? 'unknown'], cell: anafCell },
    { key: 'documents', title: `Documente ${label}`.trim(), numeric: true, value: (p) => p.documents, cell: (p) => el('td', { class: 'num' }, String(p.documents)) },
    { key: 'total', title: `Total ${label}`.trim(), numeric: true, value: (p) => p.total, cell: (p) => lei(p.total) },
    { key: 'share', title: 'Din total', numeric: true, value: (p) => p.share, cell: (p) => el('td', { class: 'num share' },
      el('span', { class: 'bar', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.max(0, p.share * 100)}%` })), pct(p.share)) },
    { key: 'lastDate', title: 'Ultimul document', optional: true, value: (p) => p.lastDate, cell: (p) => el('td', {}, formatDate(p.lastDate)) },
    { key: 'totalAll', title: 'Total din toți anii', numeric: true, optional: true, value: (p) => p.totalAll, cell: (p) => lei(p.totalAll) },
    { key: 'unpaid', title: 'Neachitat', numeric: true, value: (p) => p.unpaid, cell: (p) => el('td', { class: 'num' }, openLink(p, p.unpaid)) },
    { key: 'overdue', title: 'Restant', numeric: true, optional: true, value: (p) => p.overdue, cell: (p) => lei(p.overdue) },
    { key: 'ledgerBalance', title: 'Sold în contabilitate', numeric: true, value: (p) => p.ledgerBalance,
      cell: (p) => el('td', { class: 'num' }, p.account ? ledgerLink(p) : '–') },
  ].filter(Boolean);
}

function visible() {
  const query = $('search').value.trim().toLowerCase();
  const problemsOnly = kind === 'suppliers' && $('anaf-only').checked;
  return data.partners.filter((p) => (!$('active-only').checked || p.documents > 0)
    && (!problemsOnly || ['bad', 'warning'].includes(anaf?.get(p.code)?.assessment.level))
    && (!query || (p.name ?? '').toLowerCase().includes(query) || (p.cui ?? '').includes(query)));
}

function render() {
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  const active = data.partners.filter((p) => p.documents > 0);
  const top = [...active].sort((a, b) => b.total - a.total)[0];
  const stat = (label, value, note) => el('div', { class: 'card stat' },
    el('span', { class: 'muted' }, label), el('strong', {}, value), note && el('span', { class: 'muted note' }, note));
  $('summary').replaceChildren(
    stat(`${kind === 'clients' ? 'Clienți' : 'Furnizori'} activi`, String(active.length), `din ${data.partners.length} cu care s-a lucrat vreodată`),
    stat(`Total ${periodLabel(range)}`, formatValue(data.totals.total, 'RON'), kind === 'clients' ? 'vânzări, cu TVA' : 'cumpărări, cu TVA'),
    // Concentration risk: one client making most of the sales is worth knowing.
    stat(`Cel mai mare ${kind === 'clients' ? 'client' : 'furnizor'}`, top ? pct(top.share) : '–', top ? top.name : 'niciun document în perioadă'),
    stat(KIND[kind].owe, formatValue(data.partners.reduce((s, p) => s + p.unpaid, 0), 'RON'),
      `restant ${formatValue(data.partners.reduce((s, p) => s + p.overdue, 0), 'RON')}`));

  renderAnafBar();
  const rows = visible();
  $('table').replaceChildren(sortableTable({
    columns: columns(), rows, sort, onSort: (s) => { sort = s; render(); },
    empty: $('active-only').checked ? `Niciun ${KIND[kind].one.toLowerCase()} cu documente ${periodPhrase(range)}.` : 'Niciun partener găsit.',
  }));
}

async function load() {
  params.set('kind', kind);
  periodToParams(params, range);
  history.replaceState(null, '', `?${params}`);
  setShellPeriod(range);
  const query = new URLSearchParams();
  periodToParams(query, range);
  $('table').classList.add('loading');
  try {
    [data] = await Promise.all([api(`/api/firms/${firm}/partners/${kind}?${query}`), loadAnaf()]);
    $('status').textContent = '';
    render();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  } finally {
    $('table').classList.remove('loading');
  }
}

for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => { kind = b.dataset.kind; load(); });
$('search').addEventListener('input', () => { if (data) render(); });
$('active-only').addEventListener('change', () => { if (data) render(); });
$('anaf-only').addEventListener('change', () => {
  // Problem suppliers may have no documents in the period: show them all then.
  if ($('anaf-only').checked) $('active-only').checked = false;
  if (data) render();
});
$('anaf-check').addEventListener('click', async () => {
  const button = $('anaf-check');
  button.disabled = true;
  $('anaf-status').textContent = 'Se verifică la ANAF… (o secundă pentru fiecare 100 de furnizori)';
  try {
    const res = await fetch(`/api/firms/${firm}/suppliers/anaf`, { method: 'POST' });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    anaf = new Map(body.suppliers.map((s) => [s.code, s]));
    render();
  } catch (err) {
    $('anaf-status').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});
$('export').addEventListener('click', () => {
  if (!data) return;
  const label = periodLabel(range);
  downloadCsv(`${KIND[kind].file}-${firm}-${range.from ?? 'inceput'}-${range.to ?? 'azi'}.csv`, [
    [KIND[kind].one, 'CUI', 'Cont', `Documente ${label}`, `Total ${label}`, `Bază ${label}`, 'Din total (%)',
      'Primul document', 'Ultimul document', 'Documente total', 'Total din toți anii', 'Neachitat', 'Restant', 'Sold în contabilitate',
      ...(kind === 'suppliers' ? ['ANAF', 'ANAF detalii'] : [])],
    ...visible().map((p) => [p.name ?? '', p.cui ?? '', p.account ?? '', p.documents, csvMoney(p.total), csvMoney(p.base),
      (p.share * 100).toFixed(1).replace('.', ','), p.firstDate ?? '', p.lastDate ?? '', p.documentsAll, csvMoney(p.totalAll),
      csvMoney(p.unpaid), csvMoney(p.overdue), p.ledgerBalance === null ? '' : csvMoney(p.ledgerBalance),
      ...(kind === 'suppliers' ? [anaf?.get(p.code)?.assessment.label ?? '', anaf?.get(p.code)?.assessment.detail ?? ''] : [])]),
  ]);
});

async function start() {
  if (!firm) { $('status').textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'partners' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Clienți și furnizori – ${info.name || firm}`;
    lastDate = info.lastEntryDate.slice(0, 10);
    // From "Azi": open straight on the suppliers with ANAF problems.
    if (params.get('anaf') === 'problems') {
      $('anaf-only').checked = true;
      $('active-only').checked = false;
      params.delete('anaf');
    }
    // Opens on the year of the last import, unless the address names a period.
    const asked = periodFromParams(params);
    const month = params.get('month'); // links from other pages may carry ?month=
    range = asked.from || asked.to ? asked
      : month ? { from: `${month.slice(0, 4)}-01-01`, to: `${month.slice(0, 4)}-12-31` }
        : { from: `${lastDate.slice(0, 4)}-01-01`, to: `${lastDate.slice(0, 4)}-12-31` };
    params.delete('month');
    $('period').replaceChildren(periodPicker({
      ref: lastDate,
      choices: ['year', 'prev-year', 'year-2', 'year-3', 'year-4', 'quarter', 'month', 'prev-month', 'last12', 'all'],
      value: range,
      onChange: (next) => { range = next; load(); },
    }));
    await load();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}
start();
