// Dashboard: how many firms are in each situation (a click filters), every
// firm in one sortable table with its own figures and trend (there will be
// 80-90 firms, too many for cards), then "Azi", the tax calendar and imports.

import {
  api, el, icon, help, formatDate, formatLei, formatValue, formatMonth, formatPeriod, FORM_NAMES, declarationPill, changeOf,
} from './common.js';
import { sparkline } from './charts.js';
import { mountShell } from './shell.js';
import { unreadOf } from './news-read.js';

const $ = (id) => document.getElementById(id);

// Same threshold as the freshness chip on firm pages.
const STALE_DAYS = 60;
const today = new Date().toLocaleDateString('sv-SE');
const daysOld = (date) => (date ? Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000) : null);

function healthPill(f) {
  if (f.problems) return el('span', { class: 'pill bad' }, icon('bad'), `${f.problems} ${f.problems === 1 ? 'alertă' : 'alerte'}`);
  if (f.warnings) return el('span', { class: 'pill warning' }, icon('warning'), `${f.warnings} ${f.warnings === 1 ? 'atenționare' : 'atenționări'}`);
  if (f.month) return el('span', { class: 'pill good' }, icon('good'), 'Fără probleme');
  return el('span', { class: 'pill unknown' }, icon('unknown'), 'Fără înregistrări');
}

const indicator = (f, id) => f.indicators[id]?.value ?? null;
const firmUrl = (code, page = '/firm.html') => `${page}?firm=${encodeURIComponent(code)}`;

// A figure with its change since the same months last year under it.
function withChange(value, previous) {
  const ch = changeOf(value, previous, 'RON');
  return el('td', { class: 'num' }, formatValue(value, 'RON'),
    ch && ch.dir !== 'flat' && el('span', { class: 'sub change muted-change' },
      icon(ch.dir === 'up' ? 'arrowUp' : 'arrowDown'), ch.text));
}

// Columns whose header gets a "?" (keys of GLOSSARY in common.js).
const COLUMN_HELP = { net_margin: 'margin', receivables: 'receivables', payables: 'payables', current_liquidity: 'liquidity' };

// [key, header, value used for sorting, cell, numeric?]
const COLUMNS = [
  ['name', 'Firmă', (f) => f.name ?? '', (f) => el('td', {},
    el('a', { class: 'firm-link', href: firmUrl(f.code) }, f.name || `Firma ${f.code}`),
    el('span', { class: 'muted sub' }, `CUI ${f.cui || '–'}`))],
  ['lastEntryDate', 'Date până la', (f) => f.lastEntryDate ?? '', (f) => {
    const old = daysOld(f.lastEntryDate);
    return el('td', {}, formatDate(f.lastEntryDate),
      old > STALE_DAYS && el('span', { class: 'sub stale-note' }, icon('warning'), `acum ${old} de zile`));
  }],
  ['turnover', 'Cifra de afaceri', (f) => indicator(f, 'turnover'), (f) => withChange(indicator(f, 'turnover'), f.lastYear?.turnover), true],
  ['profit', 'Profit / pierdere', (f) => indicator(f, 'profit'), (f) => withChange(indicator(f, 'profit'), f.lastYear?.profit), true],
  ['net_margin', 'Marja', (f) => indicator(f, 'net_margin'), (f) => el('td', { class: 'num' }, formatValue(indicator(f, 'net_margin'), '%')), true],
  ['trend', 'Vânzări pe 12 luni', (f) => (f.trend ?? []).reduce((s, m) => s + m.turnover, 0), (f) => el('td', { class: 'spark-col' },
    f.trend?.length ? sparkline(f.trend.map((m) => m.turnover), f.trend.map((m) => `${formatMonth(m.month)}: ${formatValue(m.turnover, 'RON')}`)) : '–'), true],
  ...[['bank', 'Bănci'], ['receivables', 'De încasat'], ['payables', 'De plătit']]
    .map(([id, title]) => [id, title, (f) => indicator(f, id), (f) => el('td', { class: 'num' }, formatValue(indicator(f, id), 'RON')), true]),
  ['current_liquidity', 'Lichiditate', (f) => indicator(f, 'current_liquidity'), (f) => {
    const level = f.indicators.current_liquidity?.level;
    return el('td', { class: 'num' }, (level === 'bad' || level === 'warning') && icon(level), formatValue(indicator(f, 'current_liquidity'), 'x'));
  }, true],
  // Problems first when sorting by status: they are what needs a look.
  ['health', 'Stare', (f) => (f.problems * 1000 + f.warnings) || (f.month ? 0 : -1), (f) => el('td', {}, healthPill(f)), true],
];

