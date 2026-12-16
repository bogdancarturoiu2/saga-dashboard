// User guide page. The prose is in ghid.html; this file fills in what must
// match the app: thresholds, the indicator catalog (formula + rules), the
// glossary behind the "?" buttons, screenshots and links to a real firm.

import { api, el, icon, formatLei, GLOSSARY } from './common.js';
import { mountShell } from './shell.js';

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

const LEVEL = { bad: ['bad', 'Problemă'], warning: ['warning', 'De verificat'], good: ['good', 'În regulă'], info: ['unknown', 'De știut'] };
const pill = (level) => {
  const [cls, label] = LEVEL[level] ?? LEVEL.info;
  return el('span', { class: `pill ${cls}` }, icon(cls === 'unknown' ? 'info' : cls), label);
};
const accounts = (prefixes) => prefixes.join(', ');
const unitText = (unit) => (unit === 'RON' ? ' lei' : unit === '%' ? ' %' : unit === 'zile' ? ' de zile' : '');

// Formulas are data (indicators.json); this turns one into a sentence.
// Helper values (hidden) have no Romanian name, so they are spelled out in place.
function describe(ind, byId) {
  const f = ind.formula;
  const side = (s, female = false) => (s === 'debit' ? (female ? 'debitoare' : 'debitor') : (female ? 'creditoare' : 'creditor'));
  const ref = (id) => {
    const other = byId.get(id);
    return other.hidden ? `(${describe(other, byId)})` : `„${other.name}”`;
  };
  switch (f.type) {
    case 'pnl':
      if (f.field === 'turnover') return `rulajul creditor al conturilor 70x, ${f.window === '12m' ? 'în ultimele 12 luni' : 'de la 1 ianuarie'}`;
      return 'venituri (clasa 7) − cheltuieli (clasa 6), de la 1 ianuarie, fără notele de închidere în 121';
    case 'balance': return `soldul ${side(f.side)} net al conturilor ${accounts(f.prefixes)}`;
    case 'balances': return `suma soldurilor ${side(f.side, true)}, cont cu cont, din ${accounts(f.prefixes)}`;
    case 'flow': return `rulajul ${side(f.side)} al conturilor ${accounts(f.prefixes)}, de la 1 ianuarie`;
    case 'sum': return f.terms.map((t, i) => (t.startsWith('-') ? `− ${ref(t.slice(1))}` : `${i ? '+ ' : ''}${ref(t)}`)).join(' ');
    case 'ratio': return `${ref(f.numerator)} ÷ ${ref(f.denominator)}${(f.scale ?? 100) === 100 ? ' × 100' : ''}`;
    case 'days': return `${ref(f.stock)} ÷ (${ref(f.flow)}${f.vat ? ` × ${String(f.vat).replace('.', ',')} (cu TVA)` : ''} ÷ zilele scurse din an)`;
    default: return '';
  }
}

function rulesOf(ind, byId) {
  const lines = ind.rules.map((r) => {
    const limit = r.ref !== undefined ? `${r.factor !== undefined ? `${r.factor * 100}% din ` : ''}„${byId.get(r.ref).name}”` : `${String(r.value).replace('.', ',')}${unitText(ind.unit)}`;
    return el('li', {}, pill(r.level), ` ${r.op === '<' ? 'sub' : 'peste'} `, limit, el('span', { class: 'muted' }, ` – ${r.advice}`));
  });
  if (ind.fallback) lines.push(el('li', {}, pill(ind.fallback.level), ' altfel', el('span', { class: 'muted' }, ` – ${ind.fallback.advice}`)));
  return lines.length ? el('ul', { class: 'rule-list' }, lines) : el('span', { class: 'muted' }, 'Fără prag: doar informativ.');
}

