// Închiderea lunii: the month-close checklist of one firm. Problems first,
// then things worth a glance, then what is fine; checks that do not apply to
// this firm are folded away at the bottom. Data: /api/firms/:code/month-close.

import { api, el, icon, help, sidedAmount, formatDate, formatLei, formatMonth, shiftMonth, lastDayOf } from './common.js';
import { mountShell, setShellMonth } from './shell.js';
import { openLedger } from './ledger-drawer.js';

const params = new URLSearchParams(location.search);
const firm = params.get('firm');
const $ = (id) => document.getElementById(id);
const status = $('status');

const LEVELS = {
  bad: ['bad', 'Greșeală'],
  warning: ['warning', 'De verificat'],
  info: ['info', 'De știut'],
  good: ['good', 'În regulă'],
};
const ORDER = ['bad', 'warning', 'info', 'good'];
// Status is always icon + word, never colour alone.
const pill = (level) => el('span', { class: `pill ${level}` }, icon(LEVELS[level][0]), LEVELS[level][1]);

let month = null;
// A balance is the result of everything before it: the statement from 1 January
// shows how it got there, not only this month's movements.
const ledger = (account, name) => openLedger({ firm, account, name, from: `${month.slice(0, 4)}-01-01`, to: lastDayOf(month) });

function checkCard(c) {
  // The figure that makes the check concrete: the lowest cash, the goods sold...
  const figure = c.amount !== undefined && c.amount !== null
    ? el('p', { class: 'check-figure' }, `${formatLei(c.amount)} lei`, c.date && el('span', { class: 'muted' }, ` pe ${formatDate(c.date)}`),
      c.lastMonth && el('span', { class: 'muted' }, ` salarii în ${formatMonth(c.lastMonth)}, ultima lună cu stat de plată`))
    : c.count ? el('p', { class: 'check-figure' }, String(c.count)) : null;
  const items = c.items.length > 0 && el('table', { class: 'check-items' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Cont'), el('th', {}, 'Denumire'), el('th', { class: 'num' }, 'Sold', help('side')))),
    el('tbody', {}, ...c.items.map((i) => el('tr', {},
      el('td', { class: 'account' }, el('button', { type: 'button', class: 'cell-link', onclick: () => ledger(i.account, i.name) }, i.account)),
      el('td', {}, i.name ?? ''),
      // Debit balances positive, credit balances shown as such: what the accountant sees in Saga.
      el('td', { class: 'num' }, sidedAmount(i.amount))))));
  return el('article', { class: `card check ${c.level}` },
    el('div', { class: 'check-head' },
      el('h2', {}, c.title),
      pill(c.level)),
    el('p', { class: 'check-text' }, c.text),
    figure,
    items,
    c.href && c.level !== 'good' && el('a', { class: 'alert-link', href: c.href }, 'Vezi comparația completă →'),
    c.account && !c.items.length && c.level !== 'good'
      && el('button', { type: 'button', class: 'link', onclick: () => ledger(c.account, null) }, `Vezi fișa contului ${c.account} →`));
}

function render(r) {
  const open = r.counts.bad + r.counts.warning;
  const worst = r.counts.bad ? 'bad' : r.counts.warning ? 'warning' : 'good';
  const headline = open ? `${formatMonth(r.month)}: ${open === 1 ? 'o verificare' : `${open} verificări`} de făcut înainte de închidere`
    : `${formatMonth(r.month)} e gata de închis`;
  const chip = (level, label) => r.counts[level] > 0 && el('span', { class: `health-chip ${level}` },
    icon(LEVELS[level][0]), el('strong', {}, String(r.counts[level])), label);
  $('health').className = `card health ${worst}`;
  $('health').replaceChildren(
    el('div', { class: 'health-icon' }, icon(worst)),
    el('div', { class: 'health-text' },
      el('h2', {}, headline),
      el('p', { class: 'muted' }, open
        ? 'Fiecare problemă are mai jos explicația și conturile implicate; apasă pe un cont ca să-i vezi fișa.'
        : 'Nicio greșeală găsită în jurnal pentru luna aceasta.')),
    el('div', { class: 'health-chips' },
      chip('bad', 'greșeli'), chip('warning', 'de verificat'), chip('info', 'de știut'), chip('good', 'în regulă')));

  const applies = r.checks.filter((c) => c.level !== 'na')
    .sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level));
  $('checks').replaceChildren(...applies.map(checkCard));

  const na = r.checks.filter((c) => c.level === 'na');
  $('na-box').hidden = na.length === 0;
  $('na-summary').textContent = `Nu se aplică acestei firme (${na.length})`;
  $('na-list').replaceChildren(...na.map((c) => el('p', {}, el('strong', {}, c.title), ' – ', c.text)));
}

async function load(m) {
  month = m;
  document.querySelector('main').classList.add('loading');
  try {
    render(await api(`/api/firms/${firm}/month-close?month=${m}`));
    status.textContent = '';
    status.classList.remove('error');
  } catch (err) {
    status.textContent = `Eroare: ${err.message}`;
    status.classList.add('error');
  } finally {
    document.querySelector('main').classList.remove('loading');
  }
}

$('print').addEventListener('click', () => window.print());
addEventListener('beforeprint', () => { $('na-box').open = true; });

async function start() {
  if (!firm) { status.textContent = 'Lipsește firma din adresă (?firm=0001).'; return; }
  try {
    const info = await mountShell({ firm, active: 'close' });
    if (!info) throw new Error(`firma ${firm} nu e importată`);
    document.title = `Închiderea lunii – ${info.name || `Firma ${info.code}`}`;
    const lastMonth = info.lastEntryDate.slice(0, 7);
    const select = $('month');
    for (let i = 0; i < 24; i++) {
      const m = shiftMonth(lastMonth, -i);
      select.append(new Option(formatMonth(m), m));
    }
    // ?month= from the "Azi" task, or the month a period ends in (?to=) from another page.
    const asked = params.get('month') ?? params.get('to')?.slice(0, 7);
    const first = asked && [...select.options].some((o) => o.value === asked) ? asked : lastMonth;
    select.value = first;
    const onMonth = (m) => {
      params.set('month', m);
      params.delete('from'); params.delete('to');
      history.replaceState(null, '', `?${params}`);
      setShellMonth(m);
      load(m);
    };
    select.addEventListener('change', () => onMonth(select.value));
    onMonth(first);
  } catch (err) {
    status.textContent = `Eroare: ${err.message}`;
    status.classList.add('error');
  }
}
start();
