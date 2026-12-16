// Profit and loss per month, from class 6 (expenses) and class 7 (revenue).
//
// The trap: every month the accountant closes 6xx and 7xx into 121
// ("Inchidere luna"). Counted naively, those closing entries cancel the month
// to zero. So we skip every note that touches account 121; that also catches
// the detail lines of a compound closing ("'' = 6022"), which never name 121
// themselves but share the note id with the "121 = %" header.
// Some firms close on an analytic of 121 (121.1): that counts too. Missing it
// once made a firm's revenue look like zero for every closed month.
// Verified: for every closed month, our result equals what Saga itself moved
// into 121 (test/pnl-saga.test.js).

import { MOVEMENTS_SQL, NOT_AN_ACCOUNT, syntheticOf } from './ledger-rows.js';

// Romanian chart of accounts (OMFP 1802/2014): the P&L groups by their first two digits.
// 67/77 (extraordinary items) no longer exist but old years may still use them.
export const PNL_GROUPS = {
  60: 'Cheltuieli privind stocurile',
  61: 'Servicii executate de terți',
  62: 'Alte servicii executate de terți',
  63: 'Alte impozite, taxe și vărsăminte',
  64: 'Cheltuieli cu personalul',
  65: 'Alte cheltuieli de exploatare',
  66: 'Cheltuieli financiare',
  67: 'Cheltuieli extraordinare',
  68: 'Amortizări, provizioane și ajustări',
  69: 'Impozitul pe profit și alte impozite',
  70: 'Cifra de afaceri netă',
  71: 'Venituri din producția în curs',
  72: 'Venituri din producția de imobilizări',
  74: 'Venituri din subvenții de exploatare',
  75: 'Alte venituri din exploatare',
  76: 'Venituri financiare',
  77: 'Venituri extraordinare',
  78: 'Venituri din provizioane și ajustări',
};

const blankYear = (year) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

// The one query behind every P&L figure: per month and synthetic account,
// the amount on the account's natural side (credit for 7xx, debit for 6xx),
// closing notes left out. Both the monthly totals and the detailed page add
// up these rows, so they can never disagree.
function pnlRows(db, firm, year) {
  if (!/^\d{4}$/.test(String(year))) throw new RangeError('year must be YYYY');
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const sums = db.prepare(`
    WITH closing_notes AS (
      SELECT DISTINCT note_id FROM entries
       WHERE firm_code = :firm AND date BETWEEN :from AND :to
         AND (debit_account = '121' OR debit_account LIKE '121.%'
              OR credit_account = '121' OR credit_account LIKE '121.%')
    )
    SELECT substr(date, 1, 7) AS month, account,
           SUM(debit) AS debit, SUM(credit) AS credit
      FROM (${MOVEMENTS_SQL})
     WHERE date >= :from
       AND account NOT IN ${NOT_AN_ACCOUNT}
       AND substr(account, 1, 1) IN ('6', '7')
       AND note_id NOT IN (SELECT note_id FROM closing_notes)
     GROUP BY month, account`).all({ firm, from, to });
  // Revenue lives on the credit side; debits on 7xx are corrections/returns (and vice versa for 6xx).
  return sums.map((s) => ({
    month: s.month,
    account: syntheticOf(s.account),
    amount: s.account[0] === '7' ? s.credit - s.debit : s.debit - s.credit,
  }));
}

export function getMonthlyPnl(db, firm, year) {
  const months = blankYear(year).map((month) => ({ month, revenue: 0, expenses: 0, turnover: 0, profit: 0 }));
  for (const r of pnlRows(db, firm, year)) {
    const row = months[Number(r.month.slice(5)) - 1];
    if (r.account[0] === '7') {
      row.revenue += r.amount;
      // Cifra de afaceri = accounts 70x only (sales), not interest or other income.
      if (r.account.startsWith('70')) row.turnover += r.amount;
    } else {
      row.expenses += r.amount;
    }
  }
  for (const row of months) row.profit = row.revenue - row.expenses;
  return months;
}

/**
 * The P&L account by account: revenue and expense groups (60, 62, 70...), each
 * with its synthetic accounts and their names from Saga, 12 monthly amounts each.
 */
export function getPnlDetail(db, firm, year) {
  const months = blankYear(year);
  const names = new Map(db.prepare('SELECT account, name FROM accounts WHERE firm_code = ?')
    .all(firm).map((a) => [a.account, a.name]));
  const byAccount = new Map();
  for (const r of pnlRows(db, firm, year)) {
    if (!byAccount.has(r.account)) byAccount.set(r.account, Array(12).fill(0));
    byAccount.get(r.account)[Number(r.month.slice(5)) - 1] += r.amount;
  }
  const sumOf = (lists) => months.map((_, i) => lists.reduce((s, l) => s + l[i], 0));
  const side = (cls) => {
    const accounts = [...byAccount].filter(([a]) => a[0] === cls).sort(([a], [b]) => (a < b ? -1 : 1));
    const groups = [...new Set(accounts.map(([a]) => a.slice(0, 2)))].map((group) => {
      const list = accounts.filter(([a]) => a.startsWith(group))
        .map(([account, amounts]) => ({ account, name: names.get(account) ?? null, amounts }));
      return { group, name: PNL_GROUPS[group] ?? `Grupa ${group}`, amounts: sumOf(list.map((a) => a.amounts)), accounts: list };
    });
    return { amounts: sumOf(groups.map((g) => g.amounts)), groups };
  };
  const revenue = side('7');
  const expenses = side('6');
  return { firm, year: Number(year), months, revenue, expenses, profit: months.map((_, i) => revenue.amounts[i] - expenses.amounts[i]) };
}

// Sum of months from January up to and including `month` ('YYYY-MM').
export function yearToDate(months, month) {
  const total = { revenue: 0, expenses: 0, turnover: 0, profit: 0 };
  for (const row of months) {
    if (row.month > month) break;
    for (const key of Object.keys(total)) total[key] += row[key];
  }
  return total;
}
