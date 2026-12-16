// A period picker shared by pages: ready-made periods (this month, last year,
// the next 30 days…) plus "Personalizat" with two date fields. Pages keep the
// chosen period in the address (?from=&to=), so a refresh or a link sent to
// someone shows the same thing.
//
// Periods are counted from a reference day the page chooses: today for what
// falls due, the last imported day for what was invoiced (an import from last
// week should still open on its own month, not on an empty one).

import { el, formatDate } from './common.js';

const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie',
  'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'];
const QUARTERS = ['I', 'II', 'III', 'IV'];
const capital = (s) => s[0].toUpperCase() + s.slice(1);

// Dates are built in UTC so a day never shifts at midnight or with summer time.
// Month and day may overflow: day 0 is the last day of the month before.
const day = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const parts = (iso) => { const [y, m, d] = iso.split('-').map(Number); return [y, m - 1, d]; };

/** Every ready-made period, computed from the reference day. */
function presetsFor(ref) {
  const [y, m, d] = parts(ref);
  const month = (k) => ({ from: day(y, m + k, 1), to: day(y, m + k + 1, 0),
    label: capital(`${MONTHS[(m + k + 12) % 12]} ${new Date(Date.UTC(y, m + k, 1)).getUTCFullYear()}`) });
  const q = Math.floor(m / 3);
  const year = (k) => ({ from: `${y + k}-01-01`, to: `${y + k}-12-31`, label: `Anul ${y + k}` });
  return {
    all: { from: null, to: null, label: 'Toată perioada' },
    overdue: { from: null, to: day(y, m, d - 1), label: 'Restante (scadența a trecut)' },
    next30: { from: ref, to: day(y, m, d + 30), label: 'Următoarele 30 de zile' },
    month: month(0),
    'prev-month': month(-1),
    'next-month': month(1),
    quarter: { from: day(y, 3 * q, 1), to: day(y, 3 * q + 3, 0), label: `Trimestrul ${QUARTERS[q]} ${y}` },
    last12: { from: day(y, m - 11, 1), to: day(y, m + 1, 0), label: 'Ultimele 12 luni' },
    year: year(0),
    'prev-year': year(-1),
    'year-2': year(-2),
    'year-3': year(-3),
    'year-4': year(-4),
  };
}

/** A short name for any period: "2026", "martie 2026", "01.02 – 15.03.2026". */
export function periodLabel({ from, to }) {
  if (!from && !to) return 'toată perioada';
  if (!from) return `până la ${formatDate(to)}`;
  if (!to) return `de la ${formatDate(from)}`;
  const [fy, fm, fd] = parts(from);
  const [ty, tm] = parts(to);
  if (fd === 1 && to === day(ty, tm + 1, 0)) {
    if (fy === ty && fm === 0 && tm === 11) return String(fy);
    if (fy === ty && fm === tm) return `${MONTHS[fm]} ${fy}`;
    if (fy === ty && fm % 3 === 0 && tm === fm + 2) return `trimestrul ${QUARTERS[fm / 3]} ${fy}`;
  }
  return `${formatDate(from)} – ${formatDate(to)}`;
}

/** The period inside a sentence: "în 2026", "între 01.02.2026 și 15.03.2026",
 *  "până la 13.12.2026". */
export function periodPhrase(range) {
  const label = periodLabel(range);
  if (!range.from || !range.to) return label;
  return label.includes(' – ') ? `între ${label.replace(' – ', ' și ')}` : `în ${label}`;
}

/** Reads ?from=&to= (or the older ?year=) from the address. */
export function periodFromParams(params) {
  const year = params.get('year');
  if (/^\d{4}$/.test(year ?? '')) return { from: `${year}-01-01`, to: `${year}-12-31` };
  return { from: params.get('from') || null, to: params.get('to') || null };
}

/** Writes the period into the address params (empty ends are left out). */
export function periodToParams(params, { from, to }) {
  params.delete('year');
  for (const [name, value] of [['from', from], ['to', to]]) {
    if (value) params.set(name, value); else params.delete(name);
  }
}

/**
 * The picker: a select of ready-made periods; "Personalizat" shows two date
 * fields. Calls onChange({ from, to }, presetId) when the period really changes
 * (presetId is 'custom' for typed dates).
 * choices: which presets to offer, in order. value: the starting period;
 * when it matches no preset, the picker opens on "Personalizat".
 * closed: both dates are required (a balance or a journal needs both ends).
 */
export function periodPicker({ ref, choices, value, onChange, closed = false }) {
  const presets = presetsFor(ref);
  const select = el('select', { 'aria-label': 'Perioada' },
    ...choices.map((id) => new Option(presets[id].label, id)), new Option('Personalizat…', 'custom'));
  const fromInput = el('input', { type: 'date', 'aria-label': 'De la', required: closed });
  const toInput = el('input', { type: 'date', 'aria-label': 'Până la', required: closed });
  const custom = el('span', { class: 'period-custom' }, fromInput, el('span', { 'aria-hidden': 'true' }, '–'), toInput);

  let current = { from: value.from ?? null, to: value.to ?? null };
  const matching = choices.find((id) => presets[id].from === current.from && presets[id].to === current.to);
  select.value = matching ?? 'custom';
  fromInput.value = current.from ?? '';
  toInput.value = current.to ?? '';
  custom.hidden = select.value !== 'custom';

  const change = (next, id) => {
    if (next.from === current.from && next.to === current.to) return;
    current = next;
    onChange({ ...current }, id);
  };

  select.addEventListener('change', () => {
    custom.hidden = select.value !== 'custom';
    if (select.value === 'custom') {
      // Start from the period on screen, so only the end that changes needs typing.
      fromInput.value = current.from ?? '';
      toInput.value = current.to ?? '';
      fromInput.focus();
      return;
    }
    const { from, to } = presets[select.value];
    change({ from, to }, select.value);
  });

  // Either end may stay empty ("everything until…"); a reversed range is
  // refused on the field itself instead of sent to the server.
  const customChanged = () => {
    const from = fromInput.value || null;
    const to = toInput.value || null;
    if (closed && (!from || !to)) return; // wait for the other date
    const reversed = from && to && from > to;
    toInput.setCustomValidity(reversed ? '„Până la” trebuie să fie după „De la”.' : '');
    if (reversed) { toInput.reportValidity(); return; }
    change({ from, to }, 'custom');
  };
  fromInput.addEventListener('change', customChanged);
  toInput.addEventListener('change', customChanged);

  return el('div', { class: 'period' }, el('label', {}, 'Perioada', select), custom);
}
