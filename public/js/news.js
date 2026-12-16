// News page: changes in tax and accounting rules (content/news.json), each
// with what changed, what to do and, for a deadline, which firms it touches.

import { api, el, icon, formatDate, formatPeriod } from './common.js';
import { mountShell, refreshNewsBadge } from './shell.js';
import { readIds, markRead } from './news-read.js';

const $ = (id) => document.getElementById(id);
const STATUS = {
  'in-force': ['good', 'good', 'În vigoare'],
  draft: ['unknown', 'info', 'Proiect'],
  app: ['unknown', 'info', 'În aplicație'],
};

let news = [];
let agenda = [];
let tag = '';

// Firms with a declaration due on the entry's date: "who does this touch?"
function affectedFirms(entry) {
  const due = entry.affects?.dueDate;
  if (!due) return null;
  const byFirm = new Map();
  for (const a of agenda.filter((x) => x.dueDate === due)) {
    if (!byFirm.has(a.firmCode)) byFirm.set(a.firmCode, { name: a.firmName, items: [] });
    byFirm.get(a.firmCode).items.push(a);
  }
  return [...byFirm.entries()];
}

function firmsBlock(entry) {
  const firms = affectedFirms(entry);
  if (!firms) return null;
  return el('div', { class: 'news-block' },
    el('h3', {}, `Firmele tale cu termen pe ${formatDate(entry.affects.dueDate)}`),
    firms.length
      ? el('ul', { class: 'news-firms' }, firms.map(([code, f]) => el('li', {},
        el('a', { href: `/declarations.html?firm=${code}` }, f.name || `Firma ${code}`),
        el('span', { class: 'muted' }, ` – ${f.items.map((i) => `${i.form} ${formatPeriod(i.period, i.quarterly)}${i.status === 'prepared' ? ' (generată în Saga)' : ''}`).join(', ')}`))))
      : el('p', { class: 'muted' }, 'În datele din Saga, nicio firmă nu are încă declarații cu acest termen.'),
    // The calendar only knows months already booked in Saga: say so, or an
    // empty list would wrongly sound like "nothing to file".
    el('p', { class: 'muted' }, 'Lunile încă neînregistrate în Saga (sau după ultimul backup) nu apar aici, dar declarațiile lor au același termen.'));
}

function card(entry, read) {
  const [pillCls, iconName, label] = STATUS[entry.status];
  const list = (title, items) => items?.length && el('div', { class: 'news-block' }, el('h3', {}, title), el('ul', {}, items.map((t) => el('li', {}, t))));
  return el('article', { class: `card news-card${read ? ' read' : ''}`, id: entry.id },
    el('div', { class: 'news-meta' },
      el('span', { class: 'muted' }, formatDate(entry.date)),
      el('span', { class: `pill ${pillCls}` }, icon(iconName), label),
      entry.effective && el('span', { class: 'muted' }, `de la ${formatDate(entry.effective)}`),
      entry.tags.map((t) => el('span', { class: 'tag neutral' }, t)),
      !read && el('span', { class: 'pill warning news-new' }, icon('bell'), 'Nou')),
    el('h2', {}, entry.title),
    el('p', { class: 'news-summary' }, entry.summary),
    list('Ce s-a schimbat', entry.changes),
    list('Ce ai de făcut', entry.todo),
    firmsBlock(entry),
    entry.sources?.length && el('div', { class: 'news-block news-sources' }, el('h3', {}, 'Surse'),
      el('ul', {}, entry.sources.map((s) => el('li', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title))))),
    !read && el('div', { class: 'news-actions no-print' },
      el('button', { type: 'button', onclick: () => { markRead([entry.id]); render(); refreshNewsBadge(); } }, 'Am citit')));
}

function render() {
  const read = readIds();
  const tags = [...new Set(news.flatMap((n) => n.tags))];
  $('tags').replaceChildren(...['', ...tags].map((t) => el('button', {
    type: 'button', 'aria-pressed': String(t === tag), onclick: () => { tag = t; render(); },
  }, t || 'Toate')));
  const unreadOnly = $('unread-only').checked;
  const shown = news.filter((n) => (!tag || n.tags.includes(tag)) && (!unreadOnly || !read.has(n.id)));
  $('news').replaceChildren(...(shown.length ? shown.map((n) => card(n, read.has(n.id)))
    : [el('p', { class: 'muted card' }, unreadOnly ? 'Ai citit tot.' : 'Nicio noutate pe acest subiect.')]));
  $('read-all').disabled = news.every((n) => read.has(n.id));
}

async function start() {
  try {
    await mountShell({ active: 'news' });
    // The agenda needs imported data; without it the page still shows the news.
    const [n, a] = await Promise.all([api('/api/news'), api('/api/firms/agenda').catch(() => ({ items: [] }))]);
    news = n.news;
    agenda = a.items;
    render();
    // A link to one entry (#id) from the dashboard banner: bring it into view.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}

$('unread-only').addEventListener('change', render);
$('read-all').addEventListener('click', () => { markRead(news.map((n) => n.id)); render(); refreshNewsBadge(); });
$('print').addEventListener('click', () => window.print());
start();