// The situations worth a look, each a filter on the table. Counts of firms, not
// sums of money: lei of different firms added together mean nothing to anyone.
const FILTERS = [
  ['all', 'Toate firmele', 'overview', () => true, (n) => `${n === 1 ? 'firmă' : 'firme'} în Saga`],
  ['alerts', 'Cu alerte', 'bad', (f) => f.problems > 0, () => 'au ceva urgent'],
  ['loss', 'Pe pierdere', 'trend', (f) => indicator(f, 'profit') < 0, () => 'de la începutul anului'],
  ['stale', 'Date vechi', 'clock', (f) => daysOld(f.lastEntryDate) > STALE_DAYS, () => `fără înregistrări de ${STALE_DAYS}+ zile`],
  ['declarations', 'Declarații lipsă', 'calendar', (f) => f.missingDeclarations > 0, () => 'negenerate în Saga'],
];

let firms = [];
let sort = { key: 'name', dir: 1 };
let filter = 'all';

function sortValue(f) {
  return COLUMNS.find(([key]) => key === sort.key)[2](f);
}

function renderFilters() {
  $('filters').replaceChildren(...FILTERS.map(([key, label, iconName, test, note]) => {
    const n = firms.filter(test).length;
    return el('button', {
      // Red only where something must be done (alerts, missing declarations).
      type: 'button', class: `card firm-filter${n > 0 && (key === 'alerts' || key === 'declarations') ? ' alarm' : ''}`,
      'aria-pressed': String(filter === key),
      onclick: () => { filter = filter === key ? 'all' : key; renderFilters(); renderFirms(); },
    }, el('span', { class: 'firm-filter-head' }, icon(iconName), label),
    el('strong', {}, String(n)), el('span', { class: 'muted' }, note(n)));
  }));
}

function renderFirms() {
  const query = $('search').value.trim().toLowerCase();
  const test = FILTERS.find(([key]) => key === filter)[3];
  const rows = firms
    .filter((f) => !query || (f.name ?? '').toLowerCase().includes(query) || (f.cui ?? '').includes(query))
    .filter(test)
    .sort((a, b) => {
      const x = sortValue(a);
      const y = sortValue(b);
      // Firms without a value go last whichever way we sort.
      if (x === null || y === null) return (x === null) - (y === null);
      return (typeof x === 'string' ? x.localeCompare(y, 'ro') : x - y) * sort.dir;
    });
  $('firm-count').textContent = rows.length === firms.length ? `${firms.length} firme` : `${rows.length} din ${firms.length} firme`;

  const header = ([key, title, , , numeric]) => el('th', {
    class: numeric ? 'num' : null,
    'aria-sort': sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : null,
  }, el('button', {
    type: 'button', class: 'sort',
    onclick: () => {
      // Numbers start from the largest: "who has the most in the bank" is the usual question.
      sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: numeric ? -1 : 1 };
      renderFirms();
    },
  }, title, el('span', { class: 'arrow', 'aria-hidden': 'true' }, sort.key === key ? (sort.dir === 1 ? '▲' : '▼') : '')),
  // Next to the sort button, not inside it: a button inside a button is invalid HTML.
  COLUMN_HELP[key] && help(COLUMN_HELP[key]));

  $('firms').replaceChildren(el('table', { class: 'firm-table' },
    el('thead', {}, el('tr', {}, COLUMNS.map(header))),
    el('tbody', {}, rows.length ? rows.map((f) => el('tr', {
      class: 'clickable',
      // The name is a real link (keyboard, middle click); the row click is a shortcut.
      onclick: (e) => { if (!e.target.closest('a')) location.href = firmUrl(f.code); },
    }, COLUMNS.map(([, , , cell]) => cell(f))))
      : el('tr', {}, el('td', { colspan: COLUMNS.length, class: 'muted' }, 'Nicio firmă nu se potrivește.')))));
}

$('search').addEventListener('input', renderFirms);

