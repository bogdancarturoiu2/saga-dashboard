// Helpers shared by every page.

// Data from Saga (account names, explanations) is inserted with textContent,
// never innerHTML: a name like "<img onerror=...>" must show as text, not run.
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  // flat(Infinity): table rows build cells with nested map() calls.
  for (const child of children.flat(Infinity)) {
    // Skip empty values so `condition && el(...)` can be used inline.
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export async function api(path) {
  const res = await fetch(path);
  const body = await res.json().catch(() => ({}));
  // The API explains its 400/404/503 in { error }; show that, not a generic message.
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

// The API sends money in bani (integers); we turn it into lei only for display.
const lei = new Intl.NumberFormat('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const leiRound = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 0 });
export const formatLei = (bani) => lei.format(bani / 100);
export const formatLeiRound = (bani) => `${leiRound.format(bani / 100)} lei`;

const plain = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 });
export function formatValue(value, unit) {
  if (value === null || value === undefined) return '–';
  if (unit === 'RON') return formatLeiRound(value);
  // "x" marks a ratio such as liquidity: people read it as "0,91", not "0,91 x".
  if (unit === 'x') return plain.format(value);
  if (unit === '%') return `${plain.format(value)} %`;
  return `${plain.format(value)} ${unit}`;
}

const signed = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1, signDisplay: 'always' });
/**
 * "▲ +12,4 %" next to a value: the change from the same period last year.
 * Deliberately neutral (no green/red): more debt going up is bad, more profit
 * going up is good; the status pill already says which, the arrow only says where.
 */
export function changeOf(v, p, unit) {
  if (v === null || v === undefined || p === null || p === undefined) return null;
  const diff = Math.round((v - p) * 100) / 100;
  if (diff === 0) return { dir: 'flat', text: 'neschimbat' };
  let text;
  if (unit === 'RON') {
    // A percentage only makes sense from a positive base: from -5.000 to +3.000 lei is not "-160 %".
    const pct = p > 0 && v >= 0 ? (diff / p) * 100 : null;
    text = pct !== null && Math.abs(pct) < 1000 ? `${signed.format(pct)} %`
      : `${diff > 0 ? '+' : '-'}${formatLeiRound(Math.abs(diff))}`;
  } else if (unit === '%') {
    text = `${signed.format(diff)} pp`; // percentage points: 10 % → 12 % is +2 pp, not +20 %
  } else {
    text = `${diff > 0 ? '+' : '-'}${formatValue(Math.abs(diff), unit)}`;
  }
  return { dir: diff > 0 ? 'up' : 'down', text };
}

const MONTHS = ['ian', 'feb', 'mar', 'apr', 'mai', 'iun', 'iul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function formatMonth(month, withYear = true) {
  const [y, m] = month.split('-');
  return withYear ? `${MONTHS[Number(m) - 1]} ${y}` : MONTHS[Number(m) - 1];
}

