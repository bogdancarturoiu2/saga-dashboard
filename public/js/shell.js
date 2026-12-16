// The frame every page shares: the left menu. Pages only say which firm and
// which menu item they are; a new page is one more line in FIRM_PAGES.

import { api, el, icon, formatDate, lastDayOf } from './common.js';
import { unreadOf } from './news-read.js';

// Daily work first (what is due, who owes what, will there be money), then
// the registers. The last field says whether the page looks at an accounting
// period (and so takes the period along when you move between such pages).
// Scadențe and the forecast look at due dates, from today: an accounting
// period would mean something else there, so they neither give nor take one.
const FIRM_PAGES = [
  ['overview', '/firm.html', 'Prezentare', 'overview', true],
  ['pnl', '/pnl.html', 'Profit și pierdere', 'bars', true],
  ['open-items', '/open-items.html', 'Scadențe', 'clock', false],
  ['cash', '/cash.html', 'Cash-flow estimat', 'trend', false],
  ['partners', '/partners.html', 'Clienți și furnizori', 'users', true],
  ['vat', '/vat.html', 'Cumpărări & vânzări', 'journal', true],
  ['invoices', '/invoices.html', 'Facturi primite (SPV)', 'invoice', false],
  ['declarations', '/declarations.html', 'Declarații', 'calendar', false],
  ['close', '/close.html', 'Închiderea lunii', 'checklist', true],
  ['balance', '/balance.html', 'Balanță și fișe', 'balance', true],
];
const PERIOD_PAGES = new Set(FIRM_PAGES.filter((p) => p[4]).map((p) => p[1]));

function href(path, firm, period) {
  const q = new URLSearchParams({ firm });
  if (period && PERIOD_PAGES.has(path)) {
    if (period.from) q.set('from', period.from);
    if (period.to) q.set('to', period.to);
  }
  return `${path}?${q}`;
}

/** The period in the address: ?from=&to=, or the older ?month=2026-03. */
function periodInAddress() {
  const q = new URLSearchParams(location.search);
  const month = q.get('month');
  if (/^\d{4}-\d{2}$/.test(month ?? '')) return { from: `${month}-01`, to: lastDayOf(month) };
  return { from: q.get('from'), to: q.get('to') };
}

let links = [];
let currentFirm = null;
let currentPeriod = null;
let newsLink = null;

/** Draws the menu into <aside id="sidebar">. Returns the firm's details
 *  (from /api/firms), or null on the home page, so pages need not fetch them again. */
export async function mountShell({ firm = null, active } = {}) {
  const here = FIRM_PAGES.find(([key]) => key === active)?.[1] ?? '/firm.html';
  // Only a page that has a period passes it on.
  currentPeriod = PERIOD_PAGES.has(here) ? periodInAddress() : null;
  const firms = await api('/api/firms').catch(() => []);
  const info = firm ? firms.find((f) => f.code === firm) ?? null : null;
  currentFirm = firm;

  const item = (key, url, label, iconName) => el('a', {
    href: url, class: `nav-link${key === active ? ' active' : ''}`,
    'aria-current': key === active ? 'page' : null,
  }, icon(iconName), el('span', {}, label));

  links = firm ? FIRM_PAGES.map(([key, path, label, iconName]) => {
    const a = item(key, href(path, firm, currentPeriod), label, iconName);
    a.dataset.path = path;
    a.dataset.key = key;
    return a;
  }) : [];
  if (firm) showBadges(firm);
  if (firm && info) drawTopbar(info, active);

  // Switching keeps the page you are on (VAT journal of firm A -> of firm B).
  const go = (code) => { location.href = href(here, code, currentPeriod); };

  const search = firmSearch(firms, go, firm ? 'Schimbă firma…' : 'Caută firmă…');
  const newsItem = item('news', '/noutati.html', 'Noutăți', 'bell');
  newsLink = newsItem;
  refreshNewsBadge();
  const firmList = firmListOf(firms, firm, here);
  // The search box also narrows the list under it: type "demo", see DEMO EXEMPLU SRL.
  search.querySelector('input').addEventListener('input', (e) => firmList.filter(e.target.value));

  document.getElementById('sidebar').replaceChildren(
    el('a', { class: 'brand', href: '/' }, el('span', { class: 'logo' }, 'S'), 'Saga Dashboard'),
    search,
    el('nav', { 'aria-label': 'Meniu principal' },
      item('home', '/', 'Dashboard', 'home'),
      newsItem,
      item('guide', '/ghid.html', 'Ghid de utilizare', 'book'),
      firm && [
        el('div', { class: 'nav-firm' },
          el('span', { class: 'nav-label' }, 'Firma'),
          el('strong', {}, info?.name || `Firma ${firm}`),
          el('span', { class: 'muted' }, `CUI ${info?.cui || '–'}`)),
        el('div', { class: 'nav-group' }, links),
      ]),
    firmList.node);
  return info;
}