function renderIndicators(indicators) {
  const byId = new Map(indicators.map((i) => [i.id, i]));
  const shown = indicators.filter((i) => !i.hidden);
  const groups = [...new Set(shown.map((i) => i.group ?? 'Alții'))];
  $('indicator-table').replaceChildren(el('table', { class: 'guide-table' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Indicator'), el('th', {}, 'Cum se calculează'), el('th', {}, 'Praguri'))),
    groups.map((g) => el('tbody', {},
      el('tr', { class: 'group-row' }, el('th', { colspan: 3 }, g)),
      shown.filter((i) => (i.group ?? 'Alții') === g).map((i) => el('tr', {},
        el('td', {}, el('strong', {}, i.name), el('p', { class: 'muted' }, i.definition)),
        el('td', {}, describe(i, byId)),
        el('td', {}, rulesOf(i, byId))))))));
}

function fillSettings(settings) {
  for (const s of document.querySelectorAll('[data-setting]')) s.textContent = String(settings[s.dataset.setting]);
  for (const s of document.querySelectorAll('[data-setting-lei]')) s.textContent = `${formatLei(settings[s.dataset.settingLei])} lei`;
}

function fillShots(shots) {
  const have = new Set(shots);
  for (const fig of document.querySelectorAll('figure[data-shot]')) {
    const name = fig.dataset.shot;
    fig.classList.add('shot');
    fig.replaceChildren(
      have.has(name)
        // A click opens the picture at full size, in a new tab.
        ? el('a', { href: `/guide-shots/${name}.png`, target: '_blank' },
          el('img', { src: `/guide-shots/${name}.png`, alt: fig.dataset.caption, loading: 'lazy' }))
        : el('div', { class: 'shot-missing muted' }, icon('info'), 'Captura nu e generată încă: vezi „Capturile din ghid”, la final.'),
      el('figcaption', { class: 'muted' }, fig.dataset.caption));
  }
  $('shots-state').textContent = shots.length
    ? `Acum sunt ${shots.length} capturi pe acest calculator.`
    : 'Pe acest calculator nu sunt încă capturi.';
}

function fillGlossary() {
  const NAMES = {
    side: 'D / C (sold debitor / creditor)', cashNow: 'Disponibil azi', cashIn: 'Încasări așteptate', cashOut: 'Plăți de făcut',
    cashLowest: 'Cel mai mic sold', cashEnd: 'Sold estimat la o dată', cashAfter: 'Sold după', previousSums: 'Sume precedente',
    periodTurnover: 'Rulaje perioadă', totalSums: 'Sume totale', finalBalance: 'Solduri finale', vatCollected: 'TVA colectată',
    vatDeductible: 'TVA deductibilă', vatPayable: 'TVA de plată', vatRefundable: 'TVA de recuperat',
    declarationStatus: 'Starea unei declarații', receivables: 'De încasat', payables: 'De plătit', liquidity: 'Lichiditate', margin: 'Marja',
  };
  $('glossary').replaceChildren(...Object.entries(GLOSSARY).flatMap(([key, text]) => [el('dt', {}, NAMES[key] ?? key), el('dd', {}, text)]));
}

function fillLinks(firm, name) {
  $('guide-firm').textContent = name;
  for (const a of document.querySelectorAll('a[data-page]')) {
    const path = a.dataset.page;
    a.href = path === '/' ? '/' : `${path}?firm=${encodeURIComponent(firm)}`;
  }
}

async function start() {
  try {
    await mountShell({ active: 'guide' });
    // Pictures for the states legend, the same ones the pages use.
    for (const p of document.querySelectorAll('.legend .pill[data-icon]')) p.prepend(icon(p.dataset.icon));
    fillGlossary();
    const [guide, firms] = await Promise.all([api('/api/guide'), api('/api/firms').catch(() => [])]);
    fillSettings(guide.settings);
    renderIndicators(guide.indicators);
    fillShots(guide.shots);
    // Links open the firm the guide was opened from, or the first one.
    const firm = firms.find((f) => f.code === params.get('firm')) ?? firms[0];
    if (firm) fillLinks(firm.code, firm.name || `Firma ${firm.code}`);
    // The address may point at a section (#cash): jump there once it is drawn.
    if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
  } catch (err) {
    $('status').textContent = `Eroare: ${err.message}`;
    $('status').classList.add('error');
  }
}

$('print').addEventListener('click', () => window.print());
start();
