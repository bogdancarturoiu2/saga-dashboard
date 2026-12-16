// Purchase and sales VAT journals of one firm for any period (a month by
// default), laid out like Saga's: one base/VAT column pair per rate that occurs.

import { api, el, formatDate, formatLei, lastDayOf, csvMoney, downloadCsv } from './common.js';
import { mountShell, setShellPeriod } from './shell.js';
import { periodPicker, periodLabel, periodFromParams, periodToParams } from './period.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);

const TITLES = { purchases: 'Jurnal de cumpărări', sales: 'Jurnal de vânzări' };
const PARTNER = { purchases: 'Furnizor', sales: 'Client' };
let journal = params.get('journal') === 'sales' ? 'sales' : 'purchases';
let data = null;
let range = null; // { from, to }: both ends, a journal is always for a closed period

// Saga's document types we are sure of; the rest are shown as Saga's letter
// until we confirm them (see the open questions list).
const KINDS = { B: 'bon fiscal' };

function matches(d, query) {
  return !query || [d.partnerName, d.partnerCui, d.number].some((v) => (v ?? '').toLowerCase().includes(query));
}

function render() {
  const query = $('search').value.trim().toLowerCase();
  const docs = data.documents.filter((d) => matches(d, query));
  const money = (bani) => el('td', { class: `num${bani === 0 ? ' zero' : ''}` }, formatLei(bani));
  const rateCells = (byRate) => data.rates.map((r) => [money(byRate[r]?.base ?? 0), money(byRate[r]?.vat ?? 0)]);
  const tile = (label, value) => el('div', {}, el('span', {}, label), el('strong', {}, value));

  // Totals stay those of the whole period even while searching, like the balance:
  // the journal total is what goes into the D300, not a filtered subset.
  const t = data.totals;
  $('summary').replaceChildren(
    tile('Documente', String(data.documents.length)),
    tile('Bază', `${formatLei(t.base)} lei`),
    tile(journal === 'purchases' ? 'TVA deductibil' : 'TVA colectat', `${formatLei(t.vat)} lei`),
    tile('Total', `${formatLei(t.total)} lei`));

  const body = docs.map((d) => el('tr', {},
    el('td', { class: 'muted' }, String(data.documents.indexOf(d) + 1)),
    el('td', {}, formatDate(d.date)),
    el('td', {}, d.number ?? ''),
    el('td', {}, d.partnerName ?? '',
      d.kind && el('span', { class: 'tag neutral' }, KINDS[d.kind] ?? `tip ${d.kind}`),
      d.cashVat && el('span', { class: 'tag', title: 'TVA la încasare' }, 'TVAI'),
      d.total < 0 && el('span', { class: 'tag' }, 'storno')),
    el('td', { class: 'muted' }, d.partnerCui ?? (journal === 'sales' ? 'pers. fizică / fără CUI' : '')),
    money(d.total),
    rateCells(d.byRate)));

  const head = el('thead', {},
    el('tr', {},
      ['Nr.', 'Data', 'Număr', PARTNER[journal], 'CUI'].map((h) => el('th', { rowspan: 2 }, h)),
      el('th', { rowspan: 2, class: 'num' }, 'Total'),
      data.rates.map((r) => el('th', { colspan: 2, class: 'group' }, r === 0 ? 'Fără TVA / scutit' : `Cota ${r}%`))),
    el('tr', {}, data.rates.map(() => [el('th', { class: 'num' }, 'Bază'), el('th', { class: 'num' }, 'TVA')])));
  const columns = 6 + data.rates.length * 2;
  $('journal').replaceChildren(el('table', {}, head,
    el('tbody', {}, body.length ? body
      : el('tr', {}, el('td', { colspan: columns, class: 'muted' }, data.documents.length ? 'Niciun document nu se potrivește căutării.' : 'Niciun document în această perioadă.'))),
    el('tfoot', {}, el('tr', {}, el('td', { colspan: 5 }, 'Total'), money(t.total), rateCells(t.byRate)))));
}

async function load() {
  params.delete('month');
  periodToParams(params, range);
  params.set('journal', journal);
  history.replaceState(null, '', `?${params}`);
  setShellPeriod(range);
  for (const j of ['purchases', 'sales']) $(`tab-${j}`).setAttribute('aria-pressed', String(j === journal));
  $('journal-title').textContent = `${TITLES[journal]} – ${periodLabel(range)}`;
  $('journal').classList.add('loading');
  try {
    data = await api(`/api/firms/${firm}/vat-journal/${journal}?from=${range.from}&to=${range.to}`);
    $('status').textContent = '';
    render();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  } finally {
    $('journal').classList.remove('loading');
  }
}

for (const j of ['purchases', 'sales']) $(`tab-${j}`).addEventListener('click', () => { journal = j; load(); });
$('search').addEventListener('input', () => { if (data) render(); });
$('print').addEventListener('click', () => window.print());
$('export').addEventListener('click', () => {
  if (!data) return;
  downloadCsv(`${journal === 'purchases' ? 'jurnal-cumparari' : 'jurnal-vanzari'}-${firm}-${data.from}-${data.to}.csv`, [
    ['Nr.', 'Data', 'Număr', PARTNER[journal], 'CUI', 'TVA la încasare', 'Total',
      ...data.rates.flatMap((r) => [`Bază ${r}%`, `TVA ${r}%`])],
    ...data.documents.map((d, i) => [i + 1, d.date, d.number ?? '', d.partnerName ?? '', d.partnerCui ?? '', d.cashVat ? 'da' : '',
      csvMoney(d.total), ...data.rates.flatMap((r) => [csvMoney(d.byRate[r]?.base ?? 0), csvMoney(d.byRate[r]?.vat ?? 0)])]),
    ['', '', '', 'Total', '', '', csvMoney(data.totals.total),
      ...data.rates.flatMap((r) => [csvMoney(data.totals.byRate[r].base), csvMoney(data.totals.byRate[r].vat)])],
  ]);
});

async function start() {
  if (!firm) { $('status').textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'vat' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    const name = info.name || `Firma ${firm}`;
    document.title = `Jurnal de cumpărări & vânzări – ${name}`;
    const lastDate = info.lastEntryDate.slice(0, 10);
    const lastMonth = lastDate.slice(0, 7);
    const month = params.get('month');
    const asked = /^\d{4}-\d{2}$/.test(month ?? '') ? { from: `${month}-01`, to: lastDayOf(month) } : periodFromParams(params);
    range = asked.from && asked.to ? asked : { from: `${lastMonth}-01`, to: lastDayOf(lastMonth) };
    $('period').replaceChildren(periodPicker({ ref: lastDate, choices: ['month', 'prev-month', 'quarter', 'year', 'prev-year', 'last12'], closed: true, value: range,
      onChange: (next) => { range = next; load(); } }));
    await load();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}
start();