async function loadFirms() {
  const status = $('status');
  try {
    const [list, overview, { items }] = await Promise.all([api('/api/firms'), api('/api/firms/overview'), api('/api/firms/agenda')]);
    const byCode = Object.fromEntries(overview.map((o) => [o.code, o]));
    firms = list.map((f) => ({ indicators: {}, problems: 0, warnings: 0, missingDeclarations: 0, ...f, ...byCode[f.code] }));
    status.textContent = firms.length ? '' : 'Nicio firmă importată încă. Apasă „Actualizează din Saga”.';
    renderFilters();
    renderFirms();
    renderAgenda(items);
  } catch (err) {
    status.textContent = `Nu am putut încărca firmele: ${err.message}`;
    status.classList.add('error');
  }
}

async function loadImports() {
  const rows = await api('/api/imports').catch(() => []);
  $('imports').replaceChildren(el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Când'), el('th', {}, 'Firmă'), el('th', {}, 'Backup Saga'),
      el('th', { class: 'num' }, 'Înregistrări'), el('th', {}, 'Rezultat'))),
    el('tbody', {}, rows.length ? rows.map((r) => el('tr', {},
      el('td', {}, new Date(r.startedAt).toLocaleString('ro-RO', { dateStyle: 'short', timeStyle: 'short' })),
      el('td', {}, r.firmName || r.firmCode),
      el('td', { class: 'muted' }, r.backupFile ?? '–'),
      el('td', { class: 'num' }, r.entriesCount?.toLocaleString('ro-RO') ?? '–'),
      el('td', {}, r.status === 'ok'
        ? el('span', { class: 'pill good' }, icon('good'), 'Reușit')
        : el('span', { class: 'pill bad', title: r.error ?? '' }, icon('bad'), `Eșuat: ${r.error ?? ''}`)),
    )) : el('tr', {}, el('td', { colspan: 5, class: 'muted' }, 'Niciun import încă.'))),
  ));
}

function renderAgenda(items) {
  $('agenda').replaceChildren(el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, 'Termen'), el('th', {}, 'Firmă'), el('th', {}, 'Declarație'),
      el('th', {}, 'Perioada'), el('th', { class: 'num' }, 'De plată'), el('th', {}, 'Stare'))),
    el('tbody', {}, items.length ? items.map((i) => el('tr', {
      class: 'clickable', tabindex: 0,
      onclick: () => { location.href = `/declarations.html?firm=${encodeURIComponent(i.firmCode)}`; },
      onkeydown: (e) => { if (e.key === 'Enter') location.href = `/declarations.html?firm=${encodeURIComponent(i.firmCode)}`; },
    },
    el('td', { class: 'account' }, formatDate(i.dueDate)),
    el('td', {}, i.firmName || i.firmCode),
    el('td', {}, FORM_NAMES[i.form] ?? i.form),
    el('td', {}, formatPeriod(i.period, i.quarterly)),
    el('td', { class: 'num' }, i.amount === null ? '–' : `${formatLei(i.amount)} lei`),
    el('td', {}, declarationPill(i.status)))) : el('tr', {}, el('td', { colspan: 6, class: 'muted' }, 'Nimic de făcut.'))),
  ));
}

$('import').addEventListener('click', async () => {
  const button = $('import');
  button.disabled = true;
  $('import-status').textContent = 'Se importă toate firmele din Saga…';
  try {
    const res = await fetch('/api/imports', { method: 'POST' });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    $('import-status').textContent = body.ok ? 'Actualizare reușită.' : `Unele firme nu s-au importat: ${body.summary}`;
    await Promise.all([loadToday(), loadFirms(), loadImports()]);
  } catch (err) {
    $('import-status').textContent = `Actualizarea a eșuat: ${err.message}`;
  } finally {
    button.disabled = false;
  }
});

// ---- Azi: every firm's tasks, grouped by urgency ----

const LEVELS = [
  ['bad', 'Urgent', 'Urgente'],
  ['warning', 'De făcut', 'De făcut'],
  ['info', 'De urmărit', 'De urmărit'],
];
const KINDS = { closing: 'Închiderea lunii', declaration: 'Declarații', efactura: 'Facturi SPV', receivables: 'Încasări întârziate', anaf: 'Furnizori la ANAF', data: 'Date vechi' };
// With 90 firms a group can be long: the first few, then "show all".
const FIRST = 6;
let tasks = [];
let todayLevel = 'all';
const expanded = new Set();