// Every firm under the menu, in its own scrolling box: with 90 firms the menu
// above stays put (when the menu fits; otherwise the whole menu scrolls, see
// style.css v3.10). A link keeps the page you are on, like the search.
function firmListOf(firms, current, here) {
  const target = current ? here : '/firm.html';
  const items = firms.map((f) => {
    const a = el('a', {
      href: href(target, f.code, current ? currentPeriod : null),
      class: `firm-item${f.code === current ? ' active' : ''}`,
      'aria-current': f.code === current ? 'page' : null,
    }, el('span', { class: 'firm-dot' }), el('span', { class: 'firm-item-name' }, f.name || `Firma ${f.code}`));
    return { f, a };
  });
  const count = el('span', { class: 'count' }, String(firms.length));
  const list = el('div', { class: 'firm-list' }, ...items.map((i) => i.a));
  const empty = el('p', { class: 'muted firm-list-empty', hidden: true }, 'Nicio firmă găsită.');
  const node = el('section', { class: 'nav-firms', 'aria-label': 'Firme' },
    el('span', { class: 'nav-label' }, 'Firme', count), list, empty);
  // Status per firm comes from the summary cache; drawn when it arrives, so a
  // slow answer never holds the menu back. Icon (shape) + tooltip, not colour alone.
  api('/api/firms/overview').then((overview) => {
    const byCode = new Map(overview.map((o) => [o.code, o]));
    for (const { f, a } of items) {
      const o = byCode.get(f.code);
      if (!o) continue;
      const [level, text] = o.problems ? ['bad', `${o.problems} alerte`] : o.warnings ? ['warning', `${o.warnings} atenționări`]
        : o.month ? ['good', 'fără probleme'] : ['unknown', 'fără înregistrări'];
      a.querySelector('.firm-dot').replaceWith(icon(level));
      a.title = `${f.name || f.code}: ${text}`;
    }
  }).catch(() => {});
  // Brings the current firm into view by scrolling the list alone: scrollIntoView
  // would also scroll the menu around it and hide the search box at the top.
  current && setTimeout(() => {
    const active = list.querySelector('.active');
    if (!active) return;
    const offset = active.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset + active.offsetHeight > list.clientHeight) {
      list.scrollTop += offset - (list.clientHeight - active.offsetHeight) / 2;
    }
  });
  return {
    node,
    filter(text) {
      const q = plain(text.trim());
      let shown = 0;
      for (const { f, a } of items) {
        a.hidden = Boolean(q) && !plain(f.name).includes(q) && !(f.cui ?? '').includes(q);
        if (!a.hidden) shown++;
      }
      count.textContent = q ? `${shown} / ${firms.length}` : String(firms.length);
      empty.hidden = shown > 0;
    },
  };
}

// Numbers next to menu items: how many things wait on that page (from the
// same tasks as "Azi"). Loaded after the menu is drawn, so a slow answer
// never holds the page back; if it fails, the menu simply has no numbers.
async function showBadges(firm) {
  const badges = await api(`/api/firms/${firm}/badges`).catch(() => ({}));
  for (const a of links) {
    const b = badges[a.dataset.key];
    if (!b) continue;
    const text = `${b.count} ${b.level === 'bad' ? 'urgente' : 'de rezolvat'}`;
    a.append(el('span', { class: `nav-badge ${b.level}`, title: text },
      b.count > 99 ? '99+' : String(b.count), el('span', { class: 'sr-only' }, ` ${text}`)));
  }
}

// Unread news next to "Noutăți", so a change in the rules is noticed from any
// page. The news page calls it again after marking entries as read.
export async function refreshNewsBadge() {
  const link = newsLink;
  if (!link) return;
  const { news } = await api('/api/news').catch(() => ({ news: [] }));
  link.querySelector('.nav-badge')?.remove();
  const count = unreadOf(news).length;
  if (!count) return;
  link.append(el('span', { class: 'nav-badge warning', title: `${count} necitite` },
    String(count), el('span', { class: 'sr-only' }, ` ${count} necitite`)));
}

