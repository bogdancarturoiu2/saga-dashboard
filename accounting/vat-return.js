// The VAT return (D300) checked against the books. For every return Saga
// prepared, the figures on the form are put next to:
//   - the ledger: credit turnover of 4427 (VAT collected), debit turnover of
//     4426 (VAT deductible), and the settlement into 4423 (to pay) / 4424 (to recover);
//   - the VAT journals (sales / purchases), as a second opinion.
// The ledger is the reference: it includes VAT that became due by payment
// (TVA la încasare, 4428 -> 4427) and corrections booked by notes, which the
// journals of the period do not show. A journal difference is explained, not alarmed.

import { getVatJournal } from './vat-journals.js';
import { shiftMonth } from './indicators.js';
import { isVatQuarterly } from './declarations.js';

// D300 keeps whole lei per row; a total adds up several rounded rows.
export const VAT_TOLERANCE = 500; // 5 lei

// Rows are found by their label: the row numbers moved when the form changed
// in 2026 (total VAT deducted was row 36, now it is row 35).
const MEANINGS = [
  ['collected', 'TOTAL TAXA COLECTATA'],
  ['deductible', 'TOTAL TAXA DEDUCTIBILA'],
  ['deducted', 'TOTAL TAXA DEDUSA'],
  ['payable', 'TAXA DE PLATA IN PERIOADA DE RAPORTARE'],
  ['refundable', 'SUMA NEGATIVA A TVA IN PERIOADA DE RAPORTARE'],
];
export function meaningOf(label) {
  const plain = (label ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();
  return MEANINGS.find(([, start]) => plain.startsWith(start))?.[0] ?? null;
}

const monthIndex = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** Every period that has a D300 in Saga, newest first, with how many months it covers. */
export function vatReturnPeriods(db, firm) {
  const periods = db.prepare('SELECT DISTINCT period FROM vat_return_lines WHERE firm_code = ? ORDER BY period').all(firm).map((r) => r.period);
  return periods.map((period, i) => {
    // A return covers the months since the previous one: 1 (monthly) or 3 (quarterly).
    // The first one has no previous: use the firm's current rhythm.
    const gap = i ? monthIndex(period) - monthIndex(periods[i - 1]) : (isVatQuarterly(db, firm) ? 3 : 1);
    return { period, months: gap === 3 ? 3 : 1 };
  }).reverse();
}

export function checkVatReturn(db, firm, period, months = 1) {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new RangeError('period must be YYYY-MM');
  const from = `${shiftMonth(period, -(months - 1))}-01`;
  const to = lastDayOf(period);

  const form = {};
  const lines = db.prepare('SELECT row, name, base, vat FROM vat_return_lines WHERE firm_code = ? AND period = ?').all(firm, period);
  for (const l of lines) {
    const meaning = meaningOf(l.name);
    if (meaning) form[meaning] = l.vat;
  }
  if (!lines.length) return null;

  const flow = (side, prefix) => db.prepare(`SELECT COALESCE(SUM(amount), 0) AS n FROM entries
      WHERE firm_code = ? AND date BETWEEN ? AND ? AND ${side === 'debit' ? 'debit_account' : 'credit_account'} LIKE ?`)
    .get(firm, from, to, `${prefix}%`).n;
  const journal = (name) => getVatJournal(db, firm, name, from, to).totals.vat;

  const row = (id, label, d300, ledger, account, journalVat = null, alternative = null) => {
    // Deductible VAT: some firms book the whole deductible amount on 4426 and
    // move the non-deductible part out later, others book only what is deducted
    // (after pro-rata / regularisations). Either total on the form is a match.
    if (alternative !== null && Math.abs(alternative - ledger) < Math.abs((d300 ?? 0) - ledger)) d300 = alternative;
    const diff = (d300 ?? 0) - ledger;
    return {
      id, label, account, d300: d300 ?? 0, ledger, journal: journalVat,
      difference: diff,
      level: Math.abs(diff) <= VAT_TOLERANCE ? 'good' : 'warning',
      journalDiffers: journalVat !== null && Math.abs((d300 ?? 0) - journalVat) > VAT_TOLERANCE,
    };
  };
  const rows = [
    row('collected', 'TVA colectată', form.collected, flow('credit', '4427'), '4427', journal('sales')),
    row('deductible', 'TVA deductibilă', form.deductible, flow('debit', '4426'), '4426', journal('purchases'), form.deducted ?? null),
    row('payable', 'TVA de plată', form.payable, flow('credit', '4423'), '4423'),
    row('refundable', 'TVA de recuperat', form.refundable, flow('debit', '4424'), '4424'),
  ];
  return {
    firm, period, months, from, to, rows,
    level: rows.some((r) => r.level === 'warning') ? 'warning' : 'good',
  };
}