function taskRow(t) {
  const side = t.dueDate ? el('span', { class: 'task-side' }, el('span', { class: 'muted' }, 'termen'), formatDate(t.dueDate))
    : t.amount ? el('span', { class: 'task-side' }, el('span', { class: 'muted' }, 'suma'), `${formatLei(t.amount)} lei`)
      : null;
  // The whole row is one link: one click (or Enter) goes where the work is done.
  return el('li', {}, el('a', { class: `task ${t.level}`, href: t.href },
    icon(t.level === 'info' ? 'info' : t.level),
    el('span', { class: 'task-text' },
      el('span', { class: 'task-firm' }, t.firmName || `Firma ${t.firmCode}`),
      el('strong', {}, t.title),
      t.detail && el('span', { class: 'muted' }, t.detail)),
    side,
    icon('chevron')));
}

function renderToday() {
  const kind = $('today-kind').value;
  const ofKind = tasks.filter((t) => !kind || t.kind === kind);
  const count = (level) => ofKind.filter((t) => t.level === level).length;

  $('today-levels').replaceChildren(...[['all', 'Toate', ofKind.length], ...LEVELS.map(([l, , many]) => [l, many, count(l)])]
    .map(([value, label, n]) => el('button', {
      type: 'button', 'aria-pressed': String(todayLevel === value),
      onclick: () => { todayLevel = value; renderToday(); },
    }, label, el('span', { class: 'count' }, String(n)))));

  const groups = LEVELS.filter(([l]) => todayLevel === 'all' || todayLevel === l)
    .map(([level, title]) => [level, title, ofKind.filter((t) => t.level === level)])
    .filter(([, , list]) => list.length);
  if (!groups.length) {
    $('today').replaceChildren(el('p', { class: 'task-empty' }, icon('good'),
      tasks.length ? 'Nimic de acest fel.' : 'Nimic de făcut azi. Toate firmele sunt la zi.'));
    return;
  }
  $('today').replaceChildren(...groups.map(([level, title, list]) => {
    const all = expanded.has(level) || list.length <= FIRST + 1;
    return el('div', { class: 'task-group' },
      el('h3', {}, title, el('span', { class: 'count' }, String(list.length))),
      el('ul', {}, ...(all ? list : list.slice(0, FIRST)).map(taskRow)),
      !all && el('button', { type: 'button', class: 'link more', onclick: () => { expanded.add(level); renderToday(); } },
        `Arată toate cele ${list.length}`));
  }));
}

async function loadToday() {
  try {
    const r = await api('/api/firms/today');
    tasks = r.tasks;
    const date = new Date(`${r.today}T12:00:00`).toLocaleDateString('ro-RO', { weekday: 'long', day: 'numeric', month: 'long' });
    $('today-date').textContent = `${date[0].toUpperCase()}${date.slice(1)}: ce e de făcut în toate firmele, cele urgente primele.`;
    // Only the kinds that actually occur, each with how many there are.
    const present = Object.entries(KINDS).filter(([k]) => tasks.some((t) => t.kind === k));
    $('today-kind').replaceChildren(new Option('Toate tipurile', ''),
      ...present.map(([k, label]) => new Option(`${label} (${tasks.filter((t) => t.kind === k).length})`, k)));
    renderToday();
  } catch (err) {
    $('today').replaceChildren(el('p', { class: 'task-empty error' }, `Nu am putut încărca lista: ${err.message}`));
  }
}
$('today-kind').addEventListener('change', renderToday);

// A change in the rules (deadline moved, new SPV) is the first thing to know
// in the morning: shown above everything while it is unread.
async function loadNewsBanner() {
  const { news } = await api('/api/news').catch(() => ({ news: [] }));
  const unread = unreadOf(news);
  if (!unread.length) return;
  $('news-banner').replaceChildren(el('div', { class: 'card news-banner' }, icon('bell'),
    el('div', {},
      el('strong', {}, unread.length === 1 ? '1 noutate necitită' : `${unread.length} noutăți necitite`),
      el('ul', {}, unread.slice(0, 3).map((n) => el('li', {}, el('a', { href: `/noutati.html#${n.id}` }, n.title))))),
    el('a', { class: 'news-banner-all', href: '/noutati.html' }, 'Vezi toate →')));
}

mountShell({ active: 'home' });
loadNewsBanner();
loadToday();
loadFirms();
loadImports();