/** Pages call this when their period changes, so the menu links carry it on. */
export function setShellPeriod(period) {
  currentPeriod = period;
  for (const a of links) a.href = href(a.dataset.path, currentFirm, period);
}
export const setShellMonth = (month) => setShellPeriod({ from: `${month}-01`, to: lastDayOf(month) });

// The bar above every firm page: which firm, and how fresh its data is. A
// number is only worth trusting if you know what date it stops at.
function drawTopbar(info, active) {
  const slot = document.getElementById('topbar-firm');
  if (!slot) return;
  const DAY = 86_400_000;
  const today = new Date().toLocaleDateString('sv-SE');
  const age = info.lastEntryDate ? Math.round((Date.parse(today) - Date.parse(info.lastEntryDate.slice(0, 10))) / DAY) : null;
  const stale = age === null || age > 60; // same threshold as the "stale" alert
  const backup = info.backupDate ? `Backup Saga din ${formatDate(info.backupDate)}.` : 'Data backup-ului nu e cunoscută.';
  slot.replaceChildren(
    el('strong', {}, info.name || `Firma ${info.code}`),
    el('span', { class: 'muted' }, `CUI ${info.cui || '–'}`),
    el('span', {
      class: `fresh ${stale ? 'stale' : ''}`,
      title: stale ? `${backup} Contabilitatea nu pare la zi în Saga sau backup-ul e vechi.` : backup,
    }, icon(stale ? 'warning' : 'good'),
    info.lastEntryDate ? `Date până la ${formatDate(info.lastEntryDate)}` : 'Fără înregistrări',
    stale && age !== null ? el('span', { class: 'sub' }, ` · acum ${age} de zile`) : null),
    // The guide's section about this page (its id is the menu key).
    el('a', { class: 'guide-link no-print', href: `/ghid.html?firm=${encodeURIComponent(info.code)}#${active}` }, icon('book'), 'Cum se folosește pagina'));
}

// Searchable firm list (ARIA combobox): type part of a name or CUI, move with
// the arrow keys, Enter opens. Diacritics are ignored: "stefanescu" finds "ȘTEFĂNESCU".
const plain = (text) => (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const MAX_RESULTS = 12;

function firmSearch(firms, go, placeholder) {
  const list = el('ul', { id: 'firm-results', class: 'firm-results', role: 'listbox', hidden: true });
  const input = el('input', {
    id: 'firm-search', type: 'search', placeholder, autocomplete: 'off',
    role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'firm-results', 'aria-autocomplete': 'list',
    'aria-label': 'Caută firmă după nume sau CUI',
  });
  let results = [];
  let active = 0;

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  function show() {
    const query = plain(input.value.trim());
    results = firms.filter((f) => !query || plain(f.name).includes(query) || (f.cui ?? '').includes(query)).slice(0, MAX_RESULTS);
    active = 0;
    list.replaceChildren(...(results.length
      ? results.map((f, i) => el('li', {
        id: `firm-option-${i}`, role: 'option', 'aria-selected': String(i === active),
        // mousedown, not click: click comes after blur, which already closed the list.
        onmousedown: (e) => { e.preventDefault(); go(f.code); },
      }, el('span', {}, f.name || `Firma ${f.code}`), el('span', { class: 'muted' }, f.cui || '')))
      : [el('li', { class: 'empty muted' }, 'Nicio firmă găsită.')]));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight();
  }
  function highlight() {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    if (results.length) {
      input.setAttribute('aria-activedescendant', `firm-option-${active}`);
      list.children[active].scrollIntoView({ block: 'nearest' });
    }
  }

  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) show();
      if (results.length) active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      highlight();
    } else if (e.key === 'Enter' && results[active]) {
      e.preventDefault();
      go(results[active].code);
    } else if (e.key === 'Escape') {
      input.value = '';
      close();
      input.blur();
    }
  });
  // "/" from anywhere jumps to the search, as on many sites (not while typing elsewhere).
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input, select, textarea')) { e.preventDefault(); input.focus(); }
  });

  return el('div', { class: 'firm-search' }, icon('search'), input, el('kbd', { 'aria-hidden': 'true' }, '/'), list);
}
