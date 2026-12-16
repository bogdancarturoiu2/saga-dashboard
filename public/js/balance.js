// Trial balance for any period, and the statement of any account in a side
// drawer. Same columns as Saga's "Balanța de verificare".

import { api, el, help, formatLei, lastDayOf, csvMoney, downloadCsv } from './common.js';
import { mountShell, setShellPeriod } from './shell.js';
import { periodPicker, periodLabel, periodFromParams, periodToParams } from './period.js';
import { openLedger } from './ledger-drawer.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);
const status = $('status');

function fail(target, err) {
  target.textContent = `Eroare: ${err.message}`;
  target.classList.add('error');
}
// Export file names carry the firm name, so downloads from several firms stay apart.
let firmName = firm;
const slug = () => firmName.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");

// ---------- trial balance ----------
const COLS = [
  ['previousDebit', 'previousCredit', 'Sume precedente', 'previousSums'],
  ['periodDebit', 'periodCredit', 'Rulaje perioadă', 'periodTurnover'],
  ['totalDebit', 'totalCredit', 'Sume totale', 'totalSums'],
  ['finalDebit', 'finalCredit', 'Solduri finale', 'finalBalance'],
];
// Romanian chart of accounts: the first digit is the class.
const CLASSES = {
  1: 'Clasa 1 – Capitaluri', 2: 'Clasa 2 – Imobilizări', 3: 'Clasa 3 – Stocuri',
  4: 'Clasa 4 – Terți', 5: 'Clasa 5 – Trezorerie', 6: 'Clasa 6 – Cheltuieli',
  7: 'Clasa 7 – Venituri', 8: 'Clasa 8 – Conturi speciale', 9: 'Clasa 9 – Gestiune',
};
const money = (bani, split) => el('td', { class: `num${bani === 0 ? ' zero' : ''}${split ? ' split' : ''}` }, formatLei(bani));

let balanceData = null;
function renderBalance() {
  const b = balanceData;
  const query = $('bal-search').value.trim().toLowerCase();
  const rows = b.rows.filter((r) => !query || r.account.startsWith(query) || (r.name ?? '').toLowerCase().includes(query));
  const body = [];
  let currentClass = null;
  for (const r of rows) {
    if (r.account[0] !== currentClass) {
      currentClass = r.account[0];
      body.push(el('tr', { class: 'class-row' }, el('td', { colspan: 10 }, CLASSES[currentClass] ?? `Clasa ${currentClass}`)));
    }
    const open = () => openLedger({ firm, account: r.account, name: r.name, from: b.from, to: b.to });
    body.push(el('tr', {
      class: 'clickable', tabindex: 0, onclick: open,
      onkeydown: (e) => { if (e.key === 'Enter') open(); },
    },
    el('td', { class: 'account' }, r.account), el('td', {}, r.name ?? ''),
    COLS.map(([d, c]) => [money(r[d], true), money(r[c])])));
  }
  $('balance').replaceChildren(el('table', {},
    el('thead', {},
      el('tr', {}, el('th', { rowspan: 2 }, 'Cont'), el('th', { rowspan: 2 }, 'Denumire'),
        COLS.map(([, , title, term]) => el('th', { colspan: 2, class: 'group' }, title, help(term)))),
      el('tr', {}, COLS.map(() => [el('th', { class: 'num split' }, 'Debit'), el('th', { class: 'num' }, 'Credit')]))),
    el('tbody', {}, body.length ? body : el('tr', {}, el('td', { colspan: 10, class: 'muted' }, 'Niciun cont nu se potrivește căutării.'))),
    // Totals always cover the whole balance, not just the filtered rows, like Saga.
    el('tfoot', {}, el('tr', {}, el('td', { colspan: 2 }, 'Total balanță'),
      COLS.map(([d, c]) => [money(b.totals[d] ?? 0, true), money(b.totals[c] ?? 0)]))),
  ));
}

async function loadBalance({ from, to }) {
  const target = $('balance');
  $('bal-title').textContent = `Balanța pentru ${periodLabel({ from, to })}`;
  target.classList.add('loading');
  try {
    balanceData = await api(`/api/firms/${firm}/balance?from=${from}&to=${to}`);
    $('bal-status').textContent = '';
    $('bal-status').classList.remove('error');
    renderBalance();
  } catch (err) {
    fail($('bal-status'), err);
  } finally {
    target.classList.remove('loading');
  }
}
$('bal-search').addEventListener('input', () => { if (balanceData) renderBalance(); });

// ---------- export ----------
$('bal-export').addEventListener('click', () => {
  if (!balanceData) return;
  const b = balanceData;
  downloadCsv(`${slug()}-balanta-${b.from}-${b.to}.csv`, [
    ['Cont', 'Denumire', ...COLS.flatMap(([, , t]) => [`${t} debit`, `${t} credit`])],
    ...b.rows.map((r) => [r.account, r.name ?? '', ...COLS.flatMap(([d, c]) => [csvMoney(r[d]), csvMoney(r[c])])]),
    ['Total', '', ...COLS.flatMap(([d, c]) => [csvMoney(b.totals[d] ?? 0), csvMoney(b.totals[c] ?? 0)])],
  ]);
});


// A balance needs both ends: an open end ("all time") is not offered here.
let range = null;
function pickPeriod(next) {
  range = next;
  params.delete('month');
  periodToParams(params, range);
  history.replaceState(null, '', `?${params}`);
  setShellPeriod(range);
  loadBalance(range);
}

async function start() {
  if (!firm) { status.textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'balance' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Balanță – ${info.name || firm}`;
    firmName = info.name || firm;
    const lastDate = info.lastEntryDate.slice(0, 10);
    const lastMonth = lastDate.slice(0, 7);
    // From the address (?from=&to= or ?month=), else the month of the last entry.
    const month = params.get('month');
    const asked = /^\d{4}-\d{2}$/.test(month ?? '') ? { from: `${month}-01`, to: lastDayOf(month) } : periodFromParams(params);
    const start = asked.from && asked.to ? asked : { from: `${lastMonth}-01`, to: lastDayOf(lastMonth) };
    $('period').replaceChildren(periodPicker({ ref: lastDate, choices: ['month', 'prev-month', 'quarter', 'year', 'prev-year', 'last12'], closed: true, value: start, onChange: pickPeriod }));
    pickPeriod(start);

    // Arriving with ?account=: open that account's statement for the year up
    // to the end of the period.
    const account = params.get('account');
    if (account) {
      openLedger({ firm, account, name: params.get('label'), from: `${range.to.slice(0, 4)}-01-01`, to: range.to });
      params.delete('account');
      params.delete('label');
      history.replaceState(null, '', `?${params}`);
    }
  } catch (err) {
    fail(status, err);
  }
}
start();