export function formatDate(iso) {
  if (!iso) return '–';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

export function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Inline SVG icons. Unicode symbols (✓ ✕ ★) are drawn by Windows as color
// emoji with their own size and baseline, so they never line up with text.
const ICONS = {
  good: '<circle cx="8" cy="8" r="8" fill="var(--good)"/><path d="M4.5 8.2l2.2 2.2 4.8-4.8" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  warning: '<circle cx="8" cy="8" r="8" fill="var(--warning)"/><path d="M8 4.2v4.6" stroke="#0b0b0b" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="11.4" r="1.05" fill="#0b0b0b"/>',
  bad: '<circle cx="8" cy="8" r="8" fill="var(--bad)"/><path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
  unknown: '<circle cx="8" cy="8" r="8" fill="var(--axis)"/><path d="M6.2 6.3a1.9 1.9 0 113 1.5c-.7.4-1.2.8-1.2 1.6" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.6" r="1" fill="#fff"/>',
  star: '<path d="M8 1.6l1.95 3.95 4.35.63-3.15 3.07.74 4.33L8 11.53l-3.89 2.05.74-4.33L1.7 6.18l4.35-.63z" fill="currentColor"/>',
  starOutline: '<path d="M8 1.6l1.95 3.95 4.35.63-3.15 3.07.74 4.33L8 11.53l-3.89 2.05.74-4.33L1.7 6.18l4.35-.63z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  info: '<circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="4.9" r=".9" fill="currentColor"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  // Menu icons: outline style, drawn with currentColor so they follow the link color.
  home: '<path d="M2.5 7.2L8 2.6l5.5 4.6V13a.9.9 0 01-.9.9H10V9.8H6v4.1H3.4a.9.9 0 01-.9-.9z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  overview: '<rect x="2" y="2" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="9" y="2" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="2" y="9" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="9" y="9" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  balance: '<path d="M8 2.5v11M4 13.5h8M3 4.5h10M3 4.5L1.5 9h3zM13 4.5L11.5 9h3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  calendar: '<rect x="2" y="3" width="12" height="11" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2 6.5h12M5.2 1.8v2.4M10.8 1.8v2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  journal: '<path d="M3 2.5h8.5a1.5 1.5 0 011.5 1.5v9.5H4.5A1.5 1.5 0 013 12z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M3 12a1.5 1.5 0 011.5-1.5H13M6 5.5h4M6 7.8h4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  invoice: '<path d="M4 1.8h5.5L12.5 5v9.2H4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9.3 1.8V5h3.2M6 8h4.5M6 10.6h4.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  clock: '<circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.6V8l2.4 1.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  users: '<circle cx="6" cy="5.4" r="2.4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M1.8 13.6c.4-2.3 2.1-3.7 4.2-3.7s3.8 1.4 4.2 3.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M10.6 3.2a2.3 2.3 0 010 4.4M11.8 9.9c1.3.5 2.2 1.8 2.4 3.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  trend: '<path d="M2 12.5l3.8-4 2.8 2.4L14 4.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 4.6H14v3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  checklist: '<rect x="2.5" y="2" width="11" height="12.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5 6l1.2 1.2L8.4 5M5 10.2l1.2 1.2 2.2-2.2M10 6.2h1.5M10 10.4h1.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>',
  bars: '<path d="M2.5 13.5h11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><rect x="3.5" y="7" width="2.4" height="5" rx=".6" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="6.8" y="3" width="2.4" height="9" rx=".6" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="10.1" y="5.5" width="2.4" height="6.5" rx=".6" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  arrowUp: '<path d="M8 13V3.5M3.8 7.6L8 3.4l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowDown: '<path d="M8 3v9.5M3.8 8.4L8 12.6l4.2-4.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  chevron: '<path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  book: '<path d="M8 4.2C6.6 3.1 4.6 2.7 2.2 2.9v9.6c2.4-.2 4.4.2 5.8 1.3 1.4-1.1 3.4-1.5 5.8-1.3V2.9c-2.4-.2-4.4.2-5.8 1.3zM8 4.2v9.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  bell: '<path d="M4 11.5V7.3a4 4 0 018 0v4.2l1.2 1.3H2.8zM6.6 14a1.5 1.5 0 002.8 0" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/>',
  search: '<circle cx="7" cy="7" r="4.8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6l3.4 3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
};
export function icon(name) {
  const span = document.createElement('span');
  // Our own constant markup, never data: innerHTML is safe here.
  span.innerHTML = `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name]}</svg>`;
  return span.firstChild;
}

// ---------- help ("?") ----------
// Plain-language explanations of the terms the pages use. They live in one
// place so a term reads the same on every page and a fix is made once.
export const GLOSSARY = {
  side: 'D = sold debitor, C = sold creditor. Debitor înseamnă că pe debit s-a adunat mai mult decât pe credit. '
    + 'La bancă, casă, stocuri și clienți D e normal: bani sau bunuri pe care firma le are ori i se datorează. '
    + 'La furnizori, salarii și taxe normal e C, adică bani datorați; acolo un D înseamnă plată în plus sau avans.',
  cashNow: 'Bani în bănci plus casa, cum apar în Saga la ultima zi înregistrată. Bănci: 5121 cu analiticele lui (câte unul pe bancă: 5121.1, 5121.2 …) '
    + 'și 5124 în valută, adică toată grupa 512. Casa: 5311 în lei și 5314 în valută (grupa 531). Punctul de pornire al estimării.',
  cashIn: 'Facturile clienților încă neîncasate, puse la data scadenței. Facturile cu scadența trecută nu sunt numărate, '
    + 'pentru că nu știm dacă se mai încasează; bifează „Restanțele clienților se încasează azi” ca să le incluzi.',
  cashOut: 'Facturile furnizorilor încă neplătite, la data scadenței, plus impozitele din declarațiile generate în Saga (D100, D112), la termen. TVA-ul de plată nu e încă inclus. '
    + 'Facturile de plată cu scadența trecută sunt puse azi: trebuiau deja plătite.',
  cashLowest: 'Cea mai mică sumă pe care o va avea firma într-o zi din perioadă. '
    + 'Dacă e sub zero, în ziua aceea plățile depășesc banii: trebuie amânată o plată sau grăbită o încasare.',
  cashEnd: 'Disponibil azi + încasări așteptate − plăți de făcut, până la data aleasă.',
  cashAfter: 'Cât ar rămâne în bancă și casă după această încasare sau plată, luând mișcările în ordinea datei.',
  previousSums: 'Soldul de la 1 ianuarie plus tot ce s-a înregistrat de la 1 ianuarie până la începutul perioadei alese.',
  periodTurnover: 'Ce s-a înregistrat pe cont în perioada aleasă: pe debit și pe credit, separat.',
  totalSums: 'Sume precedente + rulajele perioadei. Totalul debit și totalul credit de la 1 ianuarie până la sfârșitul perioadei.',
  finalBalance: 'Diferența dintre sumele totale debit și credit, trecută pe partea mai mare. Cât are (D) sau cât datorează (C) contul la sfârșitul perioadei.',
  vatCollected: 'TVA din facturile de vânzare (contul 4427): bani încasați de la clienți care sunt ai statului.',
  vatDeductible: 'TVA din facturile de cumpărare (contul 4426): TVA plătită furnizorilor pe care firma o scade din TVA colectată.',
  vatPayable: 'TVA colectată mai mare decât cea deductibilă: diferența se plătește statului (contul 4423) până pe 25 ale lunii următoare.',
  vatRefundable: 'TVA deductibilă mai mare decât cea colectată: statul datorează diferența firmei (contul 4424). Se reportează în decontul următor sau se cere rambursare.',
  declarationStatus: 'Generată în Saga: declarația există în Saga pentru perioada asta. '
    + 'Lipsește din Saga: termenul a trecut sau e aproape și declarația nu e generată. De pregătit: termenul nu a venit încă.',
  receivables: 'Facturi emise clienților și încă neîncasate (soldul conturilor de clienți, 411).',
  payables: 'Facturi primite de la furnizori și încă neplătite (soldul conturilor de furnizori, 401).',
  liquidity: 'Activele curente (bani, stocuri, clienți) împărțite la datoriile pe termen scurt. '
    + 'Peste 1: firma își poate acoperi datoriile apropiate; sub 1: datoriile sunt mai mari decât ce poate face repede bani.',
  margin: 'Cât la sută din cifra de afaceri rămâne profit (profit ÷ cifra de afaceri).',
};

let tip = null;
let tipOwner = null;

function hideTip() {
  if (!tip) return;
  tip.hidden = true;
  tipOwner?.setAttribute('aria-expanded', 'false');
  tipOwner = null;
}

function showTip(button) {
  if (!tip) {
    // One tooltip for the whole page, attached to <body>: inside a scrolling
    // table a tooltip would be cut off by the table's edge.
    tip = el('div', { id: 'help-tip', role: 'tooltip', hidden: true });
    document.body.append(tip);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.help')) hideTip(); });
    window.addEventListener('scroll', hideTip, { passive: true, capture: true });
  }
  tipOwner?.setAttribute('aria-expanded', 'false');
  tipOwner = button;
  button.setAttribute('aria-expanded', 'true');
  tip.textContent = button.dataset.text;
  tip.hidden = false;
  // Below the "?" when there is room, above it otherwise; never off-screen sideways.
  const r = button.getBoundingClientRect();
  const width = tip.offsetWidth;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - width / 2), window.innerWidth - width - 8);
  const below = r.bottom + 8 + tip.offsetHeight < window.innerHeight;
  tip.style.left = `${left}px`;
  tip.style.top = `${below ? r.bottom + 8 : r.top - 8 - tip.offsetHeight}px`;
}

