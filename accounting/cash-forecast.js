// Cash forecast: will there be money to pay what falls due?
//
//   start    = bank (512x: 5121 and its per-bank analytics, 5124 foreign currency)
//              + cash desk (531x: 5311 lei, 5314 foreign currency), as of Saga's last entry
//   + in     = unpaid client invoices, on their due date
//   - out    = unpaid supplier invoices, on their due date
//              + taxes of the declarations prepared in Saga, on their due date
//
// Only what is already known is counted: salaries not yet booked, rent not yet
// invoiced or VAT (Saga keeps no total for the D300) are not in it, and the
// page says so. Two choices the accountant would make too:
//   - supplier invoices already late are due now: they go on today;
//   - client invoices already late may never be paid: left out unless asked
//     (lateClients: 'today'), and shown apart.

import { getOpenItems } from './partners.js';
import { legalDueDate } from './deadlines.js';

const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10);
export const MAX_DAYS = 366;

/** Bank and cash-desk balances, per analytic account, from every entry. */
function cashBalances(db, firm) {
  return db.prepare(`
    SELECT b.account, a.name, SUM(b.amount) AS balance FROM (
      SELECT debit_account AS account, amount FROM entries
       WHERE firm_code = :firm AND (debit_account LIKE '512%' OR debit_account LIKE '531%')
      UNION ALL
      SELECT credit_account, -amount FROM entries
       WHERE firm_code = :firm AND (credit_account LIKE '512%' OR credit_account LIKE '531%')
    ) b LEFT JOIN accounts a ON a.firm_code = :firm AND a.account = b.account
    GROUP BY b.account HAVING SUM(b.amount) <> 0 ORDER BY b.account`).all({ firm });
}

export function getCashForecast(db, firm, today, { days = 90, lateClients = 'exclude' } = {}) {
  if (!DATE.test(today)) throw new RangeError('today must be YYYY-MM-DD');
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new RangeError(`days must be 1-${MAX_DAYS}`);
  if (!['exclude', 'today'].includes(lateClients)) throw new RangeError('lateClients must be exclude or today');
  const until = addDays(today, days);

  const { cashDate } = db.prepare('SELECT MAX(date) AS cashDate FROM entries WHERE firm_code = ?').get(firm);
  const accounts = cashBalances(db, firm);
  const start = accounts.reduce((s, a) => s + a.balance, 0);

  const movements = [];
  const lateLeftOut = { amount: 0, documents: 0 };
  const sides = {};
  for (const [side, type, source] of [['receivables', 'in', 'client'], ['payables', 'out', 'supplier']]) {
    const open = getOpenItems(db, firm, side, today);
    sides[side] = open.reconciliation.matches;
    for (const i of open.items) {
      const due = i.dueDate ?? i.date;
      const late = due < today;
      if (late && type === 'in' && lateClients === 'exclude') {
        lateLeftOut.amount += i.unpaid;
        lateLeftOut.documents += 1;
        continue;
      }
      const date = late ? today : due;
      if (date > until) continue;
      movements.push({ date, type, source, name: i.partnerName, number: i.number, dueDate: due, late, amount: i.unpaid });
    }
  }

  // Taxes Saga has already calculated (D100, D112). Ones already past their
  // due date are not added: we cannot tell from Saga whether they were paid.
  // Saga's dates are nominal (the 25th); the real deadline can be a few days
  // earlier (December) or later (weekend), so read a wider window and filter
  // on the real date.
  const taxes = db.prepare(`SELECT form, period, due_date AS dueDate, amount FROM declarations
                            WHERE firm_code = ? AND amount > 0 AND due_date BETWEEN date(?, '-7 days') AND date(?, '+7 days')`)
    .all(firm, today, until)
    .map((t) => ({ ...t, dueDate: legalDueDate(t.dueDate) }))
    .filter((t) => t.dueDate >= today && t.dueDate <= until);
  for (const t of taxes) {
    movements.push({ date: t.dueDate, type: 'out', source: 'tax', name: `${t.form} – ${t.period}`, number: null,
      dueDate: t.dueDate, late: false, amount: t.amount });
  }
  movements.sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'in' ? -1 : 1));

  // One point per day: the balance after that day's money in and out.
  const byDay = new Map();
  for (const m of movements) {
    const d = byDay.get(m.date) ?? { in: 0, out: 0 };
    d[m.type] += m.amount;
    byDay.set(m.date, d);
  }
  const series = [];
  let balance = start;
  let lowest = { date: today, balance: start };
  for (let date = today; date <= until; date = addDays(date, 1)) {
    const d = byDay.get(date) ?? { in: 0, out: 0 };
    balance += d.in - d.out;
    series.push({ date, in: d.in, out: d.out, balance });
    if (balance < lowest.balance) lowest = { date, balance };
  }
  const total = (type) => movements.filter((m) => m.type === type).reduce((s, m) => s + m.amount, 0);

  return {
    firm, today, until, days, lateClients, cashDate,
    cash: { total: start, accounts },
    movements, series, lowest,
    totals: { in: total('in'), out: total('out'), end: balance },
    lateClientsLeftOut: lateLeftOut,
    // Where Saga's per-invoice "unpaid" disagrees with the ledger, the
    // forecast built on it cannot be trusted either: the page warns.
    reliable: sides,
  };
}
