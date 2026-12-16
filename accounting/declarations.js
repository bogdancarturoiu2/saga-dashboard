// Tax calendar per firm: which declarations each period needs, which ones were
// prepared in Saga (with Saga's own due date and amount) and which are missing.
//
// What a firm must file is inferred from its bookkeeping, not from settings:
//   D112 (salaries)        a month with entries on 421 (salaries owed)
//   D300 (VAT return)      a period with entries on 4426 / 4427 (VAT)
//   D100 (profit/micro)    every quarter with any entries
// Saga's SOCIET.PLATA_TVA turned out not to mean "VAT payer" (it is 1 for firms
// that never filed a D300), so we do not rely on it.

import { shiftMonth } from './indicators.js';
import { legalDueDate } from './deadlines.js';

const LOOKBACK_MONTHS = 12;

const quarterEnd = (month) => {
  const [y, m] = month.split('-').map(Number);
  return `${y}-${String(Math.ceil(m / 3) * 3).padStart(2, '0')}`;
};
// Nominal due date when Saga has none yet: the 25th of the month after the
// period. Saga's own dates are nominal too; legalDueDate() moves both.
const defaultDue = (period) => `${shiftMonth(period, 1)}-25`;

// VAT period: quarterly if the last two prepared D300 are three months apart.
export function isVatQuarterly(db, firm) {
  const periods = db.prepare(`SELECT period FROM declarations WHERE firm_code = ? AND form = 'D300'
                               ORDER BY period DESC LIMIT 2`).all(firm).map((r) => r.period);
  return periods.length === 2 && shiftMonth(periods[1], 3) === periods[0];
}

export function getCalendar(db, firm, today) {
  const { last } = db.prepare('SELECT MAX(date) AS last FROM entries WHERE firm_code = ?').get(firm);
  if (!last) return [];
  const lastMonth = last.slice(0, 7);
  const from = `${shiftMonth(lastMonth, -(LOOKBACK_MONTHS - 1))}-01`;

  const activity = db.prepare(`
    SELECT substr(date, 1, 7) AS month,
           MAX(debit_account LIKE '421%' OR credit_account LIKE '421%') AS salaries,
           MAX(debit_account LIKE '4426%' OR credit_account LIKE '4426%'
            OR debit_account LIKE '4427%' OR credit_account LIKE '4427%') AS vat
      FROM entries WHERE firm_code = ? AND date >= ?
     GROUP BY month`).all(firm, from);

  const prepared = new Map(
    db.prepare('SELECT form, period, due_date AS dueDate, amount FROM declarations WHERE firm_code = ?')
      .all(firm).map((d) => [`${d.form} ${d.period}`, d])
  );

  const vatQuarterly = isVatQuarterly(db, firm);

  const expected = new Map();
  for (const a of activity) {
    expected.set(`D100 ${quarterEnd(a.month)}`, { form: 'D100', period: quarterEnd(a.month), quarterly: true });
    if (a.salaries) expected.set(`D112 ${a.month}`, { form: 'D112', period: a.month, quarterly: false });
    if (a.vat) {
      const period = vatQuarterly ? quarterEnd(a.month) : a.month;
      expected.set(`D300 ${period}`, { form: 'D300', period, quarterly: vatQuarterly });
    }
  }

  return [...expected.entries()].map(([key, e]) => {
    const found = prepared.get(key);
    const dueDate = legalDueDate(found?.dueDate ?? defaultDue(e.period));
    let status;
    if (found) status = 'prepared';
    // A period not over yet cannot have its declaration: nothing to flag.
    else if (e.period > lastMonth || dueDate >= today) status = 'todo';
    else status = 'missing';
    return { ...e, dueDate, amount: found?.amount ?? null, status };
  }).sort((a, b) => (a.dueDate < b.dueDate ? 1 : a.dueDate > b.dueDate ? -1 : a.form < b.form ? -1 : 1));
}

export function getObligations(db, firm, form, period) {
  return db.prepare(`SELECT code, name, amount, due_date AS dueDate FROM obligations
                      WHERE firm_code = ? AND form = ? AND period = ? ORDER BY amount DESC`).all(firm, form, period)
    .map((o) => ({ ...o, dueDate: legalDueDate(o.dueDate) }));
}