// help('side') uses the glossary; help('any text') shows the text itself.
export function help(term) {
  const text = GLOSSARY[term] ?? term;
  return el('button', {
    type: 'button', class: 'help', 'aria-label': `Ce înseamnă? ${text}`, 'aria-expanded': 'false', 'data-text': text,
    // Click is for phones, where there is no hover; it only opens (a toggle would
    // close what hover just opened). stopPropagation keeps
    // a "?" inside a sortable header from also sorting the column.
    onclick: (e) => { e.stopPropagation(); showTip(e.currentTarget); },
    onmouseenter: (e) => showTip(e.currentTarget),
    onmouseleave: hideTip,
    onfocus: (e) => showTip(e.currentTarget),
    onblur: hideTip,
  }, '?');
}

// A D/C amount with the meaning of the letter on hover.
export function sidedAmount(bani) {
  if (bani === 0) return '0,00';
  const debit = bani > 0;
  return el('span', {}, `${formatLei(Math.abs(bani))} `,
    el('abbr', { title: debit ? 'sold debitor' : 'sold creditor' }, debit ? 'D' : 'C'));
}

// "Excel" export as CSV, in the shape Romanian Excel opens with a double click:
// ';' between columns (',' is the decimal mark here), UTF-8 BOM so diacritics
// survive, and amounts as plain numbers (1234,56) so Excel can sum them.
export const csvMoney = (bani) => (bani / 100).toFixed(2).replace('.', ',');
export function downloadCsv(filename, rows) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = '\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })), download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}

const QUARTERS = ['I', 'II', 'III', 'IV'];
export function formatPeriod(period, quarterly) {
  if (!quarterly) return formatMonth(period);
  return `trim. ${QUARTERS[Math.ceil(Number(period.slice(5)) / 3) - 1]} ${period.slice(0, 4)}`;
}

export const FORM_NAMES = { D100: 'D100 – impozit profit / micro', D112: 'D112 – salarii', D300: 'D300 – decont TVA' };
const DECL_STATUS = {
  prepared: ['good', 'Generată în Saga'],
  missing: ['bad', 'Lipsește din Saga'],
  todo: ['unknown', 'De pregătit'],
};
export function declarationPill(status) {
  const [level, label] = DECL_STATUS[status];
  return el('span', { class: `pill ${level}` }, icon(level === 'unknown' ? 'info' : level), label);
}
